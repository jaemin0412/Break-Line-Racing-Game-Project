import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const LIMITS = JSON.parse(readFileSync(new URL('../shared/account.json', import.meta.url), 'utf8'));
const COOKIE = 'brakeline_session';
const SESSION_DAYS = 30;
const MAX_BODY_BYTES = 4096;
const SCRYPT = { N: 2 ** 15, r: 8, p: 3 };
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const WINDOW_MS = 10 * 60_000;
// 공유기 하나를 여러 명이 같이 쓸 수 있어 주소별 한도는 넉넉하게 둔다.
const MAX_LOGINS_PER_ACCOUNT = 10;
const MAX_LOGINS_PER_ADDRESS = 60;
const MAX_SIGNUPS_PER_ADDRESS = 20;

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

/** 회원가입 입력 검사. 잘못된 첫 항목을 field로 알려 준다. */
export function readSignup(body) {
  const { username, password } = readCredentials(body);
  const nickname = typeof body.nickname === 'string' ? body.nickname.normalize('NFC').trim() : '';
  if (!within(username, LIMITS.username) || !/^[a-z0-9_]+$/.test(username)) throw new ApiError(400, 'invalid_username', 'username');
  if (!within(nickname, LIMITS.nickname) || !/^[\p{L}\p{N}_]+$/u.test(nickname)) throw new ApiError(400, 'invalid_nickname', 'nickname');
  if (!within(password, LIMITS.password)) throw new ApiError(400, 'invalid_password', 'password');
  if (password.toLowerCase() === username || LIMITS.commonPasswords.includes(password.toLowerCase()) || /^(.)\1+$/u.test(password)) throw new ApiError(400, 'weak_password', 'password');
  return { username, nickname, password };
}

/** 고정 시간 창 안의 시도 횟수를 센다. 동시에 들어온 요청도 세도록 검사와 동시에 차감한다. */
class AttemptLimiter {
  constructor() { this.windows = new Map(); }
  take(key, max, now = Date.now()) {
    const current = this.windows.get(key);
    if (!current || now >= current.resetAt) { this.windows.set(key, { count: 1, resetAt: now + WINDOW_MS }); return; }
    if (current.count >= max) throw new ApiError(429, 'too_many_attempts');
    current.count += 1;
  }
  clear(key) { this.windows.delete(key); }
  sweep(now = Date.now()) { for (const [key, value] of this.windows) if (now >= value.resetAt) this.windows.delete(key); }
}

async function readJson(request) {
  // 다른 사이트의 폼은 이 형식을 보낼 수 없다.
  if (!/^application\/json\b/i.test(request.headers['content-type'] || '')) throw new ApiError(415, 'invalid_request');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new ApiError(413, 'invalid_request');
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
  /** `starters`는 가입하면 바로 받는 차량이다. */
  constructor(database, { starters, allowOrigin, trustProxy = false, secureCookie = false }) {
    Object.assign(this, { database, starters, allowOrigin, trustProxy, secureCookie });
    this.limiter = new AttemptLimiter();
    this.decoyHash = null;
    this.routes = {
      'GET /api/me': this.me,
      'POST /api/signup': this.signup,
      'POST /api/login': this.login,
      'POST /api/logout': this.logout,
      'PUT /api/garage/vehicle': this.selectVehicle,
      'PUT /api/garage/paint': this.paintVehicle,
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
      const body = request.method === 'GET' ? null : await readJson(request);
      const pool = await this.database.open();
      if (!pool) {
        // 첫 화면의 상태 확인은 오류가 아니다. 비회원으로 시작하면 된다.
        if (route === this.me) { reply(200, { available: false, user: null }); return; }
        throw new ApiError(503, 'unavailable');
      }
      const { status = 200, user = null, cookie } = await route.call(this, { pool, request, body });
      reply(status, { available: true, user }, cookie === undefined ? {} : { 'set-cookie': this.cookie(request, cookie) });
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
    const { username, nickname, password } = readSignup(body);
    this.limiter.take(`signup:${this.address(request)}`, MAX_SIGNUPS_PER_ADDRESS);
    const vehicle = this.starters.includes(body.vehicle) ? body.vehicle : this.starters[0];
    const paints = Object.fromEntries(this.starters.filter(id => isPaint(body.paints?.[id])).map(id => [id, body.paints[id]]));
    const hash = await hashPassword(password);
    const token = randomBytes(32).toString('base64url');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [{ insertId }] = await connection.execute(
        'INSERT INTO users (username, nickname, password_hash, selected_vehicle, created_at, last_login_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())',
        [username, nickname, hash, vehicle]);
      await this.grant(connection, insertId, this.starters, paints);
      await this.openSession(connection, insertId, token);
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => {});
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const field = error.sqlMessage.includes('uq_users_nickname') ? 'nickname' : 'username';
      throw new ApiError(409, `${field}_taken`, field);
    } finally {
      connection.release();
    }
    return { status: 201, cookie: token, user: { username, nickname, selectedVehicle: vehicle, vehicles: [...this.starters], paints } };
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

  /** `paint`가 null이면 기본색으로 되돌린다. */
  async paintVehicle({ pool, request, body }) {
    const user = await this.currentUser(pool, request);
    if (!user) throw new ApiError(401, 'login_required');
    if (typeof body.vehicle !== 'string' || !user.vehicles.includes(body.vehicle)) throw new ApiError(403, 'vehicle_not_owned');
    if (body.paint !== null && !isPaint(body.paint)) throw new ApiError(400, 'invalid_request');
    await pool.execute('UPDATE user_vehicles v JOIN users u ON u.id = v.user_id SET v.paint_color = ? WHERE u.username = ? AND v.vehicle_id = ?', [body.paint, user.username, body.vehicle]);
    const { [body.vehicle]: _, ...paints } = user.paints;
    return { user: { ...user, paints: body.paint ? { ...paints, [body.vehicle]: body.paint } : paints } };
  }

  async currentUser(pool, request) {
    const token = sessionToken(request);
    return token ? this.userByToken(pool, token) : null;
  }

  async userByToken(pool, token) {
    const [[row]] = await pool.execute(
      'SELECT u.id, u.username, u.nickname, u.selected_vehicle FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()',
      [sha256(token)]);
    if (!row) return null;
    const [owned] = await pool.execute('SELECT vehicle_id, paint_color FROM user_vehicles WHERE user_id = ?', [row.id]);
    const vehicles = owned.map(item => item.vehicle_id);
    const paints = Object.fromEntries(owned.filter(item => item.paint_color).map(item => [item.vehicle_id, item.paint_color]));
    // 가입한 뒤에 기본 차량이 늘어나면 기존 회원에게도 준다.
    const missing = this.starters.filter(id => !vehicles.includes(id));
    if (missing.length) await this.grant(pool, row.id, missing);
    return { username: row.username, nickname: row.nickname, selectedVehicle: row.selected_vehicle, vehicles: [...vehicles, ...missing], paints };
  }

  async grant(connection, userId, vehicles, paints = {}) {
    for (const vehicle of vehicles) await connection.execute('INSERT IGNORE INTO user_vehicles (user_id, vehicle_id, acquired_at, paint_color) VALUES (?, ?, UTC_TIMESTAMP(), ?)', [userId, vehicle, paints[vehicle] ?? null]);
  }

  async openSession(connection, userId, token) {
    await connection.execute(`INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL ${SESSION_DAYS} DAY)`, [sha256(token), userId]);
  }

  async deleteExpired() {
    try { await this.database.pool?.execute('DELETE FROM user_sessions WHERE expires_at <= UTC_TIMESTAMP()'); } catch (error) { console.error('session cleanup failed:', error.code || error.message); }
  }
}
