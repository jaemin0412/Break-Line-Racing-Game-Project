#!/usr/bin/env node
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Accounts, DRIVER_IDS, isPaint } from './accounts.mjs';
import { createMailer } from './mail.mjs';
import { Database, databaseConfig } from './db.mjs';
import { nearestShortcut } from './verifyRun.mjs';
import { checkpointPoints, courseMaxSpeed, pointAt, sampleTrack } from './track.mjs';

// 이미 있는 환경 변수는 덮어쓰지 않는다. 파일이 없으면 환경 변수만 쓴다.
try { process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), '.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }

const MARKER = 'brakeline-v4';
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const STATIC_ROOT = resolve(process.env.STATIC_ROOT || join(dirname(fileURLToPath(import.meta.url)), '../dist'));
const TRACK_FILE = process.env.TRACK_FILE || join(dirname(fileURLToPath(import.meta.url)), '../shared/track.json');
const RULES_FILE = process.env.RULES_FILE || join(dirname(fileURLToPath(import.meta.url)), '../shared/rules.json');
const SHORTCUT_PATHS_FILE = join(dirname(fileURLToPath(import.meta.url)), '../shared/shortcut-paths.json');
const BONUS_TRACKS_FILE = join(dirname(fileURLToPath(import.meta.url)), '../shared/bonus-tracks.json');
const SNAPSHOT_HZ = 20;
const RECONNECT_GRACE_MS = 60_000;
const ROOM_IDLE_MS = 10 * 60_000;
const SEATS = ['p1', 'p2', 'p3', 'p4'];
const MAX_PLAYERS = 4;
const MAX_SPECTATORS = 8;
const GRID_OFFSETS = [-16, -22, -28, -34];
const GRID_LANES = [3.6, -3.6, 7.2, -7.2];
const CHECKPOINT_REACH = 14;
// 나란히 달릴 때 순위가 깜빡이지 않도록, 이만큼(m) 앞서야 추월로 본다.
const OVERTAKE_MARGIN = 0.6;
const TRACK_MARGIN = 10;
// 지름길을 달리는 것으로 보는 도로 바깥 여유와, pose 사이에 나아갈 수 있는 거리(m). pose가 몇 번 빠져도 이어진다.
const SHORTCUT_MARGIN = 3;
const SHORTCUT_STEP = 60;
// 두 길이 벌어진 뒤 이 거리까지는 본선에서 막 옮겨 탄 것으로 본다.
const SHORTCUT_ENTRY = 30;
const MAX_LATENCY_MS = 1000;
// pose가 이만큼 끊긴 차는 스냅샷에서 뺀다. 계속 실으면 클라이언트의 stale 판정이 동작하지 않는다.
const POSE_STALE_MS = 1000;
// 양쪽 예측 위치의 오차로 허용하는 충돌 거리 여유(m).
const CONTACT_TOLERANCE = 2;
const MAX_MESSAGES_PER_SECOND = 90;
const MAX_ROOMS = 128;
const MAX_CLIENTS = 256;
const MAX_BUFFERED_BYTES = 64 * 1024;
const POSE_POSITION_LIMIT = 500;
const MIN_LAP_MS = timing('MIN_LAP_MS', 6000, 0, 60_000);
const FINISHED_MS = timing('FINISHED_MS', 9000, 0, 60_000);

function timing(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}
const rulesData = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const COUNTDOWN_MS = timing('COUNTDOWN_MS', Number(rulesData.countdown_ms), 0, 10_000);
const RACE_TIMEOUT_MS = timing('RACE_TIMEOUT_MS', Number(rulesData.race_timeout_ms), 100, 300_000);
// 아무도 완주하지 않아도 방이 영원히 잠기지 않도록 하는 경주 전체 제한시간.
const RACE_LIMIT_MS = timing('RACE_LIMIT_MS', 600_000, 100, 3_600_000);
const CAR_KEYS = ['accel', 'brake', 'reverseAccel', 'maxSpeed', 'maxReverse', 'drag', 'rolling', 'grip', 'driftGrip', 'turnRate', 'driftTurn', 'carRadius'];
for (const key of CAR_KEYS) {
  const value = rulesData.car?.[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`Invalid car rule: ${key}`);
}
const CAR = Object.fromEntries(CAR_KEYS.map(key => [key, rulesData.car[key]]));
const VEHICLES = rulesData.vehicles;
const VEHICLE_IDS = new Set(Object.keys(VEHICLES));
const VEHICLE_KEYS = ['accel', 'brake', 'maxSpeed', 'grip', 'driftGrip', 'turnRate', 'driftTurn', 'driftCharge', 'mass'];
for (const id of VEHICLE_IDS) for (const key of VEHICLE_KEYS) {
  const value = VEHICLES?.[id]?.[key];
  if (typeof value !== 'number' || !(value >= 0.5 && value <= 2)) throw new Error(`Invalid vehicle rule: ${id}.${key}`);
}
const COLLISION = rulesData.collision;
if (!COLLISION || !['restitution', 'max_impulse', 'cooldown_ms', 'pose_grace_ms'].every(key => typeof COLLISION[key] === 'number' && Number.isFinite(COLLISION[key]))) throw new Error('Invalid collision rules');
const DEFAULT_COURSE = 'harbor-sprint';
/** 방장이 고를 수 있는 코스. 하버 타임어택과 온라인 기본 코스는 배경(track.id)이 같아 따로 이름을 붙인다. */
const COURSES = new Map();
const SHORTCUT_PATHS = JSON.parse(readFileSync(SHORTCUT_PATHS_FILE, 'utf8'));
function addCourse(id, data, maxSpeed) {
  const sampled = sampleTrack(data);
  const { name, theme, width, laps, checkpoints, points, heights, jumps, shortcuts } = data;
  // 좁은 코스에서는 바깥 줄이 갓길로 나가지 않도록 출발 줄을 안쪽으로 모은다. 클라이언트 gridFor와 같다.
  const spread = Math.min(1, (width / 2 - 1.8) / 7.2);
  COURSES.set(id, {
    id, sampled, checkpoints: checkpointPoints(sampled, checkpoints), shortcuts: shortcuts ? SHORTCUT_PATHS.filter(route => route.course === id) : [],
    track: { id: data.id, name, ...(theme ? { theme } : {}), width, laps, checkpoints, points, ...(heights ? { heights } : {}), ...(jumps ? { jumps } : {}), ...(shortcuts ? { shortcuts } : {}) },
    car: maxSpeed ? { ...CAR, maxSpeed: maxSpeed(sampled.length) } : CAR,
    grid: Object.fromEntries(SEATS.map((seat, index) => [seat, pointAt(sampled, GRID_OFFSETS[index], GRID_LANES[index] * spread)])),
  });
}
addCourse(DEFAULT_COURSE, JSON.parse(readFileSync(TRACK_FILE, 'utf8')));
for (const data of JSON.parse(readFileSync(BONUS_TRACKS_FILE, 'utf8'))) addCourse(data.id, data, courseMaxSpeed);
const BASE_LENGTH = 1500;
// 한 바퀴가 긴 코스는 뒤처진 차가 들어올 시간도 그만큼 더 준다.
for (const course of COURSES.values()) course.raceTimeoutMs = Math.min(300_000, Math.round(RACE_TIMEOUT_MS * Math.max(1, course.sampled.length / BASE_LENGTH)));
const CHECKPOINT_COUNT = COURSES.get(DEFAULT_COURSE).track.checkpoints;
if ([...COURSES.values()].some(course => course.track.checkpoints !== CHECKPOINT_COUNT)) throw new Error('Every course needs the same number of checkpoints');
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.webp', 'image/webp'], ['.svg', 'image/svg+xml'], ['.ttf', 'font/ttf'], ['.woff2', 'font/woff2'], ['.glb', 'model/gltf-binary'], ['.ogg', 'audio/ogg'], ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'],
]);
const rooms = new Map();
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error('Invalid PORT');
const finite = value => typeof value === 'number' && Number.isFinite(value);
const token = () => randomBytes(18).toString('base64url');
const cleanRoomCode = value => {
  const code = String(value || '').toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(code) ? code : '';
};
function sendText(ws, text) {
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) { ws.terminate(); return; }
  if (ws.readyState === WebSocket.OPEN) ws.send(text);
}
const send = (ws, payload) => sendText(ws, JSON.stringify(payload));
const emptySeat = () => ({ token: '', name: null, bestLapMs: 0, socket: null, disconnectedAt: 0, ready: false, vehicle: 'kart', paint: null, driver: DRIVER_IDS[0], playing: false, lap: 0, cp: CHECKPOINT_COUNT - 1, travelled: 0, route: null, finished: false, place: 0, timeMs: 0, lapAt: 0, poseSeq: 0, pose: null, poseAt: 0 });
const emptyCars = () => Object.fromEntries(SEATS.map(seat => [seat, null]));
const poseFields = pose => ({ x: pose.x, z: pose.z, vx: pose.vx, vz: pose.vz, yaw: pose.yaw, steer: pose.steer, throttle: pose.throttle, brake: pose.brake, drifting: pose.drifting, boosting: pose.boosting, vehicle: pose.vehicle });

/** Rooms own membership, readiness, round phases and race adjudication—not vehicle physics. */
class Room {
  constructor(code) {
    this.code = code;
    this.lastActivity = Date.now();
    this.seq = 0;
    this.frame = 0;
    this.round = 0;
    this.event = { seq: 0, kind: '', seat: '' };
    this.winner = '';
    this.host = null;
    this.course = COURSES.get(DEFAULT_COURSE);
    this.phase = 'waiting';
    this.phaseEndsAt = 0;
    this.raceStartedAt = 0;
    this.finishCount = 0;
    this.firstFinishAt = 0;
    this.impactId = 0;
    this.pairImpactAt = new Map();
    this.order = [];
    this.seats = Object.fromEntries(SEATS.map(seat => [seat, emptySeat()]));
    this.observers = new Set();
  }
  connected(seat) { return this.seats[seat].socket?.readyState === WebSocket.OPEN; }
  connectedSeats() { return SEATS.filter(seat => this.connected(seat)); }
  starters() { return SEATS.filter(seat => this.seats[seat].playing && this.connected(seat)); }
  reconcileHost() {
    if (!this.host || !this.connected(this.host)) this.host = this.connectedSeats()[0] || null;
  }
  attach(ws, seat) {
    const state = this.seats[seat];
    Object.assign(state, { socket: ws, disconnectedAt: 0, poseSeq: 0 });
    ws.room = this;
    ws.role = seat;
    this.reconcileHost();
  }
  sendError(ws, code) { send(ws, { type: 'error', marker: MARKER, room: this.code, code }); }
  /** 재접속 유예 안에 있는 좌석의 토큰인지. */
  resumable(state, resumeToken) {
    return Boolean(resumeToken) && state.token === resumeToken && (!state.disconnectedAt || Date.now() - state.disconnectedAt <= RECONNECT_GRACE_MS);
  }
  canResume(resumeToken) { return SEATS.some(seat => this.resumable(this.seats[seat], resumeToken)); }
  claim(ws, resumeToken) {
    this.lastActivity = Date.now();
    let role = 'spectator';
    let resumed = false;
    for (const seat of SEATS) {
      const state = this.seats[seat];
      if (this.resumable(state, resumeToken)) {
        if (state.socket && state.socket !== ws && state.socket.readyState === WebSocket.OPEN) state.socket.close(4001, 'seat resumed elsewhere');
        role = seat;
        resumed = true;
        this.attach(ws, seat);
        break;
      }
    }
    if (role === 'spectator' && this.phase === 'waiting') {
      const seat = SEATS.find(value => !this.seats[value].token);
      if (seat) {
        role = seat;
        this.occupy(ws, seat);
      }
    }
    if (role === 'spectator') {
      if (this.observers.size >= MAX_SPECTATORS) { ws.close(1013, 'room full'); return; }
      this.observers.add(ws);
      ws.room = this;
      ws.role = 'spectator';
    }
    this.reconcileHost();
    this.sendWelcome(ws, role, resumed);
    this.broadcast();
  }
  /** 빈 좌석을 새 토큰과 함께 배정한다. */
  occupy(ws, seat) {
    Object.assign(this.seats[seat], { token: token(), name: null, bestLapMs: 0, ready: false, vehicle: 'kart', paint: null, driver: DRIVER_IDS[0], playing: false, lap: 0, cp: CHECKPOINT_COUNT - 1, travelled: 0, route: null, finished: false, place: 0, timeMs: 0, pose: null });
    this.attach(ws, seat);
  }
  /** 대기실에 빈 좌석이 있으면 먼저 온 관전자부터 앉힌다. 스스로 나간 사람은 제외한다. */
  promoteSpectators() {
    let promoted = false;
    for (const ws of this.observers) {
      const seat = SEATS.find(value => !this.seats[value].token);
      if (!seat) break;
      if (ws.leftSeat || ws.readyState !== WebSocket.OPEN) continue;
      this.observers.delete(ws);
      this.occupy(ws, seat);
      this.sendWelcome(ws, seat, false);
      promoted = true;
    }
    if (promoted) this.broadcast();
  }
  sendWelcome(ws, role, resumed) {
    const state = role === 'spectator' ? null : this.seats[role];
    send(ws, {
      type: 'welcome', marker: MARKER, room: this.code, role, host: this.host, max_players: MAX_PLAYERS,
      resume_token: state?.token || '', ...this.courseRules(), round: this.round, phase: this.phase, resumed, progress: state ? { lap: state.lap, cp: state.cp } : { lap: 0, cp: CHECKPOINT_COUNT - 1 },
      resume_pose: resumed && state?.pose ? poseFields(state.pose) : null,
    });
  }
  courseRules() {
    const { track, car, grid, raceTimeoutMs } = this.course;
    return { rules: { track, car, vehicles: VEHICLES, collision: COLLISION, countdown_ms: COUNTDOWN_MS, race_timeout_ms: raceTimeoutMs }, grid };
  }
  release(ws) {
    this.lastActivity = Date.now();
    if (ws.role && SEATS.includes(ws.role)) {
      const seat = this.seats[ws.role];
      if (seat.socket === ws) {
        Object.assign(seat, { socket: null, disconnectedAt: Date.now() });
        this.reconcileHost();
        this.cancelUndermannedCountdown(Date.now());
      }
    } else this.observers.delete(ws);
    this.broadcast();
  }
  cancelUndermannedCountdown(now) {
    if (this.phase === 'countdown' && this.starters().length < 2) {
      this.setPhase('waiting', 0, now);
      for (const seat of SEATS) Object.assign(this.seats[seat], { playing: false, ready: this.connected(seat) && this.seats[seat].ready });
      this.emit('');
    }
  }
  handleCommand(ws, message) {
    const seat = ws.role;
    if (!SEATS.includes(seat) || this.seats[seat].socket !== ws) return;
    if (message.marker !== MARKER || message.room !== this.code) { this.sendError(ws, 'invalid_message'); return; }
    if (message.type === 'room:ready') {
      if (this.phase !== 'waiting') { this.sendError(ws, 'room_locked'); return; }
      if (typeof message.ready !== 'boolean' || !VEHICLE_IDS.has(message.vehicle)) { this.sendError(ws, 'invalid_message'); return; }
      const state = this.seats[seat];
      state.ready = message.ready;
      if (message.ready) Object.assign(state, { vehicle: message.vehicle, paint: isPaint(message.paint) ? message.paint : null, driver: DRIVER_IDS.includes(message.driver) ? message.driver : DRIVER_IDS[0] });
      this.lastActivity = Date.now();
      this.broadcast();
      return;
    }
    if (message.type === 'room:course') {
      if (seat !== this.host) { this.sendError(ws, 'not_host'); return; }
      if (this.phase !== 'waiting') { this.sendError(ws, 'room_locked'); return; }
      const course = COURSES.get(message.course);
      if (!course) { this.sendError(ws, 'invalid_message'); return; }
      if (course === this.course) return;
      this.course = course;
      // 코스를 보고 차를 다시 고를 수 있게 준비를 푼다.
      for (const value of SEATS) this.seats[value].ready = false;
      this.lastActivity = Date.now();
      this.broadcastPayload({ type: 'course', marker: MARKER, room: this.code, ...this.courseRules() });
      this.broadcast();
      return;
    }
    if (message.type === 'room:name') {
      const name = accounts.redeemNameTicket(message.ticket);
      if (!name) return;
      this.seats[seat].name = name;
      this.broadcast();
      return;
    }
    if (message.type === 'room:start') {
      if (seat !== this.host) { this.sendError(ws, 'not_host'); return; }
      if (this.phase !== 'waiting') { this.sendError(ws, 'room_locked'); return; }
      const active = this.connectedSeats();
      if (active.length < 2 || active.some(value => !this.seats[value].ready)) { this.sendError(ws, 'not_ready'); return; }
      this.startRace(Date.now());
      this.broadcast();
      return;
    }
    if (message.type === 'room:leave') {
      const state = this.seats[seat];
      Object.assign(state, emptySeat());
      ws.role = 'spectator';
      ws.leftSeat = true;
      this.observers.add(ws);
      this.reconcileHost();
      this.lastActivity = Date.now();
      this.cancelUndermannedCountdown(Date.now());
      this.broadcast();
    }
  }
  acceptPose(seat, message) {
    const state = this.seats[seat];
    if (message.marker !== MARKER || message.room !== this.code || this.phase !== 'live' || !state.playing || state.finished || message.round !== this.round) return;
    if (!Number.isSafeInteger(message.seq) || message.seq <= state.poseSeq) return;
    const { x, z, vx, vz, yaw, lap, cp, lat, steer, throttle, brake, drifting, boosting, vehicle } = message;
    if (![x, z, vx, vz, yaw, steer, throttle, brake].every(finite) || Math.abs(x) > POSE_POSITION_LIMIT || Math.abs(z) > POSE_POSITION_LIMIT) return;
    if (typeof drifting !== 'boolean' || typeof boosting !== 'boolean' || !VEHICLE_IDS.has(vehicle)) return;
    if (Math.abs(steer) > 1 || throttle < 0 || throttle > 1 || brake < 0 || brake > 1) return;
    if (Math.hypot(vx, vz) > this.course.car.maxSpeed * 1.6 || Math.abs(yaw) > 20) return;
    if (!Number.isSafeInteger(lap) || lap < 0 || lap > this.course.track.laps + 1 || !Number.isSafeInteger(cp) || cp < 0 || cp >= CHECKPOINT_COUNT) return;
    const near = nearestCenter(this.course, x, z);
    const route = this.onShortcut(x, z);
    if (!Number.isSafeInteger(lat) || lat < 0 || lat > MAX_LATENCY_MS || (!route && near.distance > this.course.track.width / 2 + TRACK_MARGIN)) return;
    // The selected vehicle is frozen by room:ready for the entire countdown and race.
    state.poseSeq = message.seq;
    state.pose = { seq: message.seq, x, z, vx, vz, yaw, lat, steer, throttle, brake, drifting, boosting, vehicle: state.vehicle };
    state.poseAt = Date.now();
    this.lastActivity = state.poseAt;
    this.followShortcut(seat, state, route);
    this.progress(seat, state, lap, cp, x, z);
    // 지름길 위에서는 입구에서 출구까지 나아간 비율만큼 본선 위를 나아간 것으로 본다.
    state.travelled = state.route && near.distance > this.course.track.width / 2 ? this.travelledOn(state) : this.travelled(state, near.s);
    this.updateOrder();
  }
  contact(seat, message) {
    if (message.marker !== MARKER || message.room !== this.code || message.round !== this.round || !SEATS.includes(message.target) || message.target === seat) return;
    const now = Date.now();
    const [carAId, carBId] = [seat, message.target].sort();
    const a = this.seats[carAId], b = this.seats[carBId];
    if (this.phase !== 'live' || !a.playing || !b.playing || a.finished || b.finished || !this.connected(seat) || !this.connected(message.target)) return;
    if (!a.pose || !b.pose || now - a.poseAt > COLLISION.pose_grace_ms || now - b.poseAt > COLLISION.pose_grace_ms) return;
    const pair = `${carAId}:${carBId}`;
    if (now - (this.pairImpactAt.get(pair) || 0) < COLLISION.cooldown_ms) return;
    const predict = state => {
      const age = Math.max(0, Math.min(COLLISION.pose_grace_ms, now - state.poseAt + state.pose.lat)) / 1000;
      return { x: state.pose.x + state.pose.vx * age, z: state.pose.z + state.pose.vz * age, vx: state.pose.vx, vz: state.pose.vz, yaw: state.pose.yaw };
    };
    const pa = predict(a), pb = predict(b), dx = pb.x - pa.x, dz = pb.z - pa.z, distance = Math.hypot(dx, dz);
    const diameter = CAR.carRadius * 2;
    if (distance > diameter + CONTACT_TOLERANCE) return;
    // 법선은 항상 A에서 B를 향한다. 상대 속도로 정하면 멀어지는 차를 다시 끌어당긴다.
    let nx = distance > 0.001 ? dx : pa.vx - pb.vx;
    let nz = distance > 0.001 ? dz : pa.vz - pb.vz;
    const length = Math.hypot(nx, nz);
    if (length < 0.001) { nx = 1; nz = 0; } else { nx /= length; nz /= length; }
    const closing = (pa.vx - pb.vx) * nx + (pa.vz - pb.vz) * nz;
    const penetration = Math.max(0, diameter - distance);
    if (closing < 0.5 && penetration < 0.15) return;
    const impulse = Math.min(COLLISION.max_impulse, (1 + COLLISION.restitution) * Math.max(0, closing) / 2);
    const separation = Math.min(2, penetration + 0.08) / 2;
    if (impulse < 0.35 && penetration < 0.15) return;
    const contactPoint = { x: (pa.x + pb.x) * 0.5, z: (pa.z + pb.z) * 0.5 };
    // 무거운 차는 덜 밀리고 가벼운 차는 더 밀린다. 같은 차종끼리는 배율이 1이다.
    const massA = VEHICLES[a.vehicle].mass, massB = VEHICLES[b.vehicle].mass;
    const makeImpulse = (pose, position, sign, share) => {
      const vx = nx * impulse * sign * share;
      const vz = nz * impulse * sign * share;
      const armX = contactPoint.x - position.x;
      const armZ = contactPoint.z - position.z;
      const yaw = Math.max(-0.65, Math.min(0.65, (armZ * vx - armX * vz) * 0.1));
      const lateral = vx * Math.cos(pose.yaw) - vz * Math.sin(pose.yaw);
      const roll = Math.max(-0.65, Math.min(0.65, lateral * 0.045));
      return { vx, vz, yaw, roll };
    };
    const impulseA = makeImpulse(a.pose, pa, -1, 2 * massB / (massA + massB));
    const impulseB = makeImpulse(b.pose, pb, 1, 2 * massA / (massA + massB));
    const severity = Math.max(0, Math.min(1, impulse / COLLISION.max_impulse));
    this.pairImpactAt.set(pair, now);
    this.impactId += 1;
    this.broadcastPayload({
      type: 'race:collision', marker: MARKER, room: this.code, round: this.round,
      collisionId: `${this.round}:${this.impactId}`, serverTime: now,
      carAId, carBId, contactPoint, impulseA, impulseB,
      separationA: { x: -nx * separation, z: -nz * separation },
      separationB: { x: nx * separation, z: nz * separation }, severity,
    });
  }
  /** 본선이 아니라 지름길 위에 있으면 그 지름길과 입구에서부터의 거리. */
  onShortcut(x, z) {
    let best = null;
    for (const route of this.course.shortcuts) {
      const near = nearestShortcut(route, x, z);
      if (near.distance <= near.half + TRACK_MARGIN && (!best || near.distance - near.half < best.distance - best.half)) best = { route, ...near };
    }
    return best;
  }
  /** 지름길을 입구부터 이어서 달렸는지 따라가고, 다 지나면 건너뛴 체크포인트를 인정한다. 클라이언트 `ShortcutRun`과 같은 규칙이다. */
  followShortcut(side, state, on) {
    const inside = on && on.distance <= on.half + SHORTCUT_MARGIN ? on : null;
    const current = state.route;
    // 갈림목과 합류점에서는 두 도로가 겹친다. 입구에서 시작한 지름길만 따라간다.
    if (inside && inside.route !== current?.route) state.route = inside.s <= inside.route.clearFrom + SHORTCUT_ENTRY ? { route: inside.route, s: inside.s } : null;
    else if (inside && inside.s <= Math.max(current.s + SHORTCUT_STEP, current.route.clearFrom + SHORTCUT_ENTRY)) current.s = Math.max(current.s, inside.s);
    else if (!inside) state.route = null;
    const run = state.route ?? current;
    if (!run) return;
    const { route, s } = run;
    const done = (state.cp - route.fromCheckpoint + CHECKPOINT_COUNT) % CHECKPOINT_COUNT;
    const passed = s > Math.max(route.length * 0.6, route.landS);
    if (!passed || done >= route.toCheckpoint - route.fromCheckpoint) return;
    // 지름길은 결승선을 건너지 않으므로 랩은 그대로다.
    state.cp = route.toCheckpoint;
    this.broadcast();
  }
  progress(side, state, lap, cp, x, z) {
    const next = (state.cp + 1) % CHECKPOINT_COUNT;
    if (cp !== next || lap < state.lap || distanceToCheckpoint(this.course, x, z, cp) > CHECKPOINT_REACH) return;
    const now = Date.now();
    state.cp = cp;
    if (cp !== 0) { this.broadcast(); return; }
    if (state.lap > 0 && now - state.lapAt < MIN_LAP_MS) { this.broadcast(); return; }
    // 첫 랩은 화면의 랩타임과 같이 출발 신호부터 잰다.
    if (state.lap > 0) {
      const lapMs = now - (state.lap === 1 ? this.raceStartedAt : state.lapAt);
      state.bestLapMs = state.bestLapMs ? Math.min(state.bestLapMs, lapMs) : lapMs;
    }
    state.lap += 1;
    state.lapAt = now;
    if (state.lap > this.course.track.laps) {
      state.finished = true;
      state.timeMs = now - this.raceStartedAt;
      this.finishCount += 1;
      state.place = this.finishCount;
      if (!this.firstFinishAt) this.firstFinishAt = now;
      if (state.place === 1) this.winner = side;
      this.emit('finish', side);
      this.checkRaceEnd(now);
    } else this.emit('lap', side);
  }
  setPhase(phase, durationMs, now = Date.now()) {
    this.phase = phase;
    this.phaseEndsAt = durationMs > 0 ? now + durationMs : 0;
  }
  startRace(now) {
    this.round += 1;
    this.winner = '';
    this.finishCount = 0;
    this.firstFinishAt = 0;
    this.raceStartedAt = 0;
    this.pairImpactAt.clear();
    for (const [index, seat] of SEATS.entries()) {
      const state = this.seats[seat];
      Object.assign(state, { playing: state.ready && this.connected(seat), lap: 0, cp: CHECKPOINT_COUNT - 1, travelled: GRID_OFFSETS[index], route: null, finished: false, place: 0, timeMs: 0, lapAt: 0, bestLapMs: 0, pose: null, poseAt: 0 });
    }
    this.order = [];
    this.updateOrder();
    this.setPhase('countdown', COUNTDOWN_MS, now);
    this.emit('');
  }
  checkRaceEnd(now) {
    if (this.phase !== 'live') return;
    const active = SEATS.filter(seat => this.seats[seat].playing);
    // 참가자가 모두 나갔거나 재접속 유예가 끝났으면 결과를 낼 대상이 없으므로 바로 대기실로 돌린다.
    if (active.length === 0) { this.resetAfterRace(now); return; }
    const allFinished = active.every(seat => this.seats[seat].finished);
    const timedOut = (this.firstFinishAt > 0 && now - this.firstFinishAt > this.course.raceTimeoutMs) || now - this.raceStartedAt > RACE_LIMIT_MS;
    if (!allFinished && !timedOut) return;
    const rest = active.filter(seat => !this.seats[seat].finished).sort((a, b) => this.rankOf(a) - this.rankOf(b));
    for (const seat of rest) {
      this.finishCount += 1;
      Object.assign(this.seats[seat], { place: this.finishCount, finished: true, timeMs: 0 });
    }
    if (!this.winner) this.winner = SEATS.find(seat => this.seats[seat].place === 1) || '';
    this.setPhase('finished', FINISHED_MS, now);
    this.emit('race', this.winner);
  }
  resetAfterRace(now) {
    this.setPhase('waiting', 0, now);
    this.raceStartedAt = 0;
    this.winner = '';
    this.firstFinishAt = 0;
    this.finishCount = 0;
    for (const seat of SEATS) Object.assign(this.seats[seat], { ready: false, playing: false, lap: 0, cp: CHECKPOINT_COUNT - 1, travelled: 0, route: null, finished: false, place: 0, timeMs: 0, lapAt: 0, bestLapMs: 0, pose: null, poseAt: 0 });
    this.emit('');
  }
  tick(now) {
    for (const seat of SEATS) {
      const state = this.seats[seat];
      if (state.token && state.disconnectedAt && now - state.disconnectedAt > RECONNECT_GRACE_MS) Object.assign(state, emptySeat());
    }
    this.reconcileHost();
    if (this.phase === 'waiting') this.promoteSpectators();
    if (this.phase === 'countdown' && this.starters().length < 2) {
      this.setPhase('waiting', 0, now);
      for (const seat of SEATS) Object.assign(this.seats[seat], { playing: false });
      this.emit('');
      return;
    }
    if (this.phase === 'live') { this.checkRaceEnd(now); return; }
    if (!this.phaseEndsAt || now < this.phaseEndsAt) return;
    if (this.phase === 'countdown') {
      this.raceStartedAt = now;
      for (const seat of SEATS) if (this.seats[seat].playing) this.seats[seat].poseAt = now;
      this.setPhase('live', 0, now);
      this.emit('start', '');
    } else if (this.phase === 'finished') this.resetAfterRace(now);
  }
  emit(kind, seat = '') {
    this.event = { seq: this.event.seq + 1, kind, seat };
    this.broadcast();
  }
  roomState() {
    this.seq += 1;
    const seats = Object.fromEntries(SEATS.map(seat => {
      const state = this.seats[seat];
      return [seat, { connected: this.connected(seat), ready: state.ready, playing: state.playing, lap: state.lap, cp: state.cp, finished: state.finished, place: state.playing ? this.rankOf(seat) : state.place, time_ms: state.timeMs, best_lap_ms: state.bestLapMs, vehicle: state.vehicle, paint: state.paint, driver: state.driver, name: state.name }];
    }));
    return { type: 'room', marker: MARKER, room: this.code, seq: this.seq, round: this.round, phase: this.phase, phase_ends_in_ms: this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - Date.now()) : 0, race_elapsed_ms: this.phase === 'live' && this.raceStartedAt ? Math.max(0, Date.now() - this.raceStartedAt) : 0, host: this.host, course: this.course.id, max_players: MAX_PLAYERS, seats, winner: this.winner, event: { ...this.event } };
  }
  broadcastPayload(payload) {
    const text = JSON.stringify(payload);
    for (const seat of SEATS) if (this.connected(seat)) sendText(this.seats[seat].socket, text);
    for (const ws of this.observers) {
      if (ws.readyState === WebSocket.OPEN) sendText(ws, text);
      else this.observers.delete(ws);
    }
  }
  broadcast() { this.broadcastPayload(this.roomState()); }
  snapshot(now) {
    this.frame += 1;
    const cars = emptyCars();
    for (const seat of SEATS) {
      const state = this.seats[seat];
      if (!this.connected(seat) || !state.playing || !state.pose || now - state.poseAt > POSE_STALE_MS) continue;
      cars[seat] = { seat, seq: state.pose.seq, ...poseFields(state.pose), lap: state.lap, cp: state.cp, lat: state.pose.lat, pose_time_ms: state.poseAt - state.pose.lat, place: state.place || this.rankOf(seat) };
    }
    return { type: 'snapshot', marker: MARKER, room: this.code, frame: this.frame, round: this.round, server_time_ms: now, cars };
  }
  /** 출발선에서 달린 거리(m). 인정된 체크포인트부터 재므로 체크포인트를 건너뛰어 앞설 수 없다. */
  travelled(state, s) {
    const { length } = this.course.sampled;
    const spacing = length / CHECKPOINT_COUNT;
    const offset = ((s - state.cp * spacing + length * 1.5) % length) - length / 2;
    return ((state.lap - 1) * CHECKPOINT_COUNT + state.cp) * spacing + Math.max(-CHECKPOINT_REACH, Math.min(spacing + CHECKPOINT_REACH, offset));
  }
  travelledOn({ lap, route: { route, s } }) {
    return (lap - 1) * this.course.sampled.length + route.fromS + s / route.length * (route.toS - route.fromS);
  }
  /** 직전 순서에서 시작해 앞지른 차만 자리를 바꾼다. 클라이언트 `src/game/standings.ts`와 같은 규칙이다. */
  updateOrder() {
    const order = [...this.order, ...SEATS.filter(seat => !this.order.includes(seat))].filter(seat => this.seats[seat].playing);
    const passes = (behind, ahead) => {
      if (behind.finished || ahead.finished) return behind.finished && (!ahead.finished || behind.place < ahead.place);
      return behind.travelled > ahead.travelled + OVERTAKE_MARGIN;
    };
    for (let i = 1; i < order.length; i += 1) for (let j = i; j > 0 && passes(this.seats[order[j]], this.seats[order[j - 1]]); j -= 1) [order[j - 1], order[j]] = [order[j], order[j - 1]];
    this.order = order;
  }
  rankOf(seat) {
    if (this.seats[seat].finished) return this.seats[seat].place;
    return this.order.filter(value => this.seats[value].playing).indexOf(seat) + 1;
  }
}
/** 가장 가까운 중심선 지점까지의 거리와 그 지점의 위치 s(m). */
function nearestCenter({ sampled }, x, z) {
  let best = Infinity, near = sampled.samples[0];
  for (const sample of sampled.samples) {
    const squared = (x - sample.x) ** 2 + (z - sample.z) ** 2;
    if (squared < best) { best = squared; near = sample; }
  }
  return { distance: Math.sqrt(best), s: near.s + (x - near.x) * near.tx + (z - near.z) * near.tz };
}
function distanceToCheckpoint(course, x, z, index) { const point = course.checkpoints[index]; return Math.hypot(x - point.x, z - point.z); }
function roomFor(code) { if (!rooms.has(code)) rooms.set(code, new Room(code)); return rooms.get(code); }

/** 브라우저가 보낸 Origin이 이 서버이거나 허용 목록에 있는지. */
function originAllowed(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    if (['http:', 'https:'].includes(url.protocol) && url.host === request.headers.host) return true;
  } catch {}
  return allowedOrigins.has(origin);
}
const database = new Database(databaseConfig());
const accounts = new Accounts(database, { mailer: createMailer(), operator: { name: process.env.OPERATOR_NAME, contact: process.env.OPERATOR_CONTACT }, allowOrigin: originAllowed, trustProxy: process.env.TRUST_PROXY === '1', secureCookie: process.env.COOKIE_SECURE === '1' });

// 바탕화면 아이콘(scripts/desktop/launch.mjs)으로 켰을 때만 쓴다. 게임 창이 모두 닫히면 서버도 끈다.
const LOCAL_SESSION = process.env.LOCAL_SESSION === '1';
const LOCAL_IDLE_MS = timing('LOCAL_IDLE_MS', 20_000, 100, 600_000);
const localSessions = new Set();
let localIdleTimer;
function armLocalExit(delay = LOCAL_IDLE_MS) {
  clearTimeout(localIdleTimer);
  // 새로고침으로 잠깐 끊긴 것과 구분하려고 기다린다.
  if (LOCAL_SESSION && localSessions.size === 0) localIdleTimer = setTimeout(() => process.emit('SIGTERM'), delay);
}

const httpServer = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ ok: true, marker: MARKER, rooms: rooms.size, uptime: process.uptime() }));
      return;
    }
    if (LOCAL_SESSION && url.pathname === '/local/session') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      response.write('retry: 1000\n\n');
      localSessions.add(response);
      clearTimeout(localIdleTimer);
      response.on('close', () => { localSessions.delete(response); armLocalExit(); });
      return;
    }
    if (url.pathname.startsWith('/api/')) { await accounts.handle(request, response, url.pathname); return; }
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const relative = normalize(pathname).replace(/^([/\\])+/, '');
    const filePath = resolve(STATIC_ROOT, relative);
    if (!filePath.startsWith(STATIC_ROOT + sep) && filePath !== STATIC_ROOT) throw new Error('invalid path');
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const physicalRoot = await realpath(STATIC_ROOT);
    const physicalFile = await realpath(filePath);
    if (!physicalFile.startsWith(physicalRoot + sep) || relative.split(/[\\/]/).some(part => part.startsWith('.'))) throw new Error('invalid path');
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    response.writeHead(200, { 'content-type': MIME.get(extname(filePath).toLowerCase()) || 'application/octet-stream', 'cache-control': filePath.endsWith('index.html') || filePath.endsWith('bootstrap.json') ? 'no-store' : 'public, max-age=3600', 'x-content-type-options': 'nosniff', 'content-length': info.size });
    if (request.method === 'HEAD') response.end(); else await pipeline(createReadStream(physicalFile), response);
  } catch {
    if (response.headersSent) { response.destroy(); return; }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});
const websocketServer = new WebSocketServer({ noServer: true, maxPayload: 4096 });
function deny(socket, status = 403) { socket.write(`HTTP/1.1 ${status} Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); }
httpServer.on('upgrade', (request, socket, head) => {
  let url;
  try { url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`); } catch { socket.destroy(); return; }
  if (websocketServer.clients.size >= MAX_CLIENTS || !originAllowed(request)) { deny(socket); return; }
  if (url.pathname !== '/ws') { deny(socket, 404); return; }
  const roomCode = cleanRoomCode(url.searchParams.get('room'));
  const action = url.searchParams.get('action') || 'auto';
  if (!roomCode || !['auto', 'room:create', 'room:join'].includes(action)) { deny(socket); return; }
  // 방장이 자기 방으로 돌아오는 경우(유효한 재접속 토큰)는 중복 생성이 아니다.
  if (action === 'room:create' && rooms.has(roomCode) && !rooms.get(roomCode).canResume(url.searchParams.get('resume') || '')) {
    websocketServer.handleUpgrade(request, socket, head, ws => {
      send(ws, { type: 'error', marker: MARKER, room: roomCode, code: 'room_exists' }); ws.close(1008, 'room exists');
    });
    return;
  }
  if (action === 'room:join' && !rooms.has(roomCode)) {
    websocketServer.handleUpgrade(request, socket, head, ws => {
      send(ws, { type: 'error', marker: MARKER, room: roomCode, code: 'room_not_found' }); ws.close(1008, 'room not found');
    });
    return;
  }
  if (action !== 'room:join' && !rooms.has(roomCode) && rooms.size >= MAX_ROOMS) { deny(socket, 503); return; }
  websocketServer.handleUpgrade(request, socket, head, ws => websocketServer.emit('connection', ws, request, roomCode, url.searchParams.get('resume') || ''));
});
websocketServer.on('connection', (ws, _request, roomCode, resumeToken) => {
  const room = roomFor(roomCode);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  let messageWindow = Date.now(), messageCount = 0;
  room.claim(ws, resumeToken);
  ws.on('message', data => {
    try {
      if (Date.now() - messageWindow >= 1000) { messageWindow = Date.now(); messageCount = 0; }
      if (++messageCount > MAX_MESSAGES_PER_SECOND) { ws.close(1008, 'message rate exceeded'); return; }
      const message = JSON.parse(data.toString());
      if (!message || typeof message !== 'object' || Array.isArray(message)) { room.sendError(ws, 'invalid_message'); return; }
      if (message.type === 'ping') {
        if (message.marker !== MARKER || message.room !== room.code || !Number.isSafeInteger(message.t) || message.t < 0) room.sendError(ws, 'invalid_message');
        else send(ws, { type: 'pong', marker: MARKER, room: room.code, t: message.t, server_time_ms: Date.now() });
      } else if (message.type === 'pose' && SEATS.includes(ws.role) && room.seats[ws.role].socket === ws) room.acceptPose(ws.role, message);
      else if (message.type === 'contact' && SEATS.includes(ws.role) && room.seats[ws.role].socket === ws) room.contact(ws.role, message);
      else if (['room:ready', 'room:course', 'room:name', 'room:start', 'room:leave'].includes(message.type)) room.handleCommand(ws, message);
      else room.sendError(ws, 'invalid_message');
    } catch { room.sendError(ws, 'invalid_message'); }
  });
  ws.on('close', () => room.release(ws));
  ws.on('error', () => room.release(ws));
});
setInterval(() => {
  for (const ws of websocketServer.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 15_000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    room.tick(now);
    const hasSockets = room.connectedSeats().length > 0 || room.observers.size > 0;
    if (!hasSockets && now - room.lastActivity > ROOM_IDLE_MS) rooms.delete(code);
    else if (hasSockets) room.broadcastPayload(room.snapshot(now));
  }
}, 50).unref();
httpServer.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ marker: MARKER, status: 'listening', host: HOST, port: httpServer.address().port, courses: [...COURSES.keys()], staticRoot: STATIC_ROOT }));
  void database.open();
  // 처음에는 브라우저가 켜지는 시간을 넉넉히 준다.
  armLocalExit(LOCAL_IDLE_MS * 3);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  for (const room of rooms.values()) {
    for (const seat of SEATS) room.seats[seat].socket?.close(1012, 'server restart');
    for (const observer of room.observers) observer.close(1012, 'server restart');
  }
  httpServer.close(() => database.close().catch(() => {}).finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 3000).unref();
});
