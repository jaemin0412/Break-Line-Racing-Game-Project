import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { checkpointPoints, sampleTrack } from './track.mjs';

const TRACK = JSON.parse(readFileSync(new URL('../shared/track.json', import.meta.url), 'utf8'));
const CHECKPOINTS = checkpointPoints(sampleTrack(TRACK), TRACK.checkpoints);
// Fast phases so a whole race fits in a test; production values come from shared/rules.json.
const FAST = { COUNTDOWN_MS: '150', MIN_LAP_MS: '250', FINISHED_MS: '300', RACE_TIMEOUT_MS: '600' };

async function startServer(env = {}) {
  const child = spawn(process.execPath, ['authoritative_server.mjs'], {
    cwd: import.meta.dirname, env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: '', ...FAST, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server startup timeout: ' + errors)), 10000);
    child.once('exit', code => { clearTimeout(timer); reject(new Error('server exit ' + code + ': ' + errors)); });
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('\n')) {
        try { const value = JSON.parse(output.split('\n')[0]); clearTimeout(timer); resolve(value); } catch (error) { reject(error); }
      }
    });
  }).catch(error => { child.kill(); throw error; });
  return { child, port: ready.port, url: `ws://127.0.0.1:${ready.port}/ws` };
}

async function client(url, room, resume, options) {
  const ws = new WebSocket(`${url}?room=${room}${resume ? '&resume=' + encodeURIComponent(resume) : ''}`, options);
  const messages = [];
  const waiters = new Set();
  ws.on('error', () => {});
  ws.on('message', bytes => {
    const value = JSON.parse(bytes.toString());
    messages.push(value);
    if (messages.length > 400) messages.shift();
    for (const waiter of waiters) if (waiter.predicate(value)) { waiters.delete(waiter); clearTimeout(waiter.timer); waiter.resolve(value); }
  });
  function wait(predicate, timeout = 6000) {
    const existing = messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: setTimeout(() => { waiters.delete(waiter); reject(new Error('packet timeout')); }, timeout) };
      waiters.add(waiter);
    });
  }
  /** Waits for a message that arrives after this call, for repeated events like laps. */
  function waitNext(predicate, timeout = 6000) {
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: setTimeout(() => { waiters.delete(waiter); reject(new Error('packet timeout')); }, timeout) };
      waiters.add(waiter);
    });
  }
  const welcome = await wait(value => value.type === 'welcome');
  let seq = 0;
  const send = payload => ws.send(JSON.stringify(payload));
  const pose = fields => send({ type: 'pose', vx: 0, vz: 0, yaw: 0, lat: 10, ...fields, seq: ++seq });
  const roomState = () => [...messages].reverse().find(value => value.type === 'room');
  return { ws, welcome, wait, waitNext, messages, send, pose, roomState, get seq() { return seq; } };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const live = value => value.type === 'room' && value.phase === 'live';
const finished = value => value.type === 'room' && value.phase === 'finished';
const poseFrom = seat => value => value.type === 'pose' && value.seat === seat;
const lapEvent = value => value.type === 'room' && value.event.kind === 'lap';

/** Sends one pose on a checkpoint centre, as a client that reached it would. */
async function cross(client, round, cp, lap) {
  const point = CHECKPOINTS[cp];
  client.pose({ round, x: point.x, z: point.z, cp, lap });
  await sleep(20);
}

/** Drives the checkpoints in order, then crosses the line. */
async function driveLap(client, round, lap) {
  for (let cp = 0; cp < TRACK.checkpoints; cp += 1) await cross(client, round, cp, lap);
}

test('two players take the seats and the race starts', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM');
    const p2 = await client(url, 'ROOM');
    assert.deepEqual([p1.welcome.role, p2.welcome.role], ['p1', 'p2']);
    assert.equal(p1.welcome.rules.track.id, TRACK.id);
    assert.equal(p1.welcome.rules.track.laps, 3);
    assert.equal(p1.welcome.progress.cp, TRACK.checkpoints - 1, 'the line is the next checkpoint');
    assert.notEqual(p1.welcome.resume_token, p2.welcome.resume_token);
    assert.notDeepEqual(p1.welcome.grid.p1, p1.welcome.grid.p2);
    const line = CHECKPOINTS[0];
    for (const seat of ['p1', 'p2']) {
      const grid = p1.welcome.grid[seat];
      const distance = Math.hypot(grid.x - line.x, grid.z - line.z);
      assert.ok(distance > 14 && distance < 27, `${seat} should start close to, but outside, the finish checkpoint trigger`);
    }
    const countdown = await p2.wait(value => value.type === 'room' && value.phase === 'countdown');
    assert.equal(countdown.round, 1);
    const started = await p1.wait(live);
    assert.deepEqual(Object.values(started.seats).map(seat => seat.playing), [true, true]);
    assert.equal(started.winner, '');
    assert.equal(started.event.kind, 'start');
    p1.ws.close();
    p2.ws.close();
  } finally {
    child.kill();
  }
});

test('poses are relayed with the referee progress and invalid reports are dropped', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM');
    const p2 = await client(url, 'ROOM');
    const started = await p2.wait(live);
    const round = started.round;
    const grid = p1.welcome.grid.p1;
    p1.pose({ round, x: grid.x, z: grid.z, cp: TRACK.checkpoints - 1, lap: 0, boosting: true, vehicle: 'bike' });
    const relayed = await p2.wait(poseFrom('p1'));
    assert.equal(relayed.round, round);
    assert.equal(relayed.lap, 0);
    assert.equal(relayed.cp, TRACK.checkpoints - 1);
    assert.equal(relayed.x, grid.x);
    assert.equal(relayed.boosting, true);
    assert.equal(relayed.vehicle, 'bike');
    assert.equal(p1.messages.some(poseFrom('p1')), false, 'the owner never receives its own pose');
    // A stale sequence, a wild speed, a wild heading, a bad lap and an off-track position are ignored.
    for (const fields of [
      { seq: 1, x: grid.x, z: grid.z, cp: 11, lap: 0 },
      { seq: 2, x: grid.x, z: grid.z, cp: 11, lap: 0, vx: 900 },
      { seq: 2, x: grid.x, z: grid.z, cp: 11, lap: 0, yaw: 40 },
      { seq: 2, x: grid.x, z: grid.z, cp: 11, lap: 99 },
      { seq: 2, x: 400, z: 400, cp: 11, lap: 0 },
      { seq: 2, x: grid.x, z: grid.z, cp: 11, lap: 0, boosting: 'yes' },
      { seq: 2, x: grid.x, z: grid.z, cp: 11, lap: 0, vehicle: 'truck' },
    ]) {
      p1.send({ type: 'pose', vx: 0, vz: 0, yaw: 0, lat: 10, round, ...fields });
    }
    await sleep(200);
    assert.equal(p2.messages.filter(poseFrom('p1')).length, 1, 'invalid poses must not be relayed');
    // A checkpoint that is not the next one in order never counts.
    const jump = CHECKPOINTS[5];
    p1.pose({ round, x: jump.x, z: jump.z, cp: 5, lap: 0 });
    await sleep(150);
    assert.equal(p1.roomState().seats.p1.cp, TRACK.checkpoints - 1);
    assert.equal(p1.messages.some(lapEvent), false);
    p1.ws.close();
    p2.ws.close();
  } finally {
    child.kill();
  }
});

test('a full three lap race is refereed, finished and placed', { timeout: 25000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM');
    const p2 = await client(url, 'ROOM');
    const round = (await p1.wait(live)).round;
    // First crossing starts lap 1 and is not timed; each later lap needs the minimum lap time.
    for (let lap = 1; lap <= 3; lap += 1) {
      await driveLap(p1, round, lap);
      if (lap < 3) await sleep(300);
    }
    await sleep(300);
    // Crossing the line a fourth time ends lap 3: the car has finished.
    await cross(p1, round, 0, 4);
    const done = await p1.wait(finished, 4000);
    assert.equal(done.event.kind, 'race');
    assert.equal(done.event.seat, 'p1');
    assert.equal(done.winner, 'p1');
    assert.equal(done.seats.p1.place, 1);
    assert.equal(done.seats.p1.finished, true);
    assert.ok(done.seats.p1.time_ms > 0, 'the winner has a race time');
    assert.equal(done.seats.p2.place, 2, 'the car that never finished is placed behind');
    assert.equal(done.seats.p2.time_ms, 0);
    p1.ws.close();
    p2.ws.close();
  } finally {
    child.kill();
  }
});

test('a reconnect keeps the seat and its validated progress', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM');
    const p2 = await client(url, 'ROOM');
    const round = (await p1.wait(live)).round;
    await driveLap(p1, round, 1);
    await sleep(150);
    assert.equal(p1.roomState().seats.p1.lap, 1);
    p1.ws.close();
    await once(p1.ws, 'close');
    await sleep(100);
    const again = await client(url, 'ROOM', p1.welcome.resume_token);
    assert.equal(again.welcome.role, 'p1');
    assert.equal(again.welcome.progress.lap, 1);
    assert.equal(again.welcome.progress.cp, TRACK.checkpoints - 1);
    // The returning car can still race: the room is live and its seat is playing.
    const state = await again.wait(value => value.type === 'room' && value.phase === 'live');
    assert.equal(state.seats.p1.playing, true);
    assert.equal(state.seats.p1.connected, true);
    again.ws.close();
    p2.ws.close();
  } finally {
    child.kill();
  }
});

test('a third player watches, another room is isolated and pings are echoed', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM');
    const p2 = await client(url, 'ROOM');
    const watcher = await client(url, 'ROOM');
    const other = await client(url, 'ELSE');
    assert.equal(watcher.welcome.role, 'spectator');
    assert.equal(watcher.welcome.resume_token, '');
    assert.equal(other.welcome.role, 'p1');
    assert.equal((await other.wait(value => value.type === 'room')).phase, 'waiting');
    const round = (await p2.wait(live)).round;
    const grid = p1.welcome.grid.p1;
    p1.pose({ round, x: grid.x, z: grid.z, cp: TRACK.checkpoints - 1, lap: 0 });
    await watcher.wait(poseFrom('p1'));
    assert.equal(other.messages.some(value => value.type === 'pose'), false, 'rooms never share poses');
    watcher.send({ type: 'ping', t: 1234 });
    assert.deepEqual(await watcher.wait(value => value.type === 'pong'), { type: 'pong', marker: 'brakeline-v2', room: 'ROOM', t: 1234 });
    watcher.ws.send('{not json');
    const error = await watcher.wait(value => value.type === 'error');
    assert.equal(error.code, 'invalid_message');
    p1.ws.close();
    p2.ws.close();
    watcher.ws.close();
    other.ws.close();
  } finally {
    child.kill();
  }
});

test('a foreign origin is refused but the allowed one connects', { timeout: 15000 }, async () => {
  const { child, url } = await startServer({ ALLOWED_ORIGINS: 'http://good.example' });
  try {
    const refused = new WebSocket(`${url}?room=ROOM`, { origin: 'http://evil.example' });
    refused.on('error', () => {});
    const outcome = await new Promise(resolve => {
      refused.once('open', () => resolve('open'));
      refused.once('close', () => resolve('closed'));
      refused.once('error', () => resolve('closed'));
    });
    assert.equal(outcome, 'closed');
    const allowed = await client(url, 'ROOM', '', { origin: 'http://good.example' });
    assert.equal(allowed.welcome.role, 'p1');
    allowed.ws.close();
  } finally {
    child.kill();
  }
});


test('nearby approaching cars receive one shared collision impact', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  try {
    const p1 = await client(url, 'ROOM'), p2 = await client(url, 'ROOM');
    const round = (await p1.wait(live)).round;
    const grid = p1.welcome.grid.p1;
    p1.pose({ round, x: grid.x, z: grid.z, vx: 10, vz: 0, cp: TRACK.checkpoints - 1, lap: 0 });
    p2.pose({ round, x: grid.x, z: grid.z, vx: -10, vz: 0, cp: TRACK.checkpoints - 1, lap: 0 });
    await sleep(60);
    const w1 = p1.waitNext(value => value.type === 'impact'), w2 = p2.waitNext(value => value.type === 'impact');
    p1.send({ type: 'contact', round });
    const [hit1, hit2] = await Promise.all([w1, w2]);
    assert.equal(hit1.id, hit2.id);
    assert.ok(hit1.cars.p1.dvx * hit1.cars.p2.dvx < 0, 'the two cars receive opposing impulses');
    p1.send({ type: 'contact', round });
    await sleep(80);
    assert.equal(p1.messages.filter(value => value.type === 'impact').length, 1, 'cooldown prevents an immediate repeat');
    await sleep(260);
    p1.pose({ round, x: p1.welcome.grid.p1.x, z: p1.welcome.grid.p1.z, cp: TRACK.checkpoints - 1, lap: 0 });
    p2.pose({ round, x: p2.welcome.grid.p2.x, z: p2.welcome.grid.p2.z, cp: TRACK.checkpoints - 1, lap: 0 });
    await sleep(60);
    p1.send({ type: 'contact', round });
    await sleep(100);
    assert.equal(p1.messages.filter(value => value.type === 'impact').length, 1, 'distant cars are refused');
    p1.ws.close(); p2.ws.close();
  } finally { child.kill(); }
});
