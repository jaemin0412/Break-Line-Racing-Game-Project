import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { RECORD_COURSES, RECORD_VERSION, verifyRun } from './verifyRun.mjs';

const LIMITS = JSON.parse(readFileSync(new URL('../shared/account.json', import.meta.url), 'utf8'));
export const DRIVER_IDS = JSON.parse(readFileSync(new URL('../shared/drivers.json', import.meta.url), 'utf8'));
const SHOP = JSON.parse(readFileSync(new URL('../shared/shop.json', import.meta.url), 'utf8'));
/** 모든 차량. 기본 차량 다음에 구입 순서로 놓는다. */
const SHOP_ORDER = [SHOP.starter, ...SHOP.vehicles.map(vehicle => vehicle.id)];
const SHOP_TOTAL = SHOP.vehicles.reduce((total, vehicle) => total + vehicle.price, 0);
const NAME_TICKET_MS = 30_000;
const COOKIE = 'brakeline_session';
const SESSION_DAYS = 30;
const MAX_BODY_BYTES = 4096;
// 기록에는 0.1초마다의 위치가 들어 있다. 30분을 달린 자취까지 받는다.
const MAX_RECORD_BYTES = 160 * 1024;
const RUN_TICKET_MS = 3 * 60 * 60_000;
const MAX_RECORDS_PER_USER = 40;
const LEADERBOARD_SIZE = 10;
const SCRYPT = { N: 2 ** 15, r: 8, p: 3 };
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const WINDOW_MS = 10 * 60_000;
// 공유기 하나를 여러 명이 같이 쓸 수 있어 주소별 한도는 넉넉하게 둔다.
const MAX_LOGINS_PER_ACCOUNT = 10;
const MAX_LOGINS_PER_ADDRESS = 60;
const MAX_SIGNUPS_PER_ADDRESS = 20;
const DAY_MS = 86_400_000;
const CODE_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const MAX_MAILS_PER_RECIPIENT = 3;
const MAX_MAILS_PER_RECIPIENT_DAY = 10;
const MAX_MAILS_PER_ADDRESS = 15;
// 무료 발송 한도(Brevo 300통, 개인 Gmail 500통)를 넘겨 발송 계정이 막히지 않게 한다.
const MAX_MAILS_PER_DAY = 290;

const scryptAsync = promisify(scrypt);
const sha256 = value => createHash('sha256').update(value).digest();

class ApiError extends Error {
  constructor(status, code, field) {
    super(code);
    Object.assign(this, { status, code, field });
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFC'), salt, 32, { ...SCRYPT, maxmem: SCRYPT_MAXMEM });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scryptAsync(password.normalize('NFC'), Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT_MAXMEM });
  return timingSafeEqual(key, expected);
}

/** 차체 색은 소문자 #rrggbb만 받는다. */
export const isPaint = value => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
const within = (text, { min, max }) => { const length = [...text].length; return length >= min && length <= max; };

function readCredentials(body) {
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  return { username, password };
}

/** 메일을 보낼 수 있는 주소. 비어 있거나 형식이 다르면 오류. */
export function readEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) throw new ApiError(400, 'invalid_email', 'email');
  return email;
}

function checkPassword(password, username) {
  if (!within(password, LIMITS.password)) throw new ApiError(400, 'invalid_password', 'password');
  if (password.toLowerCase() === username || LIMITS.commonPasswords.includes(password.toLowerCase()) || /^(.)\1+$/u.test(password)) throw new ApiError(400, 'weak_password', 'password');
}

/** 회원가입 입력 검사. 잘못된 첫 항목을 field로 알려 준다. */
export function readSignup(body) {
  const { username, password } = readCredentials(body);
  const nickname = typeof body.nickname === 'string' ? body.nickname.normalize('NFC').trim() : '';
  if (!within(username, LIMITS.username) || !/^[a-z0-9_]+$/.test(username)) throw new ApiError(400, 'invalid_username', 'username');
  if (!within(nickname, LIMITS.nickname) || !/^[\p{L}\p{N}_]+$/u.test(nickname)) throw new ApiError(400, 'invalid_nickname', 'nickname');
  checkPassword(password, username);
  const email = body.email ? readEmail(body.email) : null;
  if (body.privacy !== LIMITS.privacyVersion) throw new ApiError(400, 'consent_required', 'consent');
  return { username, nickname, password, email };
}

/**
 * 비회원으로 모은 코인과 차량을 가입할 때 한 번 옮겨 온다. 브라우저가 보낸 값이라 진짜인지는 알 수 없고,
 * 구입 순서를 건너뛴 차량과 전체 가격을 넘는 코인만 걸러 낸다.
 */
export function readGuestWallet(body) {
  const claimed = Array.isArray(body.vehicles) ? body.vehicles : [];
  const missing = SHOP.vehicles.findIndex(vehicle => !claimed.includes(vehicle.id));
  const vehicles = SHOP_ORDER.slice(0, missing < 0 ? undefined : missing + 1);
  const coins = Number.isSafeInteger(body.coins) && body.coins > 0 ? Math.min(body.coins, SHOP_TOTAL) : 0;
  return { coins, vehicles };
}

/** 고정 시간 창 안의 시도 횟수를 센다. 동시에 들어온 요청도 세도록 검사와 동시에 차감한다. */
class AttemptLimiter {
  constructor() { this.windows = new Map(); }
  take(key, max, windowMs = WINDOW_MS, now = Date.now()) {
    const current = this.windows.get(key);
    if (!current || now >= current.resetAt) { this.windows.set(key, { count: 1, resetAt: now + windowMs }); return; }
    if (current.count >= max) throw new ApiError(429, 'too_many_attempts');
    current.count += 1;
  }
  clear(key) { this.windows.delete(key); }
  sweep(now = Date.now()) { for (const [key, value] of this.windows) if (now >= value.resetAt) this.windows.delete(key); }
}

async function readJson(request, limit = MAX_BODY_BYTES) {
  // 다른 사이트의 폼은 이 형식을 보낼 수 없다.
  if (!/^application\/json\b/i.test(request.headers['content-type'] || '')) throw new ApiError(415, 'invalid_request');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, 'invalid_request');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError(400, 'invalid_request'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'invalid_request');
  return body;
}

function sessionToken(request) {
  for (const part of (request.headers.cookie || '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && /^[\w-]{43}$/.test(value || '')) return value;
  }
  return '';
}

/**
 * 회원 API. 브라우저에는 HttpOnly 쿠키만 주고, 게임 판정과는 분리되어 있어
 * DB가 꺼져 있어도 경주에는 영향을 주지 않는다.
 */
export class Accounts {
  /** `mailer`는 없으면 이메일 기능이 꺼진다. */
  constructor(database, { mailer = null, operator = {}, allowOrigin, trustProxy = false, secureCookie = false, now = Date.now }) {
    Object.assign(this, { database, mailer, allowOrigin, trustProxy, secureCookie, now });
    // 개인정보 안내에 보여 줄 운영자와 메일 위탁 업체.
    this.service = { mail: Boolean(mailer), mailProvider: mailer?.provider ?? '', operator: operator.name ?? '', contact: operator.contact ?? '' };
    this.limiter = new AttemptLimiter();
    this.decoyHash = null;
    this.nameTickets = new Map();
    this.runs = new Map();
    this.routes = {
      'GET /api/me': this.me,
      'POST /api/signup': this.signup,
      'POST /api/login': this.login,
      'POST /api/logout': this.logout,
      'POST /api/password/forgot': this.forgotPassword,
      'POST /api/password/reset': this.resetPassword,
      'POST /api/account/email': this.changeEmail,
      'POST /api/account/email/confirm': this.confirmEmail,
      'POST /api/account/delete': this.deleteAccount,
      'POST /api/race-name': this.raceName,
      'GET /api/records': this.records,
      'GET /api/records/ghost': this.recordGhost,
      'POST /api/records/start': this.startRun,
      'POST /api/records': this.submitRun,
      'POST /api/play': this.addPlay,
      'POST /api/garage/buy': this.buyVehicle,
      'PUT /api/garage/vehicle': this.selectVehicle,
      'PUT /api/garage/paint': this.paintVehicle,
      'PUT /api/garage/driver': this.selectDriver,
    };
    setInterval(() => { this.limiter.sweep(); void this.deleteExpired(); }, 60 * 60_000).unref();
  }

  async handle(request, response, pathname) {
    const reply = (status, payload, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
      response.end(JSON.stringify(payload));
    };
    try {
      const route = this.routes[`${request.method} ${pathname}`];
      if (!route) throw new ApiError(404, 'not_found');
      if (request.method !== 'GET' && !this.allowOrigin(request)) throw new ApiError(403, 'forbidden');
      const body = request.method === 'GET' ? null : await readJson(request, route === this.submitRun ? MAX_RECORD_BYTES : undefined);
      const pool = await this.database.open();
      if (!pool) {
        // 첫 화면의 상태 확인은 오류가 아니다. 비회원으로 시작하면 된다.
        if (route === this.me) { reply(200, { available: false, user: null, service: this.service }); return; }
        throw new ApiError(503, 'unavailable');
      }
      const { status = 200, user = null, cookie, ticket, data } = await route.call(this, { pool, request, body });
      reply(status, { available: true, user, service: this.service, ...(ticket ? { ticket } : {}), ...data }, cookie === undefined ? {} : { 'set-cookie': this.cookie(request, cookie) });
    } catch (error) {
      if (response.headersSent) { response.destroy(); return; }
      if (error instanceof ApiError) {
        // 읽다 만 본문이 남은 연결은 다시 쓰지 않는다.
        reply(error.status, { error: error.code, ...(error.field ? { field: error.field } : {}) }, error.status === 413 || error.status === 415 ? { connection: 'close' } : {});
        return;
      }
      console.error('account request failed:', error.code || error.message);
      reply(503, { error: 'unavailable' });
    }
  }

  cookie(request, token) {
    const secure = this.secureCookie || (this.trustProxy && request.headers['x-forwarded-proto'] === 'https');
    return `${COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_DAYS * 86400 : 0}${secure ? '; Secure' : ''}`;
  }

  address(request) {
    // 프록시가 마지막에 덧붙인 주소만 믿는다. 앞쪽 값은 접속자가 꾸밀 수 있다.
    const forwarded = this.trustProxy ? (request.headers['x-forwarded-for'] || '').split(',').pop().trim() : '';
    return forwarded || request.socket.remoteAddress || '';
  }

  async me({ pool, request }) { return { user: await this.currentUser(pool, request) }; }

  async signup({ pool, request, body }) {
    const { username, nickname, password, email } = readSignup(body);
    this.limiter.take(`signup:${this.address(request)}`, MAX_SIGNUPS_PER_ADDRESS);
    const wallet = readGuestWallet(body);
    const vehicle = wallet.vehicles.includes(body.vehicle) ? body.vehicle : SHOP.starter;
    const driver = DRIVER_IDS.includes(body.driver) ? body.driver : DRIVER_IDS[0];
    const paints = Object.fromEntries(SHOP_ORDER.filter(id => isPaint(body.paints?.[id])).map(id => [id, body.paints[id]]));
    const hash = await hashPassword(password);
    const token = randomBytes(32).toString('base64url');
    let userId;
    try {
      await this.transaction(pool, async connection => {
        const [{ insertId }] = await connection.execute(
          'INSERT INTO users (username, nickname, password_hash, selected_vehicle, selected_driver, coins, privacy_version, privacy_confirmed_at, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())',
          [username, nickname, hash, vehicle, driver, wallet.coins, LIMITS.privacyVersion]);
        userId = insertId;
        for (const id of SHOP_ORDER.filter(value => wallet.vehicles.includes(value) || paints[value])) {
          await connection.execute('INSERT INTO user_vehicles (user_id, vehicle_id, owned, acquired_at, paint_color) VALUES (?, ?, ?, UTC_TIMESTAMP(), ?)', [userId, id, wallet.vehicles.includes(id), paints[id] ?? null]);
        }
        await this.openSession(connection, userId, token);
      });
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const field = error.sqlMessage.includes('uq_users_nickname') ? 'nickname' : 'username';
      throw new ApiError(409, `${field}_taken`, field);
    }
    // 메일이 늦거나 실패해도 가입은 끝난 것이다. 코드는 내 계정에서 다시 받을 수 있다.
    if (email && this.mailer) {
      try {
        this.takeMail(request, email);
        const send = await this.issueCode(pool, { userId, username, purpose: 'verify', email });
        void send().catch(error => this.logMailError(error));
      } catch (error) { this.logMailError(error); }
    }
    return { status: 201, cookie: token, user: await this.userByToken(pool, token) };
  }

  async login({ pool, request, body }) {
    const { username, password } = readCredentials(body);
    if (!username || !password || username.length > LIMITS.username.max || password.length > LIMITS.password.max * 2) throw new ApiError(401, 'bad_credentials');
    const address = this.address(request);
    const accountKey = `login:${address}:${username}`;
    this.limiter.take(`login:${address}`, MAX_LOGINS_PER_ADDRESS);
    this.limiter.take(accountKey, MAX_LOGINS_PER_ACCOUNT);
    const [[row]] = await pool.execute('SELECT id, password_hash FROM users WHERE username = ?', [username]);
    // 없는 아이디도 같은 시간이 걸려야 응답 속도로 가입 여부를 알아낼 수 없다.
    this.decoyHash ??= hashPassword(randomBytes(16).toString('hex'));
    const valid = await verifyPassword(password, row?.password_hash ?? await this.decoyHash);
    if (!row || !valid) throw new ApiError(401, 'bad_credentials');
    this.limiter.clear(accountKey);
    const token = randomBytes(32).toString('base64url');
    await this.openSession(pool, row.id, token);
    await pool.execute('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [row.id]);
    return { cookie: token, user: await this.userByToken(pool, token) };
  }

  async logout({ pool, request }) {
    const token = sessionToken(request);
    if (token) await pool.execute('DELETE FROM user_sessions WHERE token_hash = ?', [sha256(token)]);
    return { cookie: '' };
  }

  async selectVehicle({ pool, request, body }) {
    const user = await this.currentUser(pool, request);
    if (!user) throw new ApiError(401, 'login_required');
    if (typeof body.vehicle !== 'string' || !user.vehicles.includes(body.vehicle)) throw new ApiError(403, 'vehicle_not_owned');
    await pool.execute('UPDATE users SET selected_vehicle = ? WHERE username = ?', [body.vehicle, user.username]);
    return { user: { ...user, selectedVehicle: body.vehicle } };
  }

  /**
   * 달린 시간(초)을 코인으로 바꾼다. 실제로 달렸는지는 알 수 없지만, 마지막으로 바꾼 뒤 흐른 시간까지만
   * 인정하므로 여러 창에서 동시에 달리거나 값을 꾸며도 시간보다 많이 받을 수 없다.
   */
  async addPlay({ pool, request, body }) {
    const member = await this.member(pool, request);
    if (!Number.isSafeInteger(body.seconds) || body.seconds < 1) throw new ApiError(400, 'invalid_request');
    let coins = 0;
    await this.transaction(pool, async connection => {
      const [[row]] = await connection.execute('SELECT coins, play_clock_ms FROM users WHERE id = ? FOR UPDATE', [member.id]);
      const now = this.now();
      const from = Math.max(row.play_clock_ms, now - SHOP.maxReportSeconds * 1000);
      const seconds = Math.max(0, Math.min(body.seconds, Math.floor((now - from) / 1000)));
      coins = row.coins + seconds * SHOP.coinsPerSecond;
      await connection.execute('UPDATE users SET coins = ?, play_clock_ms = ? WHERE id = ?', [coins, from + seconds * 1000, member.id]);
    });
    return { user: await this.currentUser(pool, request), data: { coins } };
  }

  /** 정해진 순서의 다음 차량만 살 수 있다. */
  async buyVehicle({ pool, request, body }) {
    const member = await this.member(pool, request);
    await this.transaction(pool, async connection => {
      // 회원 행을 잠가, 동시에 두 번 눌러도 한 번만 산다.
      const [[{ coins }]] = await connection.execute('SELECT coins FROM users WHERE id = ? FOR UPDATE', [member.id]);
      const [rows] = await connection.execute('SELECT vehicle_id FROM user_vehicles WHERE user_id = ? AND owned = 1', [member.id]);
      const next = SHOP.vehicles.find(vehicle => !rows.some(row => row.vehicle_id === vehicle.id));
      if (!next || next.id !== body.vehicle) throw new ApiError(409, 'not_next_vehicle');
      if (coins < next.price) throw new ApiError(409, 'not_enough_coins');
      await connection.execute('UPDATE users SET coins = coins - ? WHERE id = ?', [next.price, member.id]);
      await connection.execute('INSERT INTO user_vehicles (user_id, vehicle_id, owned, acquired_at) VALUES (?, ?, 1, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE owned = 1, acquired_at = VALUES(acquired_at)', [member.id, next.id]);
    });
    return { user: await this.currentUser(pool, request) };
  }

  /** 드라이버는 모두에게 열려 있어 보유 목록 없이 고른 것만 저장한다. */
  async selectDriver({ pool, request, body }) {
    const user = await this.currentUser(pool, request);
    if (!user) throw new ApiError(401, 'login_required');
    if (!DRIVER_IDS.includes(body.driver)) throw new ApiError(400, 'invalid_request');
    await pool.execute('UPDATE users SET selected_driver = ? WHERE username = ?', [body.driver, user.username]);
    return { user: { ...user, selectedDriver: body.driver } };
  }

  /**
   * 경주 방에서 닉네임을 쓰게 해 주는 일회용 표. 로그인 쿠키는 /api에만 보내므로 웹소켓은 회원을 모른다.
   * 닉네임을 그대로 받으면 남의 이름을 쓸 수 있어, 방에서는 이 표만 받는다.
   */
  async raceName({ pool, request }) {
    const user = await this.currentUser(pool, request);
    if (!user) throw new ApiError(401, 'login_required');
    const now = Date.now();
    for (const [key, value] of this.nameTickets) if (value.expiresAt <= now) this.nameTickets.delete(key);
    // 한 회원이 계속 요청해도 표는 하나만 남는다.
    for (const [key, value] of this.nameTickets) if (value.nickname === user.nickname) this.nameTickets.delete(key);
    const ticket = randomBytes(18).toString('base64url');
    this.nameTickets.set(ticket, { nickname: user.nickname, expiresAt: now + NAME_TICKET_MS });
    return { user, ticket };
  }

  redeemNameTicket(ticket) {
    const value = typeof ticket === 'string' ? this.nameTickets.get(ticket) : undefined;
    if (!value) return null;
    this.nameTickets.delete(ticket);
    return value.expiresAt > Date.now() ? value.nickname : null;
  }

  recordCourse(request) {
    const course = RECORD_COURSES.get(new URL(request.url, 'http://localhost').searchParams.get('course'));
    if (!course) throw new ApiError(404, 'not_found');
    return course;
  }

  /** 코스 순위표. 비회원도 볼 수 있다. `course`가 없으면 로그인한 회원의 코스별 기록을 준다. */
  async records({ pool, request }) {
    const user = await this.currentUser(pool, request);
    if (!request.url.includes('?')) {
      const [rows] = user ? await pool.execute('SELECT r.course_id, r.total_ms, r.splits FROM course_records r JOIN users u ON u.id = r.user_id WHERE u.username = ? AND r.layout = ?', [user.username, RECORD_VERSION]) : [[]];
      return { user, data: { records: rows.map(row => ({ course: row.course_id, totalMs: row.total_ms, splits: row.splits })) } };
    }
    return { user, data: await this.leaderboard(pool, this.recordCourse(request).id, user) };
  }

  async leaderboard(pool, courseId, user) {
    const [rows] = await pool.execute(
      `SELECT u.username, u.nickname, r.vehicle_id, r.total_ms FROM course_records r JOIN users u ON u.id = r.user_id
       WHERE r.course_id = ? AND r.layout = ? ORDER BY r.total_ms, r.set_at, r.user_id LIMIT ${LEADERBOARD_SIZE}`, [courseId, RECORD_VERSION]);
    const entry = (row, rank) => ({ rank, nickname: row.nickname, vehicle: row.vehicle_id, totalMs: row.total_ms, own: row.username === user?.username });
    const top = rows.map((row, i) => entry(row, i + 1));
    let mine = top.find(item => item.own) ?? null;
    if (!mine && user) {
      const [[row]] = await pool.execute(
        `SELECT u.username, u.nickname, r.vehicle_id, r.total_ms, (SELECT COUNT(*) FROM course_records o WHERE o.course_id = r.course_id AND o.layout = r.layout AND (o.total_ms, o.set_at, o.user_id) < (r.total_ms, r.set_at, r.user_id)) AS ahead
         FROM course_records r JOIN users u ON u.id = r.user_id WHERE u.username = ? AND r.course_id = ? AND r.layout = ?`, [user.username, courseId, RECORD_VERSION]);
      if (row) mine = entry(row, Number(row.ahead) + 1);
    }
    return { top, mine };
  }

  /** 로그인한 회원 본인의 최고 기록 고스트. */
  async recordGhost({ pool, request }) {
    const member = await this.member(pool, request);
    const [[row]] = await pool.execute('SELECT total_ms, vehicle_id, paint, path FROM course_records WHERE user_id = ? AND course_id = ? AND layout = ?', [member.id, this.recordCourse(request).id, RECORD_VERSION]);
    return { user: await this.currentUser(pool, request), data: { ghost: row ? { vehicle: row.vehicle_id, paint: row.paint, totalMs: row.total_ms, path: row.path.toString('base64') } : null } };
  }

  /** 출발을 알리고 표를 받는다. 이 표를 받은 뒤로 실제 흐른 시간보다 긴 기록만 낼 수 있다. */
  async startRun({ pool, request, body }) {
    const member = await this.member(pool, request);
    const course = RECORD_COURSES.get(body.course);
    if (!course) throw new ApiError(400, 'invalid_request');
    const now = this.now();
    // 회원마다 하나만 남긴다. 다시 출발하면 앞의 표는 쓸 수 없다.
    for (const [key, run] of this.runs) if (run.userId === member.id || now - run.startedAt > RUN_TICKET_MS) this.runs.delete(key);
    const ticket = randomBytes(18).toString('base64url');
    this.runs.set(ticket, { userId: member.id, course, startedAt: now });
    return { user: await this.currentUser(pool, request), ticket };
  }

  /** 완주 기록을 검사하고, 내 최고 기록이면 저장한다. */
  async submitRun({ pool, request, body }) {
    const member = await this.member(pool, request);
    this.limiter.take(`record:${member.id}`, MAX_RECORDS_PER_USER);
    const run = typeof body.ticket === 'string' ? this.runs.get(body.ticket) : undefined;
    if (!run || run.userId !== member.id) throw new ApiError(409, 'run_expired');
    this.runs.delete(body.ticket);
    const { totalMs, vehicle, path, splits } = body;
    const { course } = run;
    const { vehicles } = await this.currentUser(pool, request) ?? { vehicles: [] };
    const reason = this.now() - run.startedAt < totalMs * 0.99 ? 'clock' : verifyRun(course, vehicle, totalMs, path) ?? (vehicles.includes(vehicle) ? null : 'vehicle-not-owned');
    if (reason) {
      console.warn(JSON.stringify({ status: 'record-rejected', course: course.id, reason }));
      throw new ApiError(422, 'record_rejected');
    }
    const validSplits = Array.isArray(splits) && splits.length === course.laps * course.checkpoints.length
      && splits.every((value, i) => Number.isSafeInteger(value) && value >= (i === 0 ? 0 : splits[i - 1])) && splits.at(-1) === totalMs;
    if (!validSplits) throw new ApiError(400, 'invalid_request');
    // 늦게 도착한 느린 기록이 더 빠른 기록을 덮지 않도록 한 문장으로 비교하고 저장한다. total_ms는 다른 열이 비교에 쓰므로 마지막에 바꾼다.
    const columns = ['vehicle_id', 'paint', 'splits', 'path', 'set_at', 'total_ms'];
    await pool.execute(
      `INSERT INTO course_records (user_id, course_id, layout, total_ms, vehicle_id, paint, splits, path, set_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE ${columns.map(name => `${name} = IF(VALUES(total_ms) < total_ms, VALUES(${name}), ${name})`).join(', ')}`,
      [member.id, course.id, RECORD_VERSION, totalMs, vehicle, isPaint(body.paint) ? body.paint : null, JSON.stringify(splits), Buffer.from(path, 'base64')]);
    const user = await this.currentUser(pool, request);
    return { user, data: await this.leaderboard(pool, course.id, user) };
  }

  /** `paint`가 null이면 기본색으로 되돌린다. */
  async paintVehicle({ pool, request, body }) {
    const user = await this.currentUser(pool, request);
    if (!user) throw new ApiError(401, 'login_required');
    if (typeof body.vehicle !== 'string' || !user.vehicles.includes(body.vehicle)) throw new ApiError(403, 'vehicle_not_owned');
    if (body.paint !== null && !isPaint(body.paint)) throw new ApiError(400, 'invalid_request');
    // 관리자는 구입한 적 없는 차도 칠할 수 있어 행이 없을 수 있다.
    await pool.execute('INSERT INTO user_vehicles (user_id, vehicle_id, acquired_at, paint_color) SELECT id, ?, UTC_TIMESTAMP(), ? FROM users WHERE username = ? ON DUPLICATE KEY UPDATE paint_color = VALUES(paint_color)', [body.vehicle, body.paint, user.username]);
    const { [body.vehicle]: _, ...paints } = user.paints;
    return { user: { ...user, paints: body.paint ? { ...paints, [body.vehicle]: body.paint } : paints } };
  }

  /** 아이디도 함께 알려 준다. 가입된 주소인지는 응답으로 알 수 없게 한다. */
  async forgotPassword({ pool, request, body }) {
    if (!this.mailer) throw new ApiError(503, 'mail_off');
    const email = readEmail(body.email);
    this.takeMail(request, email);
    const [[row]] = await pool.execute('SELECT id, username FROM users WHERE email = ?', [email]);
    // 기다리지 않는다. 응답이 늦어지면 가입된 주소라는 것이 드러난다.
    if (row) void this.issueCode(pool, { userId: row.id, username: row.username, purpose: 'reset', email }).then(send => send()).catch(error => this.logMailError(error));
    return { user: await this.currentUser(pool, request) };
  }

  async resetPassword({ pool, request, body }) {
    const email = readEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    this.limiter.take(`code:${this.address(request)}`, MAX_LOGINS_PER_ADDRESS);
    checkPassword(password, null);
    const code = await this.checkCode(pool, 'u.email = ?', email, 'reset', body.code);
    checkPassword(password, code.username);
    const hash = await hashPassword(password);
    const token = randomBytes(32).toString('base64url');
    await this.transaction(pool, async connection => {
      await this.useCode(connection, code);
      await connection.execute('UPDATE users SET password_hash = ?, last_login_at = UTC_TIMESTAMP() WHERE id = ?', [hash, code.user_id]);
      // 비밀번호를 훔쳐 로그인한 사람이 있었다면 함께 내보낸다.
      await connection.execute('DELETE FROM user_sessions WHERE user_id = ?', [code.user_id]);
      await this.openSession(connection, code.user_id, token);
    });
    return { cookie: token, user: await this.userByToken(pool, token) };
  }

  /** 새 주소로 인증 코드를 보낸다. 빈 주소면 등록된 이메일을 지운다. */
  async changeEmail({ pool, request, body }) {
    const member = await this.confirmedMember(pool, request, body);
    if (body.email === '') {
      await this.transaction(pool, async connection => {
        await connection.execute('UPDATE users SET email = NULL WHERE id = ?', [member.id]);
        await connection.execute('DELETE FROM email_codes WHERE user_id = ?', [member.id]);
      });
    } else {
      if (!this.mailer) throw new ApiError(503, 'mail_off');
      const email = readEmail(body.email);
      this.takeMail(request, email);
      try {
        const send = await this.issueCode(pool, { userId: member.id, username: member.username, purpose: 'verify', email });
        await send();
      } catch (error) {
        this.logMailError(error);
        throw new ApiError(502, 'mail_failed');
      }
    }
    return { user: await this.currentUser(pool, request) };
  }

  async confirmEmail({ pool, request, body }) {
    const member = await this.member(pool, request);
    const code = await this.checkCode(pool, 'u.id = ?', member.id, 'verify', body.code);
    try {
      await this.transaction(pool, async connection => {
        await this.useCode(connection, code);
        await connection.execute('UPDATE users SET email = ? WHERE id = ?', [code.email, member.id]);
        // 예전 주소로 보낸 비밀번호 코드는 더 쓸 수 없다.
        await connection.execute("DELETE FROM email_codes WHERE user_id = ? AND purpose = 'reset'", [member.id]);
      });
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      throw new ApiError(409, 'email_taken', 'email');
    }
    return { user: await this.currentUser(pool, request) };
  }

  /** 회원 탈퇴. 차량, 세션, 코드는 외래 키로 함께 지워진다. */
  async deleteAccount({ pool, request, body }) {
    const member = await this.confirmedMember(pool, request, body);
    await pool.execute('DELETE FROM users WHERE id = ?', [member.id]);
    return { cookie: '' };
  }

  async member(pool, request) {
    const token = sessionToken(request);
    const [[row]] = token ? await pool.execute(
      'SELECT u.id, u.username, u.password_hash FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()',
      [sha256(token)]) : [[]];
    if (!row) throw new ApiError(401, 'login_required');
    return row;
  }

  /** 자리를 비운 사이 남이 이메일을 바꾸거나 탈퇴하지 못하게 비밀번호를 다시 확인한다. */
  async confirmedMember(pool, request, body) {
    const member = await this.member(pool, request);
    const password = typeof body.password === 'string' ? body.password : '';
    const key = `confirm:${member.id}`;
    this.limiter.take(key, MAX_LOGINS_PER_ACCOUNT);
    if (password.length > LIMITS.password.max * 2 || !await verifyPassword(password, member.password_hash)) throw new ApiError(403, 'wrong_password', 'password');
    this.limiter.clear(key);
    return member;
  }

  takeMail(request, email) {
    this.limiter.take(`mail:${this.address(request)}`, MAX_MAILS_PER_ADDRESS);
    this.limiter.take(`mail:${email}`, MAX_MAILS_PER_RECIPIENT);
    this.limiter.take(`mail-day:${email}`, MAX_MAILS_PER_RECIPIENT_DAY, DAY_MS);
  }

  /** 코드를 저장하고, 그 코드를 메일로 보내는 함수를 돌려준다. */
  async issueCode(pool, { userId, username, purpose, email }) {
    this.limiter.take('mail-total', MAX_MAILS_PER_DAY, DAY_MS);
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await pool.execute(
      `INSERT INTO email_codes (user_id, purpose, email, code_hash, attempts, expires_at) VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP() + INTERVAL ${CODE_MINUTES} MINUTE)
       ON DUPLICATE KEY UPDATE email = VALUES(email), code_hash = VALUES(code_hash), attempts = 0, expires_at = VALUES(expires_at)`,
      [userId, purpose, email, sha256(`${userId}:${purpose}:${code}`)]);
    const reset = purpose === 'reset';
    return () => this.mailer.send(email, reset ? '[브레이크라인] 비밀번호 재설정 코드' : '[브레이크라인] 이메일 인증 코드', [
      reset ? '비밀번호를 다시 정하려면 게임 화면에 아래 코드를 입력하세요.' : '이메일을 등록하려면 게임 화면에 아래 코드를 입력하세요.',
      '', `아이디: ${username}`, `코드: ${code}`, '',
      `코드는 ${CODE_MINUTES}분 동안 쓸 수 있습니다. 다른 사람에게 알려 주지 마세요.`,
      '직접 요청하지 않았다면 이 메일을 무시하세요. 코드를 입력하지 않으면 아무것도 바뀌지 않습니다.',
    ].join('\n'));
  }

  /** 맞으면 코드 행을 돌려준다. 동시에 보낸 추측도 세도록 비교하기 전에 횟수부터 올린다. */
  async checkCode(pool, where, value, purpose, input) {
    const code = typeof input === 'string' ? input.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) throw new ApiError(400, 'invalid_code', 'code');
    const [{ affectedRows }] = await pool.execute(
      `UPDATE email_codes c JOIN users u ON u.id = c.user_id SET c.attempts = c.attempts + 1 WHERE ${where} AND c.purpose = ? AND c.attempts < ${MAX_CODE_ATTEMPTS} AND c.expires_at > UTC_TIMESTAMP()`,
      [value, purpose]);
    const [[row]] = affectedRows ? await pool.execute(
      `SELECT c.user_id, c.purpose, c.email, c.code_hash, u.username FROM email_codes c JOIN users u ON u.id = c.user_id WHERE ${where} AND c.purpose = ?`, [value, purpose]) : [[]];
    if (!row || !timingSafeEqual(row.code_hash, sha256(`${row.user_id}:${purpose}:${code}`))) throw new ApiError(400, 'invalid_code', 'code');
    return row;
  }

  /** 코드를 지운다. 같은 코드를 동시에 두 번 쓰면 한쪽만 성공한다. */
  async useCode(connection, { user_id: userId, purpose, code_hash: hash }) {
    const [{ affectedRows }] = await connection.execute('DELETE FROM email_codes WHERE user_id = ? AND purpose = ? AND code_hash = ?', [userId, purpose, hash]);
    if (!affectedRows) throw new ApiError(400, 'invalid_code', 'code');
  }

  async transaction(pool, work) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await work(connection);
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  /** SMTP 오류 문구에는 받는 주소가 들어 있을 수 있어 코드만 남긴다. */
  logMailError(error) { console.error('메일을 보내지 못했습니다:', error.responseCode || error.code || error.name); }

  async currentUser(pool, request) {
    const token = sessionToken(request);
    return token ? this.userByToken(pool, token) : null;
  }

  async userByToken(pool, token) {
    const [[row]] = await pool.execute(
      "SELECT u.id, u.username, u.nickname, u.email, u.selected_vehicle, u.selected_driver, u.coins, u.is_admin, c.email AS pending_email FROM user_sessions s JOIN users u ON u.id = s.user_id LEFT JOIN email_codes c ON c.user_id = u.id AND c.purpose = 'verify' AND c.expires_at > UTC_TIMESTAMP() WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()",
      [sha256(token)]);
    if (!row) return null;
    const [rows] = await pool.execute('SELECT vehicle_id, owned, paint_color FROM user_vehicles WHERE user_id = ?', [row.id]);
    const vehicles = SHOP_ORDER.filter(id => row.is_admin || id === SHOP.starter || rows.some(item => item.vehicle_id === id && item.owned));
    const paints = Object.fromEntries(rows.filter(item => item.paint_color).map(item => [item.vehicle_id, item.paint_color]));
    // 모든 차가 기본 지급이던 때 고른 차를 아직 사지 않았으면 기본 차량을 탄다.
    const selectedVehicle = vehicles.includes(row.selected_vehicle) ? row.selected_vehicle : SHOP.starter;
    return { username: row.username, nickname: row.nickname, email: row.email, pendingEmail: row.pending_email, selectedVehicle, selectedDriver: row.selected_driver, coins: row.coins, vehicles, paints };
  }

  async openSession(connection, userId, token) {
    await connection.execute(`INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL ${SESSION_DAYS} DAY)`, [sha256(token), userId]);
  }

  async deleteExpired() {
    try {
      await this.database.pool?.execute('DELETE FROM user_sessions WHERE expires_at <= UTC_TIMESTAMP()');
      await this.database.pool?.execute('DELETE FROM email_codes WHERE expires_at <= UTC_TIMESTAMP()');
    } catch (error) { console.error('account cleanup failed:', error.code || error.message); }
  }
}
