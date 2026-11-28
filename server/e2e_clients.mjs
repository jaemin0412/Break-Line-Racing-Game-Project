#!/usr/bin/env node
/**
 * 두 봇이 실제로 3랩을 달려 심판 서버를 끝까지 통과시키는 점검 스크립트.
 *
 *   pnpm dev:server            # 다른 터미널
 *   pnpm test:e2e              # ws://127.0.0.1:8787/ws
 *   pnpm test:e2e -- ws://HOST:PORT/ws
 *
 * 브라우저 없이 프로토콜·체크포인트·랩·완주 순위를 확인한다. 봇은 트랙 중심선을 따라 30Hz로 pose를
 * 보내고, 체크포인트를 순서대로 통과할 때만 cp를 올린다. 서버가 순서를 검증하므로 대충 찍으면 완주하지
 * 못한다. 봇 두 대의 속도를 다르게 두어 p1이 먼저 들어오는지도 확인한다.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { checkpointPoints, pointAt, sampleTrack } from './track.mjs';

const MARKER = 'brakeline-v1';
const HERE = dirname(fileURLToPath(import.meta.url));
const track = JSON.parse(readFileSync(resolve(HERE, '../shared/track.json'), 'utf8'));
const sampled = sampleTrack(track);
const checkpoints = checkpointPoints(sampled, track.checkpoints);
const LENGTH = sampled.length;
const GRID_BACK = 24;

const base = (process.argv.slice(2).find(arg => arg !== '--') || process.env.BRAKELINE_WS_URL || 'ws://127.0.0.1:8787/ws').replace(/\/$/, '');
const room = (process.env.BRAKELINE_TEST_ROOM || randomRoom()).toUpperCase();
const timeoutMs = Number(process.env.BRAKELINE_E2E_TIMEOUT_MS || 120_000);

function randomRoom() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

const log = (...args) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...args);

class Bot {
  constructor(name, seat, speed) {
    this.name = name;
    this.seat = seat;
    this.speed = speed;
    this.seq = 0;
    this.lap = 0;
    this.cp = track.checkpoints - 1;
    this.s = LENGTH - GRID_BACK;
    this.messages = [];
    this.waiters = [];
    this.posesSeen = 0;
    this.closed = false;
    this.url = `${base}${base.includes('?') ? '&' : '?'}room=${room}`;
  }

  connect() {
    return new Promise((resolvePromise, rejectPromise) => {
      // Node 클라이언트는 브라우저가 아니므로 Origin을 보내지 않는다. 보내면 ALLOWED_ORIGINS 검사에 걸린다.
      this.ws = new WebSocket(this.url);
      const fail = error => rejectPromise(new Error(`${this.name} 연결 실패 (${this.url}): ${error.message}`));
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
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    this.messages.push(message);
    if (this.messages.length > 300) this.messages.shift();
    if (message.type === 'pose' && message.seat !== this.seat) this.posesSeen += 1;
    for (const waiter of [...this.waiters]) {
      if (waiter.predicate(message)) {
        clearTimeout(waiter.timer);
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  }

  waitFor(predicate, timeout = 15_000, label = '메시지') {
    const existing = [...this.messages].reverse().find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolvePromise, rejectPromise) => {
      const waiter = { predicate, resolve: resolvePromise, timer: 0 };
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter(value => value !== waiter);
        rejectPromise(new Error(`${this.name}: ${label} 대기 시간 초과`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  send(message) {
    if (this.closed) return;
    this.ws.send(JSON.stringify({ marker: MARKER, room, ...message }));
  }

  /** 30Hz로 중심선을 따라 전진하고, 체크포인트를 실제로 지날 때만 cp/lap을 올린다. */
  startDriving() {
    const dt = 1 / 30;
    this.timer = setInterval(() => {
      const before = this.s;
      this.s = (this.s + this.speed * dt) % LENGTH;
      const next = (this.cp + 1) % track.checkpoints;
      const target = checkpoints[next];
      const toTarget = (((this.s - before) % LENGTH) + LENGTH) % LENGTH;
      const distance = (((checkpointS(next) - before) % LENGTH) + LENGTH) % LENGTH;
      if (distance <= toTarget + 1e-6) {
        this.cp = next;
        if (next === 0) this.lap += 1;
      }
      const point = pointAt(sampled, this.s, 0);
      this.send({
        type: 'pose',
        round: this.round,
        seq: (this.seq += 1),
        x: round(point.x),
        z: round(point.z),
        vx: round(Math.sin(point.yaw) * this.speed),
        vz: round(Math.cos(point.yaw) * this.speed),
        yaw: round(point.yaw),
        lap: this.lap,
        cp: this.cp,
        lat: 12,
      });
    }, 1000 / 30);
  }

  stop() {
    clearInterval(this.timer);
    this.closed = true;
    try { this.ws.close(); } catch { /* 이미 닫힘 */ }
  }
}

function checkpointS(index) {
  return (index / track.checkpoints) * LENGTH;
}
const round = value => Math.round(value * 1000) / 1000;

async function main() {
  log(`서버 ${base}, 방 ${room}`);
  const p1 = new Bot('p1', 'p1', 40);
  const p2 = new Bot('p2', 'p2', 35);
  const deadline = setTimeout(() => {
    log('시간 초과: 경주가 끝나지 않았습니다.');
    process.exit(1);
  }, timeoutMs);

  await p1.connect();
  const welcome1 = await p1.waitFor(m => m.type === 'welcome', 10_000, 'welcome');
  assert.equal(welcome1.role, 'p1', '첫 접속은 p1 좌석이어야 합니다');
  assert.equal(welcome1.marker, MARKER);
  assert.ok(welcome1.rules?.track?.points?.length > 2, 'welcome에 트랙 정의가 있어야 합니다');
  log(`p1 입장 (좌석 ${welcome1.role}, 트랙 ${welcome1.rules.track.name}, ${welcome1.rules.track.laps}랩)`);

  await p2.connect();
  const welcome2 = await p2.waitFor(m => m.type === 'welcome', 10_000, 'welcome');
  assert.equal(welcome2.role, 'p2', '두 번째 접속은 p2 좌석이어야 합니다');
  log('p2 입장, 카운트다운을 기다립니다');

  const countdown = await p1.waitFor(m => m.type === 'room' && m.phase === 'countdown', 10_000, 'countdown');
  p1.round = countdown.round;
  p2.round = countdown.round;

  const live = await p1.waitFor(m => m.type === 'room' && m.phase === 'live' && m.round === countdown.round, 15_000, 'live');
  p2.round = live.round;
  log(`경주 시작 (round ${live.round})`);
  p1.startDriving();
  p2.startDriving();

  let lastLap = { p1: 0, p2: 0 };
  const watchLaps = message => {
    if (message.type !== 'room' || message.event.kind !== 'lap') return;
    const seat = message.event.seat;
    const lap = message.seats[seat]?.lap ?? 0;
    if (lap > lastLap[seat]) {
      lastLap[seat] = lap;
      log(`${seat} 랩 ${lap}/${track.laps} (${(message.race_elapsed_ms / 1000).toFixed(1)}s)`);
    }
  };
  p1.ws.on('message', data => {
    try { watchLaps(JSON.parse(data.toString())); } catch { /* 무시 */ }
  });

  const finished = await p1.waitFor(m => m.type === 'room' && m.phase === 'finished', timeoutMs, 'finished');
  p1.stop();
  p2.stop();
  clearTimeout(deadline);

  const seats = finished.seats;
  log(`경주 종료: p1 ${seats.p1.lap}랩 place ${seats.p1.place} (${(seats.p1.time_ms / 1000).toFixed(2)}s), ` +
    `p2 ${seats.p2.lap}랩 place ${seats.p2.place} (${(seats.p2.time_ms / 1000).toFixed(2)}s)`);
  assert.equal(finished.winner, 'p1', '빠른 봇이 우승해야 합니다');
  assert.equal(seats.p1.place, 1);
  assert.equal(seats.p2.place, 2);
  assert.equal(seats.p1.lap, track.laps + 1, 'p1은 결승선을 넘어 4랩 상태여야 합니다');
  assert.ok(seats.p1.time_ms > 0 && seats.p2.time_ms > 0, '두 차 모두 완주 시간이 기록되어야 합니다');
  assert.ok(p2.posesSeen > 30, `p2가 p1의 pose를 중계받아야 합니다 (받은 수 ${p2.posesSeen})`);
  log(`중계 확인: p2가 p1 pose ${p2.posesSeen}개 수신`);
  console.log('\nE2E OK — 두 봇이 3랩을 완주했고 순위가 일치합니다.');
}

main().then(
  () => process.exit(0),
  error => {
    console.error('\nE2E 실패:', error.message);
    if (/ECONNREFUSED/.test(String(error.message))) {
      console.error(`서버가 ${base}에서 응답하지 않습니다. 다른 터미널에서 pnpm dev:server를 먼저 실행하세요.`);
    }
    process.exit(1);
  },
);
