#!/usr/bin/env node
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { checkpointPoints, sampleTrack } from './track.mjs';

const MARKER = 'brakeline-v2';
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const STATIC_ROOT = resolve(process.env.STATIC_ROOT || join(dirname(fileURLToPath(import.meta.url)), '../dist'));
const TRACK_FILE = process.env.TRACK_FILE || join(dirname(fileURLToPath(import.meta.url)), '../shared/track.json');
const RULES_FILE = process.env.RULES_FILE || join(dirname(fileURLToPath(import.meta.url)), '../shared/rules.json');
// Phase deadlines and seat expiry only. There is no physics tick: each client drives its own car.
const HOUSEKEEPING_HZ = 20;
const RECONNECT_GRACE_MS = 60_000;
const ROOM_IDLE_MS = 10 * 60_000;
const MIN_PLAYERS = 2;
const FINISHED_MS = timing('FINISHED_MS', 9000, 0, 60_000);
const MIN_LAP_MS = timing('MIN_LAP_MS', 6000, 0, 60_000);
const SEATS = ['p1', 'p2'];
// Grid slots sit just before the start line, beyond the 14 m checkpoint trigger.
const GRID_OFFSETS = [-16, -22];
const GRID_LANES = [3.6, -3.6];
const CHECKPOINT_REACH = 14;
const TRACK_MARGIN = 10;
const MAX_LATENCY_MS = 1000;
const VEHICLE_IDS = new Set(['kart', 'bike', 'atv']);
const MAX_MESSAGES_PER_SECOND = 90;
const SILENT_MS = 4000;
const POSE_POSITION_LIMIT = 500;

// Shared with the client tests so the docs, the tests and the wire all use the same numbers.
const rulesData = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const CAR_KEYS = ['accel', 'brake', 'reverseAccel', 'maxSpeed', 'maxReverse', 'drag', 'rolling', 'grip', 'driftGrip', 'turnRate', 'driftTurn', 'carRadius'];
for (const key of CAR_KEYS) {
  const value = rulesData.car?.[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`Invalid car rule: ${key}`);
}
const CAR = Object.fromEntries(CAR_KEYS.map(key => [key, rulesData.car[key]]));
const COLLISION = rulesData.collision;
if (!COLLISION || !['restitution', 'max_impulse', 'cooldown_ms', 'pose_grace_ms'].every(key => typeof COLLISION[key] === 'number' && Number.isFinite(COLLISION[key]))) throw new Error('Invalid collision rules');
/** Timing from shared/rules.json; the env overrides exist only so the tests can run fast. */
function timing(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}
const COUNTDOWN_MS = timing('COUNTDOWN_MS', Number(rulesData.countdown_ms), 0, 10_000);
const RACE_TIMEOUT_MS = timing('RACE_TIMEOUT_MS', Number(rulesData.race_timeout_ms), 100, 300_000);

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'],
  ['.woff2', 'font/woff2'],
  ['.glb', 'model/gltf-binary'],
  ['.ogg', 'audio/ogg'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
]);

const rooms = new Map();
const MAX_ROOMS = 128;
const MAX_CLIENTS = 256;
const MAX_SPECTATORS = 8;
const MAX_BUFFERED_BYTES = 64 * 1024;
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error('Invalid PORT');

const trackData = JSON.parse(readFileSync(TRACK_FILE, 'utf8'));
const sampled = sampleTrack(trackData);
const TRACK = {
  id: trackData.id,
  name: trackData.name,
  width: trackData.width,
  laps: trackData.laps,
  checkpoints: trackData.checkpoints,
  points: trackData.points,
};
const CHECKPOINTS = checkpointPoints(sampled, TRACK.checkpoints);
const GRID = {};
for (let i = 0; i < SEATS.length; i += 1) {
  const index = Math.min(sampled.samples.length - 1, Math.floor((((GRID_OFFSETS[i] % sampled.length) + sampled.length) % sampled.length) / sampled.length * sampled.samples.length));
  const sample = sampled.samples[index];
  GRID[SEATS[i]] = {
    x: sample.x + sample.rx * GRID_LANES[i],
    z: sample.z + sample.rz * GRID_LANES[i],
    yaw: Math.atan2(sample.tx, sample.tz),
  };
}

/** Distance from a position to the nearest centreline sample, in metres. */
function distanceToCenter(x, z) {
  let best = Infinity;
  for (const sample of sampled.samples) {
    const dx = x - sample.x;
    const dz = z - sample.z;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function distanceToCheckpoint(x, z, index) {
  const point = CHECKPOINTS[index];
  return Math.hypot(x - point.x, z - point.z);
}

function cleanRoomCode(value) {
  const code = String(value || '').toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(code) ? code : '';
}

function token() {
  return randomBytes(18).toString('base64url');
}

function sendText(ws, text) {
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) { ws.terminate(); return; }
  if (ws.readyState === WebSocket.OPEN) ws.send(text);
}

function send(ws, payload) {
  sendText(ws, JSON.stringify(payload));
}

function emptySeat() {
  return { token: '', socket: null, disconnectedAt: 0, playing: false, lap: 0, cp: TRACK.checkpoints - 1, finished: false, place: 0, timeMs: 0, lapAt: 0, poseSeq: 0, pose: null, poseAt: 0 };
}

const finite = value => typeof value === 'number' && Number.isFinite(value);

/**
 * One room: two seats, phases, the race clock and the lap referee. Clients drive and publish their
 * own cars; the room relays each pose and only validates progress and decides the finishing order.
 */
class Room {
  constructor(code) {
    this.code = code;
    this.lastActivity = Date.now();
    this.seq = 0;
    this.round = 0;
    this.event = { seq: 0, kind: '', seat: '' };
    this.winner = '';
    this.phase = 'waiting';
    this.phaseEndsAt = 0;
    this.raceStartedAt = 0;
    this.finishCount = 0;
    this.firstFinishAt = 0;
    this.impactId = 0;
    this.lastImpactAt = 0;
    this.seats = Object.fromEntries(SEATS.map(side => [side, emptySeat()]));
    this.observers = new Set();
  }

  connected(side) {
    return this.seats[side].socket?.readyState === WebSocket.OPEN;
  }

  connectedSeats() {
    return SEATS.filter(side => this.connected(side));
  }

  playingSeats() {
    return SEATS.filter(side => this.seats[side].playing && !this.seats[side].finished && this.connected(side));
  }

  attach(ws, side) {
    Object.assign(this.seats[side], { socket: ws, disconnectedAt: 0, poseSeq: 0 });
  }

  claim(ws, resumeToken) {
    this.lastActivity = Date.now();
    let role = 'spectator';
    for (const side of SEATS) {
      const seat = this.seats[side];
      if (resumeToken && seat.token === resumeToken && (!seat.disconnectedAt || Date.now() - seat.disconnectedAt <= RECONNECT_GRACE_MS)) {
        if (seat.socket && seat.socket !== ws && seat.socket.readyState === WebSocket.OPEN) {
          seat.socket.close(4001, 'seat resumed elsewhere');
        }
        role = side;
        this.attach(ws, side);
        // A car that reconnects mid-race keeps racing; a finished seat stays finished.
        if (this.phase === 'live' && !seat.finished) Object.assign(seat, { playing: true, poseAt: Date.now() });
        break;
      }
    }
    if (role === 'spectator') {
      for (const side of SEATS) {
        if (!this.seats[side].token) {
          role = side;
          Object.assign(this.seats[side], { token: token(), playing: false, lap: 0, cp: TRACK.checkpoints - 1, finished: false, place: 0, timeMs: 0, pose: null });
          this.attach(ws, side);
          break;
        }
      }
    }
    if (role === 'spectator') {
      if (this.observers.size >= MAX_SPECTATORS) { ws.close(1013, 'room full'); return; }
      this.observers.add(ws);
    }
    ws.room = this;
    ws.role = role;
    const resume = role === 'spectator' ? '' : this.seats[role].token;
    const progress = role === 'spectator' ? { lap: 0, cp: TRACK.checkpoints - 1 } : { lap: this.seats[role].lap, cp: this.seats[role].cp };
    send(ws, {
      type: 'welcome', marker: MARKER, room: this.code, role, resume_token: resume,
      rules: { track: TRACK, car: CAR, collision: COLLISION, countdown_ms: COUNTDOWN_MS, race_timeout_ms: RACE_TIMEOUT_MS },
      grid: GRID, progress,
    });
    this.tryStart(Date.now());
    this.broadcast();
    // A late joiner sees the other car at once instead of waiting for its next pose.
    for (const side of SEATS) {
      const pose = this.seats[side].pose;
      if (pose && side !== role && this.seats[side].playing && !this.seats[side].finished) send(ws, this.poseMessage(side, pose));
    }
  }

  release(ws) {
    this.lastActivity = Date.now();
    if (ws.role in this.seats) {
      const seat = this.seats[ws.role];
      if (seat.socket === ws) {
        Object.assign(seat, { socket: null, disconnectedAt: Date.now() });
        // The seat keeps its laps for the reconnect grace. Only an empty room voids the race.
        if (this.phase !== 'waiting' && this.connectedSeats().length === 0) this.setPhase('waiting', 0);
      }
    } else {
      this.observers.delete(ws);
    }
    this.broadcast();
  }

  /** Relays an owner's pose and referees its lap progress. Invalid or stale poses are dropped. */
  poseMessage(side, pose) {
    return {
      type: 'pose', marker: MARKER, room: this.code, seat: side, round: this.round, seq: pose.seq,
      x: pose.x, z: pose.z, vx: pose.vx, vz: pose.vz, yaw: pose.yaw,
      // The relayed lap and checkpoint are the validated ones, never the sender's claim.
      lap: this.seats[side].lap, cp: this.seats[side].cp, lat: pose.lat, boosting: pose.boosting, vehicle: pose.vehicle,
    };
  }

  pose(side, message) {
    const seat = this.seats[side];
    if (this.phase !== 'live' || !seat.playing || seat.finished || message.round !== this.round) return;
    if (!Number.isSafeInteger(message.seq) || message.seq <= seat.poseSeq) return;
    const { x, z, vx, vz, yaw, lap, cp, lat, boosting, vehicle } = message;
    if (![x, z, vx, vz, yaw].every(finite) || Math.abs(x) > POSE_POSITION_LIMIT || Math.abs(z) > POSE_POSITION_LIMIT) return;
    if (boosting !== undefined && typeof boosting !== 'boolean') return;
    if (vehicle !== undefined && !VEHICLE_IDS.has(vehicle)) return;
    if (Math.hypot(vx, vz) > CAR.maxSpeed * 1.6 || Math.abs(yaw) > 20) return;
    if (!Number.isSafeInteger(lap) || lap < 0 || lap > TRACK.laps + 1) return;
    if (!Number.isSafeInteger(cp) || cp < 0 || cp >= TRACK.checkpoints) return;
    if (!Number.isSafeInteger(lat) || lat < 0 || lat > MAX_LATENCY_MS) return;
    // A car that reports a position far off the circuit is not racing; drop the report.
    if (distanceToCenter(x, z) > TRACK.width / 2 + TRACK_MARGIN) return;
    seat.poseSeq = message.seq;
    seat.pose = { seq: message.seq, x, z, vx, vz, yaw, lat, boosting, vehicle };
    seat.poseAt = Date.now();
    this.lastActivity = seat.poseAt;
    const text = JSON.stringify(this.poseMessage(side, seat.pose));
    for (const other of SEATS) {
      if (other !== side && this.connected(other)) sendText(this.seats[other].socket, text);
    }
    for (const socket of this.observers) sendText(socket, text);
    this.progress(side, seat, lap, cp, x, z);
  }

  contact(side, round) {
    const now = Date.now();
    const other = side === 'p1' ? 'p2' : 'p1';
    const a = this.seats[side], b = this.seats[other];
    if (this.phase !== 'live' || round !== this.round || !a.playing || !b.playing || a.finished || b.finished) return;
    if (!a.pose || !b.pose || now - a.poseAt > COLLISION.pose_grace_ms || now - b.poseAt > COLLISION.pose_grace_ms || now - this.lastImpactAt < COLLISION.cooldown_ms) return;
    const predict = seat => { const age = Math.max(0, Math.min(COLLISION.pose_grace_ms, now - seat.poseAt)) / 1000; return { x: seat.pose.x + seat.pose.vx * age, z: seat.pose.z + seat.pose.vz * age, vx: seat.pose.vx, vz: seat.pose.vz }; };
    const pa = predict(a), pb = predict(b), dx = pb.x - pa.x, dz = pb.z - pa.z, distance = Math.hypot(dx, dz);
    const diameter = CAR.carRadius * 2;
    if (distance > diameter + CAR.maxSpeed * COLLISION.pose_grace_ms / 1000) return;
    let nx = distance > diameter ? dx / distance : pa.vx - pb.vx;
    let nz = distance > diameter ? dz / distance : pa.vz - pb.vz;
    const length = Math.hypot(nx, nz);
    if (length < 0.001) { nx = 1; nz = 0; } else { nx /= length; nz /= length; }
    const closing = (pa.vx - pb.vx) * nx + (pa.vz - pb.vz) * nz;
    const penetration = Math.max(0, diameter - distance);
    if (closing < 0.5 && penetration < 0.15) return;
    const impulse = Math.min(COLLISION.max_impulse, (1 + COLLISION.restitution) * Math.max(0, closing) / 2);
    const separation = Math.min(2, penetration + 0.08) / 2;
    if (impulse < 0.35 && penetration < 0.15) return;
    const cars = { [side]: { dx: -nx * separation, dz: -nz * separation, dvx: -nx * impulse, dvz: -nz * impulse }, [other]: { dx: nx * separation, dz: nz * separation, dvx: nx * impulse, dvz: nz * impulse } };
    this.lastImpactAt = now; this.impactId += 1;
    const text = JSON.stringify({ type: 'impact', marker: MARKER, room: this.code, round: this.round, id: this.impactId, cars });
    for (const seat of SEATS) if (this.connected(seat)) sendText(this.seats[seat].socket, text);
    for (const socket of this.observers) sendText(socket, text);
  }

  /** Validates one checkpoint step and the lap line, then finishes or announces the lap. */
  progress(side, seat, lap, cp, x, z) {
    const next = (seat.cp + 1) % TRACK.checkpoints;
    const advanced = cp === next && lap >= seat.lap;
    if (!advanced) return;
    if (distanceToCheckpoint(x, z, cp) > CHECKPOINT_REACH) return;
    const now = Date.now();
    seat.cp = cp;
    if (cp !== 0) return;
    // Crossing the start/finish line. The first crossing starts lap 1 and is not timed.
    if (seat.lap > 0 && now - seat.lapAt < MIN_LAP_MS) return;
    seat.lap += 1;
    seat.lapAt = now;
    if (seat.lap > TRACK.laps) {
      seat.finished = true;
      seat.timeMs = now - this.raceStartedAt;
      this.finishCount += 1;
      seat.place = this.finishCount;
      if (!this.firstFinishAt) this.firstFinishAt = now;
      if (seat.place === 1) this.winner = side;
      this.emit('finish', side);
      this.checkRaceEnd(now);
    } else {
      this.emit('lap', side);
    }
  }

  setPhase(phase, durationMs, now = Date.now()) {
    this.phase = phase;
    this.phaseEndsAt = durationMs > 0 ? now + durationMs : 0;
  }

  tryStart(now) {
    if (this.phase !== 'waiting' || this.connectedSeats().length < MIN_PLAYERS) return;
    this.startRace(now);
  }

  startRace(now) {
    this.round += 1;
    this.winner = '';
    this.finishCount = 0;
    this.firstFinishAt = 0;
    this.raceStartedAt = 0;
    for (const side of SEATS) {
      Object.assign(this.seats[side], { playing: false, lap: 0, cp: TRACK.checkpoints - 1, finished: false, place: 0, timeMs: 0, lapAt: 0, pose: null, poseAt: 0 });
    }
    this.setPhase('countdown', COUNTDOWN_MS, now);
  }

  checkRaceEnd(now) {
    if (this.phase !== 'live') return;
    const playing = SEATS.filter(side => this.seats[side].playing);
    const allFinished = playing.every(side => this.seats[side].finished);
    const timedOut = this.firstFinishAt > 0 && now - this.firstFinishAt > RACE_TIMEOUT_MS;
    if (!allFinished && !timedOut) return;
    // Cars that never finished are placed behind the finishers, by lap progress.
    const rest = playing.filter(side => !this.seats[side].finished).sort((a, b) => this.seats[b].lap - this.seats[a].lap || this.seats[b].cp - this.seats[a].cp);
    for (const side of rest) {
      this.finishCount += 1;
      this.seats[side].place = this.finishCount;
      this.seats[side].finished = true;
      this.seats[side].timeMs = 0;
    }
    if (!this.winner) {
      const first = SEATS.find(side => this.seats[side].place === 1);
      if (first) this.winner = first;
    }
    this.setPhase('finished', FINISHED_MS, now);
    this.emit('race', this.winner);
  }

  tick(now) {
    for (const side of SEATS) {
      const seat = this.seats[side];
      if (seat.token && seat.disconnectedAt && now - seat.disconnectedAt > RECONNECT_GRACE_MS) {
        Object.assign(seat, { token: '', disconnectedAt: 0, playing: false, lap: 0, cp: TRACK.checkpoints - 1, finished: false, place: 0, timeMs: 0, pose: null });
      }
    }
    if (this.phase !== 'waiting' && this.connectedSeats().length === 0) {
      this.setPhase('waiting', 0, now);
      this.broadcast();
      return;
    }
    if (this.phase === 'live') {
      // A silent seat keeps its place but stops being a finisher; the race can still time out.
      this.checkRaceEnd(now);
      return;
    }
    if (!this.phaseEndsAt || now < this.phaseEndsAt) return;
    if (this.phase === 'countdown') {
      this.raceStartedAt = now;
      for (const side of this.connectedSeats()) Object.assign(this.seats[side], { playing: true, poseAt: now, lap: 0, cp: TRACK.checkpoints - 1, finished: false, place: 0, timeMs: 0, lapAt: 0 });
      this.setPhase('live', 0, now);
      this.emit('start', '');
    } else {
      this.setPhase('waiting', 0, now);
      this.broadcast();
      this.tryStart(now);
    }
  }

  emit(kind, seat) {
    this.event = { seq: this.event.seq + 1, kind, seat };
    this.broadcast();
  }

  snapshot() {
    this.seq += 1;
    const seats = {};
    for (const side of SEATS) {
      const seat = this.seats[side];
      seats[side] = {
        connected: this.connected(side),
        playing: seat.playing,
        lap: seat.lap,
        cp: seat.cp,
        finished: seat.finished,
        place: seat.place,
        time_ms: seat.timeMs,
      };
    }
    return {
      type: 'room', marker: MARKER, room: this.code, seq: this.seq, round: this.round,
      phase: this.phase,
      phase_ends_in_ms: this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - Date.now()) : 0,
      race_elapsed_ms: this.phase === 'live' && this.raceStartedAt ? Math.max(0, Date.now() - this.raceStartedAt) : 0,
      seats,
      winner: this.winner,
      event: { ...this.event },
    };
  }

  /** Room state goes out only when it changes; poses carry all movement. */
  broadcast() {
    const text = JSON.stringify(this.snapshot());
    for (const side of SEATS) {
      if (this.connected(side)) sendText(this.seats[side].socket, text);
    }
    for (const socket of this.observers) {
      if (socket.readyState === WebSocket.OPEN) sendText(socket, text);
      else this.observers.delete(socket);
    }
  }
}

function roomFor(code) {
  if (!rooms.has(code)) rooms.set(code, new Room(code));
  return rooms.get(code);
}

const httpServer = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ ok: true, marker: MARKER, rooms: rooms.size, uptime: process.uptime() }));
      return;
    }
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const relative = normalize(pathname).replace(/^([/\\])+/, '');
    const filePath = resolve(STATIC_ROOT, relative);
    if (!filePath.startsWith(STATIC_ROOT + '/') && filePath !== STATIC_ROOT) throw new Error('invalid path');
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const physicalRoot = await realpath(STATIC_ROOT);
    const physicalFile = await realpath(filePath);
    if (!physicalFile.startsWith(physicalRoot + '/') || relative.split('/').some(part => part.startsWith('.'))) throw new Error('invalid path');
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    response.writeHead(200, {
      'content-type': MIME.get(extname(filePath).toLowerCase()) || 'application/octet-stream',
      'cache-control': filePath.endsWith('index.html') || filePath.endsWith('bootstrap.json') ? 'no-store' : 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
      'content-length': info.size,
    });
    if (request.method === 'HEAD') response.end();
    else await pipeline(createReadStream(physicalFile), response);
  } catch {
    if (response.headersSent) { response.destroy(); return; }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});

const websocketServer = new WebSocketServer({ noServer: true, maxPayload: 4096 });
/** Refuses an upgrade with a readable status instead of a silent hang-up. */
function deny(socket, status = 403) {
  socket.write(`HTTP/1.1 ${status} Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
httpServer.on('upgrade', (request, socket, head) => {
  let url;
  try { url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`); }
  catch { socket.destroy(); return; }
  const origin = request.headers.origin;
  let sameOrigin = false;
  try { sameOrigin = Boolean(origin) && ['http:', 'https:'].includes(new URL(origin).protocol) && new URL(origin).host === request.headers.host; } catch {}
  if (websocketServer.clients.size >= MAX_CLIENTS || (origin && !sameOrigin && !allowedOrigins.has(origin))) { deny(socket); return; }
  if (url.pathname !== '/ws') {
    deny(socket, 404);
    return;
  }
  const roomCode = cleanRoomCode(url.searchParams.get('room'));
  if (!roomCode || (!rooms.has(roomCode) && rooms.size >= MAX_ROOMS)) {
    deny(socket);
    return;
  }
  websocketServer.handleUpgrade(request, socket, head, ws => {
    websocketServer.emit('connection', ws, request, roomCode, url.searchParams.get('resume') || '');
  });
});

websocketServer.on('connection', (ws, _request, roomCode, resumeToken) => {
  const room = roomFor(roomCode);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  let messageWindow = Date.now();
  let messageCount = 0;
  room.claim(ws, resumeToken);
  ws.on('message', data => {
    try {
      if (Date.now() - messageWindow >= 1000) { messageWindow = Date.now(); messageCount = 0; }
      if (++messageCount > MAX_MESSAGES_PER_SECOND) { ws.close(1008, 'message rate exceeded'); return; }
      const message = JSON.parse(data.toString());
      if (message?.type === 'pose' && room.seats[ws.role]?.socket === ws) room.pose(ws.role, message);
      // Clients measure their latency with this echo; it also keeps their idle timer fed.
      else if (message?.type === 'contact' && room.seats[ws.role]?.socket === ws && Number.isSafeInteger(message.round)) room.contact(ws.role, message.round);
      else if (message?.type === 'ping' && Number.isSafeInteger(message.t) && message.t >= 0) send(ws, { type: 'pong', marker: MARKER, room: room.code, t: message.t });
    } catch {
      send(ws, { type: 'error', marker: MARKER, room: room.code, code: 'invalid_message' });
    }
  });
  ws.on('close', () => room.release(ws));
  ws.on('error', () => room.release(ws));
});

setInterval(() => {
  for (const ws of websocketServer.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15_000).unref();

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    room.tick(now);
    const hasSockets = room.connectedSeats().length > 0 || room.observers.size > 0;
    if (!hasSockets && now - room.lastActivity > ROOM_IDLE_MS) rooms.delete(code);
  }
}, 1000 / HOUSEKEEPING_HZ).unref();

httpServer.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ marker: MARKER, status: 'listening', host: HOST, port: httpServer.address().port, track: TRACK.id, staticRoot: STATIC_ROOT }));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const room of rooms.values()) {
      for (const side of SEATS) room.seats[side].socket?.close(1012, 'server restart');
      for (const observer of room.observers) observer.close(1012, 'server restart');
    }
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 3000).unref();
  });
}
