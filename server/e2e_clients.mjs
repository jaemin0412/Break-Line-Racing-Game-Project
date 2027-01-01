#!/usr/bin/env node
/**
 * Two local bots exercise the v3 room lifecycle, fixed-rate snapshot relay and server race referee.
 *
 *   pnpm dev:server
 *   pnpm test:e2e -- ws://127.0.0.1:8787/ws
 *
 * Bots follow the sampled centreline, send full v3 poses, and trust only validated room progress and ranks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { checkpointPoints, pointAt, sampleTrack } from './track.mjs';

const MARKER = 'brakeline-v4';
const HERE = dirname(fileURLToPath(import.meta.url));
const track = JSON.parse(readFileSync(resolve(HERE, '../shared/track.json'), 'utf8'));
const sampled = sampleTrack(track);
const checkpoints = checkpointPoints(sampled, track.checkpoints);
const LENGTH = sampled.length;
const base = (process.argv.slice(2).find(arg => arg !== '--') || process.env.BRAKELINE_WS_URL || 'ws://127.0.0.1:8787/ws').replace(/\/$/, '');
const room = (process.env.BRAKELINE_TEST_ROOM || randomRoom()).toUpperCase();
const timeoutMs = Number(process.env.BRAKELINE_E2E_TIMEOUT_MS || 300_000);
function randomRoom() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}
const log = (...args) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...args);

class Bot {
  constructor(name, action, speed, gridOffset) {
    this.name = name;
    this.action = action;
    this.speed = speed;
    this.gridOffset = gridOffset;
    this.seq = 0;
    this.lap = 0;
    this.cp = track.checkpoints - 1;
    this.s = LENGTH - gridOffset;
    this.messages = [];
    this.waiters = [];
    this.snapshotsSeen = 0;
    this.otherCarsSeen = 0;
    this.lastFrame = 0;
    this.closed = false;
  }
  connect() {
    return new Promise((resolvePromise, rejectPromise) => {
      const query = new URLSearchParams({ room, action: this.action });
      this.ws = new WebSocket(`${base}${base.includes('?') ? '&' : '?'}${query}`);
      const fail = error => rejectPromise(new Error(`${this.name} connection failed (${base}): ${error.message}`));
      this.ws.once('error', fail);
      this.ws.once('open', () => {
        this.ws.off('error', fail);
        this.ws.on('message', data => this.receive(data));
        this.ws.on('close', () => { this.closed = true; });
        resolvePromise();
      });
    });
  }
  receive(data) {
    let message;
    try { message = JSON.parse(data.toString()); } catch { return; }
    this.messages.push(message);
    if (this.messages.length > 5000) this.messages.shift();
    if (message.type === 'snapshot') {
      this.snapshotsSeen += 1;
      if (message.frame <= this.lastFrame) throw new Error(`${this.name}: snapshot frame did not increase`);
      this.lastFrame = message.frame;
      if (message.cars.p1 && message.cars.p1.seat !== this.seat) this.otherCarsSeen += 1;
    }
    for (const waiter of [...this.waiters]) if (waiter.predicate(message)) {
      clearTimeout(waiter.timer);
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.resolve(message);
    }
  }
  waitFor(predicate, timeout = 15_000, label = 'message') {
    const existing = [...this.messages].reverse().find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolvePromise, rejectPromise) => {
      const waiter = { predicate, resolve: resolvePromise, timer: 0 };
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter(value => value !== waiter);
        rejectPromise(new Error(`${this.name}: timed out waiting for ${label}`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }
  send(message) {
    if (!this.closed) this.ws.send(JSON.stringify({ marker: MARKER, room, ...message }));
  }
  startDriving() {
    const dt = 1 / 30;
    this.timer = setInterval(() => {
      const before = this.s;
      this.s = (this.s + this.speed * dt) % LENGTH;
      const next = (this.cp + 1) % track.checkpoints;
      const toTarget = (((this.s - before) % LENGTH) + LENGTH) % LENGTH;
      const distance = (((checkpointS(next) - before) % LENGTH) + LENGTH) % LENGTH;
      if (distance <= toTarget + 1e-6) {
        this.cp = next;
        if (next === 0) this.lap += 1;
      }
      const point = pointAt(sampled, this.s, 0);
      this.send({
        type: 'pose', round: this.round, seq: ++this.seq,
        x: round(point.x), z: round(point.z), vx: round(Math.sin(point.yaw) * this.speed), vz: round(Math.cos(point.yaw) * this.speed), yaw: round(point.yaw),
        lap: this.lap, cp: this.cp, lat: 12, steer: 0, throttle: 1, brake: 0, drifting: false, boosting: false, vehicle: this.vehicle,
      });
    }, 1000 / 30);
  }
  stop() {
    clearInterval(this.timer);
    this.closed = true;
    try { this.ws.close(); } catch { /* socket already closed */ }
  }
}
function checkpointS(index) { return index / track.checkpoints * LENGTH; }
const round = value => Math.round(value * 1000) / 1000;

async function main() {
  log(`server ${base}, room ${room}`);
  const p1 = new Bot('p1', 'room:create', 52, 16);
  const p2 = new Bot('p2', 'room:join', 44, 22);
  const bots = [p1, p2];
  const deadline = setTimeout(() => { log('timed out: race did not finish'); process.exit(1); }, timeoutMs);
  try {
    await p1.connect();
    const welcome1 = await p1.waitFor(message => message.type === 'welcome', 10_000, 'welcome');
    p1.seat = welcome1.role;
    p1.vehicle = 'kart';
    assert.equal(welcome1.role, 'p1');
    assert.equal(welcome1.marker, MARKER);
    assert.equal(welcome1.max_players, 4);
    assert.equal(welcome1.host, 'p1');
    assert.ok(welcome1.rules?.track?.points?.length > 2);
    log(`p1 created room ${room} on ${welcome1.rules.track.name}`);

    await p2.connect();
    const welcome2 = await p2.waitFor(message => message.type === 'welcome', 10_000, 'welcome');
    p2.seat = welcome2.role;
    p2.vehicle = 'bike';
    assert.equal(welcome2.role, 'p2');
    assert.equal(welcome2.host, 'p1');
    p1.send({ type: 'room:ready', ready: true, vehicle: p1.vehicle });
    p2.send({ type: 'room:ready', ready: true, vehicle: p2.vehicle });
    const readyState = await p1.waitFor(message => message.type === 'room' && message.seats.p1.ready && message.seats.p2.ready, 10_000, 'ready state');
    assert.equal(readyState.phase, 'waiting');
    p1.send({ type: 'room:start' });
    const countdown = await p1.waitFor(message => message.type === 'room' && message.phase === 'countdown', 10_000, 'countdown');
    p1.round = p2.round = countdown.round;
    const live = await p1.waitFor(message => message.type === 'room' && message.phase === 'live' && message.round === countdown.round, 15_000, 'live');
    p2.round = live.round;
    log(`race started (round ${live.round})`);
    p1.startDriving();
    p2.startDriving();

    let lastLap = { p1: 0, p2: 0 };
    const watchLaps = message => {
      if (message.type !== 'room' || message.event.kind !== 'lap') return;
      const seat = message.event.seat;
      const lap = message.seats[seat]?.lap ?? 0;
      if (lap > lastLap[seat]) {
        lastLap[seat] = lap;
        log(`${seat} lap ${lap}/${track.laps} (${(message.race_elapsed_ms / 1000).toFixed(1)}s)`);
      }
    };
    for (const bot of bots) bot.ws.on('message', data => { try { watchLaps(JSON.parse(data.toString())); } catch { /* ignore */ } });
    const finished = await p1.waitFor(message => message.type === 'room' && message.phase === 'finished', timeoutMs, 'finished');
    for (const bot of bots) bot.stop();
    clearTimeout(deadline);
    const seats = finished.seats;
    log(`finish order: p1 #${seats.p1.place} (${(seats.p1.time_ms / 1000).toFixed(2)}s), p2 #${seats.p2.place} (${(seats.p2.time_ms / 1000).toFixed(2)}s)`);
    assert.equal(finished.winner, 'p1');
    assert.equal(seats.p1.place, 1);
    assert.equal(seats.p2.place, 2);
    assert.equal(seats.p1.lap, track.laps + 1);
    assert.equal(seats.p2.lap, track.laps + 1);
    assert.ok(seats.p1.time_ms > 0 && seats.p2.time_ms > 0);
    assert.ok(p1.snapshotsSeen > 30 && p2.snapshotsSeen > 30, 'both bots should receive repeated fixed-rate snapshots');
    assert.ok(p2.otherCarsSeen > 30, `p2 must see p1 via snapshots, received ${p2.otherCarsSeen}`);
    log(`snapshot relay verified (p1 ${p1.snapshotsSeen}, p2 ${p2.snapshotsSeen}; p2 saw p1 ${p2.otherCarsSeen} times)`);
    console.log('\nE2E OK — v3 readiness, snapshot relay, three laps and final order verified.');
  } finally {
    clearTimeout(deadline);
    for (const bot of bots) bot.stop();
  }
}

main().catch(error => {
  console.error('\nE2E failed:', error.message);
  if (/ECONNREFUSED/.test(String(error.message))) console.error(`Server unavailable at ${base}. Start it locally or pass a different WebSocket URL.`);
  process.exit(1);
});
