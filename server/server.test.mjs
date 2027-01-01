import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { checkpointPoints, pointAt, sampleTrack } from './track.mjs';

const MARKER = 'brakeline-v4';
const TRACK = JSON.parse(readFileSync(new URL('../shared/track.json', import.meta.url), 'utf8'));
const CHECKPOINTS = checkpointPoints(sampleTrack(TRACK), TRACK.checkpoints);
const FAST = { COUNTDOWN_MS: '120', MIN_LAP_MS: '250', FINISHED_MS: '150', RACE_TIMEOUT_MS: '5000' };

async function startServer(env = {}) {
  const child = spawn(process.execPath, ['authoritative_server.mjs'], {
    cwd: import.meta.dirname,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ALLOWED_ORIGINS: '', DB_USER: '', ...FAST, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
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
  return { child, url: `ws://127.0.0.1:${ready.port}/ws` };
}

async function opened(url, query = {}, options = {}) {
  const params = new URLSearchParams(query);
  const ws = new WebSocket(`${url}?${params}`, options);
  const messages = [];
  const waiters = new Set();
  ws.on('error', () => {});
  ws.on('message', bytes => {
    const value = JSON.parse(bytes.toString());
    messages.push(value);
    if (messages.length > 1000) messages.shift();
    for (const waiter of waiters) if (waiter.predicate(value)) {
      waiters.delete(waiter); clearTimeout(waiter.timer); waiter.resolve(value);
    }
  });
  function wait(predicate, timeout = 5000) {
    const existing = messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: setTimeout(() => { waiters.delete(waiter); reject(new Error('packet timeout')); }, timeout) };
      waiters.add(waiter);
    });
  }
  function waitNext(predicate, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: setTimeout(() => { waiters.delete(waiter); reject(new Error('packet timeout')); }, timeout) };
      waiters.add(waiter);
    });
  }
  await once(ws, 'open');
  return { ws, messages, wait, waitNext };
}

async function client(url, room, { action = '', resume = '', options = {} } = {}) {
  const query = { room };
  if (action) query.action = action;
  if (resume) query.resume = resume;
  const openedClient = await opened(url, query, options);
  const welcome = await openedClient.wait(value => value.type === 'welcome');
  let seq = 0;
  const send = payload => openedClient.ws.send(JSON.stringify({ marker: MARKER, room, ...payload }));
  const pose = fields => send({ type: 'pose', round: openedClient.welcome?.round ?? 1, seq: ++seq, x: 0, z: 0, vx: 0, vz: 0, yaw: 0, lap: 0, cp: TRACK.checkpoints - 1, lat: 10, steer: 0, throttle: 0.5, brake: 0, drifting: false, boosting: false, vehicle: 'kart', ...fields });
  const ready = (value = true, vehicle = 'kart', paint, driver) => send({ type: 'room:ready', ready: value, vehicle, paint, driver });
  const latestRoom = () => [...openedClient.messages].reverse().find(value => value.type === 'room');
  return { ...openedClient, welcome, send, pose, ready, latestRoom, get seq() { return seq; } };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const roomMessage = phase => value => value.type === 'room' && (!phase || value.phase === phase);
const snapshotWith = (seat, predicate = () => true) => value => value.type === 'snapshot' && value.cars?.[seat] && predicate(value.cars[seat]);

async function readyAndStart(players) {
  for (const player of players) player.ready(true, player.welcome.role === 'p3' ? 'atv' : player.welcome.role === 'p2' ? 'bike' : 'kart');
  await players[0].wait(value => value.type === 'room' && players.every(player => value.seats[player.welcome.role]?.ready));
  players[0].send({ type: 'room:start' });
  return players[0].wait(roomMessage('countdown'));
}

async function cross(player, round, cp, lap) {
  const point = CHECKPOINTS[cp];
  player.pose({ round, x: point.x, z: point.z, cp, lap, throttle: 0.8, steer: 0.1 });
  await sleep(22);
}
async function driveLap(player, round, lap) {
  if (lap > 1) await sleep(270);
  for (let cp = 0; cp < TRACK.checkpoints; cp += 1) await cross(player, round, cp, lap);
}
async function finishThreeLaps(player, round) {
  for (let lap = 1; lap <= TRACK.laps; lap += 1) await driveLap(player, round, lap);
  await sleep(270);
  await cross(player, round, 0, TRACK.laps + 1);
}
function cleanup(child, players = []) {
  for (const player of players) player?.ws.close();
  child.kill();
}

test('explicit room create/join succeeds and reports structured collision/missing-room errors', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  try {
    const host = await client(url, 'ROOM', { action: 'room:create' });
    const joiner = await client(url, 'ROOM', { action: 'room:join' });
    assert.equal(host.welcome.role, 'p1');
    assert.equal(joiner.welcome.role, 'p2');
    const collision = await opened(url, { room: 'ROOM', action: 'room:create' });
    assert.equal((await collision.wait(value => value.type === 'error')).code, 'room_exists');
    const absent = await opened(url, { room: 'MISS', action: 'room:join' });
    const missingError = await absent.wait(value => value.type === 'error');
    assert.equal(missingError.code, 'room_not_found');
    assert.equal(missingError.marker, MARKER);
    cleanup(child, [host, joiner, collision, absent]);
  } finally { child.kill(); }
});

test('host explicitly starts only when all connected players are ready; four seats and late spectator lock', { timeout: 16000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 4; i += 1) players.push(await client(url, 'READY', { action: i ? 'room:join' : 'room:create' }));
    assert.deepEqual(players.map(value => value.welcome.role), ['p1', 'p2', 'p3', 'p4']);
    assert.equal(players[0].welcome.host, 'p1');
    assert.equal(players[0].welcome.max_players, 4);
    assert.deepEqual(Object.keys(players[0].welcome.grid), ['p1', 'p2', 'p3', 'p4']);
    const fifth = await client(url, 'READY');
    players.push(fifth);
    assert.equal(fifth.welcome.role, 'spectator');
    assert.equal(fifth.welcome.resume_token, '');
    players[1].send({ type: 'room:start' });
    assert.equal((await players[1].wait(value => value.type === 'error')).code, 'not_host');
    players[0].ready(); players[1].ready(); players[2].ready();
    players[0].send({ type: 'room:start' });
    assert.equal((await players[0].wait(value => value.type === 'error' && value.code === 'not_ready')).code, 'not_ready');
    players[3].ready(true, 'atv');
    await players[0].wait(value => value.type === 'room' && value.seats.p4.ready);
    const countdown = await readyAndStart(players.slice(0, 4));
    assert.equal(countdown.phase, 'countdown');
    assert.equal(countdown.round, 1);
    const late = await client(url, 'READY');
    players.push(late);
    assert.equal(late.welcome.role, 'spectator');
    assert.equal(late.welcome.phase, 'countdown');
    const live = await players[0].wait(roomMessage('live'));
    assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map(seat => live.seats[seat].playing), [true, true, true, true]);
    assert.ok(players.every(value => value.welcome.marker === MARKER));
    // Per-room spectator capacity is bounded at eight.
    for (let i = 0; i < 6; i += 1) players.push(await client(url, 'READY'));
    const overflow = await opened(url, { room: 'READY' });
    const outcome = await Promise.race([once(overflow.ws, 'close').then(() => 'closed'), sleep(1000).then(() => 'open')]);
    assert.equal(outcome, 'closed');
    cleanup(child, players);
  } finally { cleanup(child, players); }
});

test('poses are validated and folded into room-wide fixed 20 Hz snapshots with referee progress and cosmetic input', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const p1 = await client(url, 'SNAP', { action: 'room:create' });
    const p2 = await client(url, 'SNAP', { action: 'room:join' }); players.push(p1, p2);
    await readyAndStart(players);
    const live = await p1.wait(roomMessage('live'));
    const round = live.round;
    const point = CHECKPOINTS[0];
    p1.pose({ round, x: point.x, z: point.z, cp: 0, lap: 1, vehicle: 'bike', drifting: true, boosting: true, steer: -0.5, throttle: 0.9, brake: 0.1, vx: 3, vz: 1 });
    const received = await p2.wait(snapshotWith('p1', car => car.seq === 1));
    assert.equal(received.round, round);
    assert.equal(received.marker, MARKER);
    assert.ok(received.frame > 0);
    assert.ok(received.server_time_ms > 0);
    assert.ok(received.cars.p1.pose_time_ms < received.server_time_ms && received.cars.p1.pose_time_ms > received.server_time_ms - 200);
    assert.equal(received.cars.p1.seat, 'p1');
    assert.equal(received.cars.p1.lap, 1);
    assert.equal(received.cars.p1.cp, 0);
    assert.equal(received.cars.p1.vehicle, 'kart', 'ready-time vehicle selection is frozen');
    assert.equal(received.cars.p1.drifting, true);
    assert.equal(received.cars.p1.boosting, true);
    assert.equal(received.cars.p1.steer, -0.5);
    assert.equal(received.cars.p1.throttle, 0.9);
    assert.equal(received.cars.p1.brake, 0.1);
    assert.equal(received.cars.p1.place, 1);
    assert.equal(received.cars.p2, null);
    assert.equal(received.cars.p3, null);
    assert.equal(received.cars.p4, null);
    assert.equal(p1.messages.some(value => value.type === 'pose'), false, 'incoming poses are never relayed directly');
    const baseline = received.cars.p1;
    for (const fields of [
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 1, vx: 900 },
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 1, yaw: 40 },
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 99 },
      { seq: 2, x: 400, z: 400, cp: 1, lap: 1 },
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 1, drifting: 'yes' },
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 1, throttle: 1.5 },
      { seq: 2, x: point.x, z: point.z, cp: 1, lap: 1, vehicle: 'truck' },
    ]) p1.send({ type: 'pose', marker: MARKER, room: 'SNAP', round, vx: 0, vz: 0, yaw: 0, lat: 10, steer: 0, throttle: 0, brake: 0, drifting: false, boosting: false, vehicle: 'kart', ...fields });
    await sleep(140);
    assert.equal([...p2.messages].reverse().find(value => value.type === 'snapshot' && value.cars.p1)?.cars.p1.seq, baseline.seq);
    assert.equal(p1.latestRoom().seats.p1.cp, 0);
    const frames = p2.messages.filter(value => value.type === 'snapshot').slice(-5);
    assert.ok(frames.length >= 4);
    const intervals = frames.slice(1).map((value, index) => value.server_time_ms - frames[index].server_time_ms);
    assert.ok(intervals.every(ms => ms >= 35 && ms <= 100), `snapshot intervals: ${intervals.join(',')}`);
    p1.send({ type: 'ping', marker: MARKER, room: 'SNAP', t: 1234 });
    const pong = await p1.wait(value => value.type === 'pong');
    assert.deepEqual(pong, { type: 'pong', marker: MARKER, room: 'SNAP', t: 1234, server_time_ms: pong.server_time_ms });
  } finally { cleanup(child, players); }
});

test('leave frees a seat immediately and elects a connected host', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const p1 = await client(url, 'LEAVE', { action: 'room:create' });
    const p2 = await client(url, 'LEAVE', { action: 'room:join' }); players.push(p1, p2);
    p1.send({ type: 'room:leave', marker: MARKER, room: 'LEAVE' });
    await p2.wait(value => value.type === 'room' && value.host === 'p2' && !value.seats.p1.connected);
    const replacement = await client(url, 'LEAVE', { action: 'room:join' }); players.push(replacement);
    assert.equal(replacement.welcome.role, 'p1');
    assert.equal(replacement.welcome.host, 'p2');
    assert.equal(replacement.welcome.phase, 'waiting');
  } finally { cleanup(child, players); }
});

test('reconnect preserves current phase, retained physical pose, and validated checkpoint progress', { timeout: 14000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const p1 = await client(url, 'RESUME', { action: 'room:create' });
    const p2 = await client(url, 'RESUME', { action: 'room:join' }); players.push(p1, p2);
    await readyAndStart(players);
    const round = (await p1.wait(roomMessage('live'))).round;
    await cross(p1, round, 0, 1);
    await cross(p1, round, 1, 1);
    const retained = CHECKPOINTS[2];
    p1.pose({ round, x: retained.x, z: retained.z, cp: 2, lap: 1, throttle: 0.7, steer: 0.2, vx: 2, vehicle: 'kart' });
    await p2.wait(snapshotWith('p1', car => car.seq === p1.seq));
    p1.ws.close(); await once(p1.ws, 'close');
    const again = await client(url, 'RESUME', { resume: p1.welcome.resume_token }); players.push(again);
    assert.equal(again.welcome.role, 'p1');
    assert.equal(again.welcome.resumed, true);
    assert.equal(again.welcome.round, round);
    assert.equal(again.welcome.phase, 'live');
    assert.deepEqual(again.welcome.progress, { lap: 1, cp: 2 });
    assert.deepEqual(again.welcome.resume_pose, { x: retained.x, z: retained.z, vx: 2, vz: 0, yaw: 0, steer: 0.2, throttle: 0.7, brake: 0, drifting: false, boosting: false, vehicle: 'kart' });
    const state = await again.wait(value => value.type === 'room' && value.phase === 'live');
    assert.equal(state.seats.p1.connected, true);
    assert.equal(state.seats.p1.playing, true);
  } finally { cleanup(child, players); }
});

test('a host repeating room:create resumes its own seat; other tokens still get room_exists', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const host = await client(url, 'HOST', { action: 'room:create' }); players.push(host);
    host.ws.close(); await once(host.ws, 'close');
    const stranger = await opened(url, { room: 'HOST', action: 'room:create', resume: 'wrong-token' }); players.push(stranger);
    assert.equal((await stranger.wait(value => value.type === 'error')).code, 'room_exists');
    const again = await client(url, 'HOST', { action: 'room:create', resume: host.welcome.resume_token }); players.push(again);
    assert.equal(again.welcome.role, 'p1');
    assert.equal(again.welcome.host, 'p1');
    assert.equal(again.welcome.resumed, true);
  } finally { cleanup(child, players); }
});

test('a race every player left returns to waiting, so the room accepts new players', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const p1 = await client(url, 'EMPTY', { action: 'room:create' });
    const p2 = await client(url, 'EMPTY', { action: 'room:join' }); players.push(p1, p2);
    await readyAndStart(players);
    await p1.wait(roomMessage('live'));
    p1.send({ type: 'room:leave' });
    p2.send({ type: 'room:leave' });
    await p1.waitNext(roomMessage('waiting'));
    const fresh = await client(url, 'EMPTY', { action: 'room:join' }); players.push(fresh);
    assert.equal(fresh.welcome.role, 'p1');
    assert.equal(fresh.welcome.phase, 'waiting');
  } finally { cleanup(child, players); }
});

test('a race nobody finishes ends at the overall limit and the room can race again', { timeout: 12000 }, async () => {
  const { child, url } = await startServer({ RACE_LIMIT_MS: '500' });
  const players = [];
  try {
    const p1 = await client(url, 'LIMIT', { action: 'room:create' });
    const p2 = await client(url, 'LIMIT', { action: 'room:join' }); players.push(p1, p2);
    await readyAndStart(players);
    const round = (await p1.wait(roomMessage('live'))).round;
    await cross(p2, round, 0, 1);
    const finished = await p1.wait(roomMessage('finished'));
    assert.equal(finished.seats.p2.place, 1);
    assert.equal(finished.seats.p1.place, 2);
    assert.equal(finished.winner, 'p2');
    await p1.waitNext(roomMessage('waiting'));
  } finally { cleanup(child, players); }
});

test('heavier vehicles are pushed less, and the room announces each chosen vehicle', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'MASS', { action: i ? 'room:join' : 'room:create' }));
    const { vehicles } = players[0].welcome.rules;
    players[0].ready(true, 'bike', '#2376ff', 'robot');
    players[1].ready(true, 'atv', 'url(x)', 'ghost');
    const lobby = await players[0].wait(value => value.type === 'room' && value.seats.p1.ready && value.seats.p2.ready);
    assert.equal(lobby.seats.p1.vehicle, 'bike');
    assert.equal(lobby.seats.p2.vehicle, 'atv');
    assert.deepEqual([lobby.seats.p1.paint, lobby.seats.p2.paint], ['#2376ff', null], 'only #rrggbb paint is announced');
    assert.deepEqual([lobby.seats.p1.driver, lobby.seats.p2.driver], ['robot', 'racer'], 'an unknown driver becomes the default one');
    players[0].send({ type: 'room:start' });
    const round = (await players[0].wait(roomMessage('live'))).round;
    const center = CHECKPOINTS[4];
    for (let i = 0; i < 2; i += 1) players[i].pose({ round, x: center.x + i * 2, z: center.z, cp: TRACK.checkpoints - 1, lap: 0, vx: i ? -4 : 4 });
    await players[0].wait(snapshotWith('p2'));
    players[0].send({ type: 'contact', round, target: 'p2' });
    const hit = await players[0].wait(value => value.type === 'race:collision');
    const ratio = Math.abs(hit.impulseA.vx / hit.impulseB.vx);
    assert.ok(Math.abs(ratio - vehicles.atv.mass / vehicles.bike.mass) < 1e-9, `momentum is conserved (${ratio})`);
  } finally { cleanup(child, players); }
});

test('race collisions broadcast a canonical pair, contact point and opposing impulses once per cooldown', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 4; i += 1) players.push(await client(url, 'HITS', { action: i ? 'room:join' : 'room:create' }));
    await readyAndStart(players);
    const round = (await players[0].wait(roomMessage('live'))).round;
    const center = CHECKPOINTS[4];
    for (let i = 0; i < 4; i += 1) players[i].pose({ round, x: center.x + i * 2, z: center.z, cp: TRACK.checkpoints - 1, lap: 0, vx: i % 2 ? -4 : 4 });
    await players[0].wait(snapshotWith('p4'));
    const events = players.map((player, index) => player.waitNext(value => value.type === 'race:collision'
      && (index < 2 ? value.carAId === 'p1' && value.carBId === 'p2' : value.carAId === 'p3' && value.carBId === 'p4')));
    players[0].send({ type: 'contact', round, target: 'p2' });
    players[2].send({ type: 'contact', round, target: 'p4' });
    const hits = await Promise.all(events);
    assert.equal(hits[0].collisionId, hits[1].collisionId);
    assert.equal(hits[2].collisionId, hits[3].collisionId);
    assert.notEqual(hits[0].collisionId, hits[2].collisionId);
    for (const [hit, a, b] of [[hits[0], 'p1', 'p2'], [hits[2], 'p3', 'p4']]) {
      assert.equal(hit.marker, MARKER);
      assert.equal(hit.round, round);
      assert.ok(hit.collisionId.length > 0);
      assert.ok(hit.serverTime > 0);
      assert.ok(Number.isFinite(hit.contactPoint.x) && Number.isFinite(hit.contactPoint.z));
      assert.equal(hit.carAId, a);
      assert.equal(hit.carBId, b);
      assert.ok(hit.impulseA.vx < 0 && hit.impulseB.vx > 0, 'cars are pushed apart, not together');
      assert.ok(Number.isFinite(hit.impulseA.yaw) && Number.isFinite(hit.impulseB.roll));
      assert.ok(hit.severity >= 0 && hit.severity <= 1);
    }
    // p3-p4 충돌이 players[0]에도 도착한 뒤에 세어야 늦게 온 메시지를 새 충돌로 오인하지 않는다.
    await players[0].wait(value => value.type === 'race:collision' && value.carAId === 'p3');
    const before = players[0].messages.filter(value => value.type === 'race:collision').length;
    players[0].send({ type: 'contact', round, target: 'p1' });
    players[1].send({ type: 'contact', round, target: 'p1' });
    await sleep(80);
    assert.equal(players[0].messages.filter(value => value.type === 'race:collision').length, before, 'invalid/distant pairs cannot claim a contact');
    players[0].send({ type: 'contact', round, target: 'p2' });
    await sleep(80);
    assert.equal(players[0].messages.filter(value => value.type === 'race:collision').length, before, 'cooldown applies to that pair');
  } finally { cleanup(child, players); }
});

test('overlapping cars that already separate get no impulse, and distant cars do not collide', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'APART', { action: i ? 'room:join' : 'room:create' }));
    const [p1, p2] = players;
    await readyAndStart(players);
    const round = (await p1.wait(roomMessage('live'))).round;
    const center = CHECKPOINTS[4];
    const at = (player, dx, vx) => player.pose({ round, x: center.x + dx, z: center.z, cp: TRACK.checkpoints - 1, lap: 0, vx });
    // 5m 떨어져 서로 다가오는 두 차는 닿지 않았다.
    at(p1, 0, 1); at(p2, 5, -1);
    await p1.wait(snapshotWith('p2'));
    p1.send({ type: 'contact', round, target: 'p2' });
    await sleep(80);
    assert.equal(p1.messages.some(value => value.type === 'race:collision'), false);
    // 1m 겹쳐 있지만 이미 멀어지는 중이다.
    at(p1, 0, -2); at(p2, 1, 2);
    await p1.wait(snapshotWith('p2', car => car.seq === p2.seq));
    p1.send({ type: 'contact', round, target: 'p2' });
    const hit = await p1.wait(value => value.type === 'race:collision');
    assert.ok(Math.abs(hit.impulseA.vx) < 1e-9 && Math.abs(hit.impulseB.vx) < 1e-9);
    assert.ok(hit.separationA.x < 0 && hit.separationB.x > 0);
  } finally { cleanup(child, players); }
});

test('a car whose poses stopped is dropped from snapshots and returns with its next pose', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'STALE', { action: i ? 'room:join' : 'room:create' }));
    const [p1, p2] = players;
    await readyAndStart(players);
    const round = (await p1.wait(roomMessage('live'))).round;
    const point = CHECKPOINTS[4];
    const pose = () => p1.pose({ round, x: point.x, z: point.z, cp: TRACK.checkpoints - 1, lap: 0 });
    pose();
    await p2.wait(snapshotWith('p1'));
    await p2.waitNext(value => value.type === 'snapshot' && value.cars.p1 === null);
    pose();
    await p2.waitNext(snapshotWith('p1', car => car.seq === 2));
  } finally { cleanup(child, players); }
});

test('waiting spectators take freed seats in order; the player who left is not reseated', { timeout: 12000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 4; i += 1) players.push(await client(url, 'PROMO', { action: i ? 'room:join' : 'room:create' }));
    const first = await client(url, 'PROMO'); const second = await client(url, 'PROMO'); players.push(first, second);
    assert.equal(first.welcome.role, 'spectator');
    players[2].send({ type: 'room:leave' });
    const seated = await first.wait(value => value.type === 'welcome' && value.role === 'p3');
    assert.ok(seated.resume_token.length >= 16);
    await sleep(120);
    assert.equal(second.messages.filter(value => value.type === 'welcome').length, 1);
    players[3].send({ type: 'room:leave' });
    await second.wait(value => value.type === 'welcome' && value.role === 'p4');
    await sleep(120);
    assert.equal(players[2].messages.filter(value => value.type === 'welcome').length, 1);
    assert.equal(first.latestRoom().seats.p3.connected, true);
  } finally { cleanup(child, players); }
});

test('ordered checkpoints, three-lap completion, finish event, and server rank are authoritative', { timeout: 25000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    const p1 = await client(url, 'RACE', { action: 'room:create' });
    const p2 = await client(url, 'RACE', { action: 'room:join' }); players.push(p1, p2);
    await readyAndStart(players);
    const round = (await p1.wait(roomMessage('live'))).round;
    // Skipping checkpoint zero must not advance progress.
    await cross(p1, round, 5, 0);
    assert.equal(p1.latestRoom().seats.p1.cp, TRACK.checkpoints - 1);
    await finishThreeLaps(p1, round);
    await p1.wait(value => value.type === 'room' && value.event.kind === 'finish' && value.event.seat === 'p1');
    assert.equal(p1.latestRoom().seats.p1.lap, TRACK.laps + 1);
    assert.equal(p1.latestRoom().seats.p1.place, 1);
    await finishThreeLaps(p2, round);
    const done = await p1.wait(roomMessage('finished'), 5000);
    assert.equal(done.event.kind, 'race');
    assert.equal(done.winner, 'p1');
    assert.equal(done.seats.p1.finished, true);
    assert.equal(done.seats.p1.place, 1);
    assert.ok(done.seats.p1.time_ms > 0);
    assert.equal(done.seats.p2.finished, true);
    assert.equal(done.seats.p2.place, 2);
    assert.ok(done.seats.p2.time_ms > 0);
    const waiting = await p1.waitNext(value => value.type === 'room' && value.phase === 'waiting' && value.round === round, 3000);
    assert.equal(waiting.seats.p1.ready, false);
    assert.equal(waiting.seats.p2.ready, false);
    await sleep(220);
    assert.equal(p1.messages.some(value => value.type === 'room' && value.phase === 'countdown' && value.round === round + 1), false, 'another round requires fresh readiness and a host start');
  } finally { cleanup(child, players); }
});

test('places follow the distance driven, so an overtake between checkpoints counts at once', { timeout: 15000 }, async () => {
  const { child, url } = await startServer();
  const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'PASS', { action: i ? 'room:join' : 'room:create' }));
    await readyAndStart(players);
    const round = (await players[0].wait(roomMessage('live'))).round;
    const { samples } = sampleTrack(TRACK);
    const at = (player, metres, cp, lap) => { const point = samples.at(metres % samples.length); player.pose({ round, x: point.x, z: point.z, cp, lap }); };
    const places = (p1, p2) => players[0].waitNext(value => value.type === 'snapshot' && value.cars.p1?.place === p1 && value.cars.p2?.place === p2);
    const last = TRACK.checkpoints - 1;
    let next = places(1, 2);
    at(players[0], -20, last, 0); at(players[1], -30, last, 0);
    await next;
    next = places(2, 1);
    at(players[1], -12, last, 0);
    await next;
    next = places(1, 2);
    at(players[0], 2, 0, 1);
    await next;
    // 체크포인트를 건너뛰고 코스를 앞질러 가도 순위는 오르지 않는다.
    at(players[1], 1, 0, 1);
    next = places(1, 2);
    at(players[0], 200, 0, 1); at(players[1], Math.round(samples.length * 0.4), 0, 1);
    at(players[0], Math.round(samples.length / TRACK.checkpoints), 1, 1);
    at(players[0], Math.round(samples.length / TRACK.checkpoints) + 60, 1, 1);
    await next;
  } finally { cleanup(child, players); }
});

test('the host changes the course in the lobby; everyone gets its rules and must ready again', { timeout: 15000 }, async () => {
  const { child, url } = await startServer(); const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'COURSE'));
    const [host, guest] = players;
    assert.equal((await host.wait(roomMessage())).course, 'harbor-sprint');
    guest.ready();
    await host.wait(value => value.type === 'room' && value.seats.p2.ready);
    guest.send({ type: 'room:course', course: 'glacier-crown' });
    assert.equal((await guest.wait(value => value.type === 'error')).code, 'not_host');
    host.send({ type: 'room:course', course: 'nowhere' });
    assert.equal((await host.wait(value => value.type === 'error')).code, 'invalid_message');
    host.send({ type: 'room:course', course: 'glacier-crown' });
    const update = await guest.wait(value => value.type === 'course');
    assert.equal(update.rules.track.id, 'glacier-crown');
    assert.equal(update.rules.track.heights.length, update.rules.track.points.length);
    assert.equal(update.rules.car.maxSpeed, host.welcome.rules.car.maxSpeed);
    // 제한 시간은 코스 길이에 비례한다.
    const lengthOf = data => sampleTrack(data).length;
    const ratio = lengthOf(update.rules.track) / lengthOf(host.welcome.rules.track);
    assert.ok(Math.abs(update.rules.race_timeout_ms / host.welcome.rules.race_timeout_ms - ratio) < 0.01);
    assert.ok(JSON.stringify(update).length < 16_384);
    const state = await guest.wait(value => value.type === 'room' && value.course === 'glacier-crown');
    assert.equal(state.seats.p2.ready, false);

    // 새 코스의 체크포인트로 판정하고, 경주 중에는 바꿀 수 없다.
    await readyAndStart(players);
    await host.wait(roomMessage('live'));
    host.send({ type: 'room:course', course: 'neon-jetty' });
    await host.wait(value => value.type === 'error' && value.code === 'room_locked');
    const bonus = JSON.parse(readFileSync(new URL('../shared/bonus-tracks.json', import.meta.url), 'utf8')).find(value => value.id === 'glacier-crown');
    const point = checkpointPoints(sampleTrack(bonus), bonus.checkpoints)[0];
    host.pose({ round: 1, x: point.x, z: point.z, cp: 0, lap: 1 });
    await host.wait(value => value.type === 'room' && value.seats.p1.lap === 1);

    // 나중에 들어온 사람도 지금 코스를 받는다.
    players.push(await client(url, 'COURSE'));
    assert.equal(players[2].welcome.rules.track.id, 'glacier-crown');
  } finally { cleanup(child, players); }
});

test('a shortcut driven from its entrance earns the checkpoints it skips; jumping into it does not', { timeout: 20000 }, async () => {
  const { child, url } = await startServer(); const players = [];
  try {
    for (let i = 0; i < 2; i += 1) players.push(await client(url, 'SHORT'));
    const [cheat, honest] = players;
    assert.equal(cheat.welcome.rules.track.shortcuts.length, TRACK.shortcuts.length);
    await readyAndStart(players);
    await honest.wait(roomMessage('live'));
    const route = JSON.parse(readFileSync(new URL('../shared/shortcut-paths.json', import.meta.url), 'utf8')).find(value => value.course === 'harbor-sprint');
    for (const player of players) for (let cp = 0; cp <= route.fromCheckpoint; cp += 1) await cross(player, 1, cp, 1);
    const half = Math.floor(route.points.length / 2);
    for (const [x, z] of route.points.slice(half)) cheat.pose({ round: 1, x, z, cp: route.fromCheckpoint, lap: 1 });
    // 본선 가운데로 달리다 두 길이 벌어지기 직전에 옮겨 타도 입구로 들어온 것이다.
    const sampled = sampleTrack(TRACK);
    const late = route.clearFrom * 0.8;
    const drive = [...Array.from({ length: 20 }, (_, i) => pointAt(sampled, route.fromS + late * i / 20)).map(({ x, z }) => [x, z]), ...route.points.filter((_, i) => i * 3 > late)];
    for (const [x, z] of drive) { honest.pose({ round: 1, x, z, cp: route.fromCheckpoint, lap: 1 }); await new Promise(resolve => setTimeout(resolve, 12)); }
    const state = await honest.wait(value => value.type === 'room' && value.seats.p2.cp === route.toCheckpoint);
    assert.equal(state.seats.p1.cp, route.fromCheckpoint);
    assert.equal(state.seats.p2.lap, 1);
  } finally { cleanup(child, players); }
});

test('origin policy remains enforced for browser clients', { timeout: 12000 }, async () => {
  const { child, url } = await startServer({ ALLOWED_ORIGINS: 'http://good.example' });
  try {
    const refused = new WebSocket(`${url}?room=ORIGIN`, { origin: 'http://evil.example' });
    refused.on('error', () => {});
    const outcome = await new Promise(resolve => {
      refused.once('open', () => resolve('open'));
      refused.once('close', () => resolve('closed'));
      refused.once('error', () => resolve('closed'));
    });
    assert.equal(outcome, 'closed');
    const allowed = await client(url, 'ORIGIN', { options: { origin: 'http://good.example' } });
    assert.equal(allowed.welcome.role, 'p1');
    allowed.ws.close();
  } finally { child.kill(); }
});

test('a server opened by the desktop icon stops after its last game window closes', { timeout: 12000 }, async () => {
  const { child, url } = await startServer({ LOCAL_SESSION: '1', LOCAL_IDLE_MS: '400' });
  try {
    const abort = new AbortController();
    const response = await fetch(url.replace('ws:', 'http:').replace('/ws', '/local/session'), { signal: abort.signal });
    assert.equal(response.headers.get('content-type'), 'text/event-stream');
    await new Promise(resolve => setTimeout(resolve, 1600));
    assert.equal(child.exitCode, null, 'an open window keeps the server running');
    const exited = once(child, 'exit');
    abort.abort();
    assert.equal((await exited)[0], 0);
  } finally { child.kill(); }
});
