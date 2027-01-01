import { readFileSync } from 'node:fs';
import { checkpointPoints, courseMaxSpeed, pointAt, sampleTrack } from './track.mjs';

const shared = name => JSON.parse(readFileSync(new URL(`../shared/${name}.json`, import.meta.url), 'utf8'));
const { version: RECORD_VERSION, sampleMs: SAMPLE_MS, maxSeconds: MAX_SECONDS } = shared('records');
const RULES = shared('rules');

// src/game/ghost.ts와 같은 형식이다.
const POSITION_SCALE = 32;
const BYTES = 6;
// src/game/localCar.ts, game.ts의 주행 규칙.
const BOOST_SPEED = 1.24;
const BOOST_ACCEL = 22;
const GUARDRAIL = 2.1;
const CHECKPOINT_REACH = 14;
const START_OFFSET = -5;
// 0.1초 간격의 점만 보므로 사이에서 지나간 만큼 여유를 둔다.
const REACH_MARGIN = 1.5;
const MAX_RESETS = 60;
// 복귀하면 이 속도로 굴러가며 다시 시작한다(src/game/game.ts의 RESET_SPEED).
const RESET_SPEED = 8;

export { RECORD_VERSION };

/** 타임어택 순위를 매기는 코스. */
export const RECORD_COURSES = new Map(shared('bonus-tracks').map(data => {
  const sampled = sampleTrack(data);
  return [data.id, {
    id: data.id, sampled, laps: data.laps, half: data.width / 2, maxSpeed: courseMaxSpeed(sampled.length),
    checkpoints: checkpointPoints(sampled, data.checkpoints), start: pointAt(sampled, START_OFFSET),
    shortcuts: shared('shortcut-paths').filter(route => route.course === data.id),
  }];
}));

export function decodePath(path) {
  if (typeof path !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(path)) return null;
  const bytes = Buffer.from(path, 'base64');
  if (bytes.length < BYTES * 2 || bytes.length % BYTES !== 0 || bytes.toString('base64') !== path) return null;
  const points = [];
  for (let i = 0; i < bytes.length; i += BYTES) points.push({ x: bytes.readInt16LE(i) / POSITION_SCALE, z: bytes.readInt16LE(i + 2) / POSITION_SCALE });
  return points;
}

/** 선분 a-b에 가장 가까운 점까지의 거리와 그 위치(0~1). */
function segmentDistance(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const squared = dx * dx + dz * dz;
  const t = squared > 1e-12 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / squared)) : 0;
  return { distance: Math.hypot(x - ax - dx * t, z - az - dz * t), t };
}

function nearestMain({ samples }, x, z) {
  let best = 0, bestSquared = Infinity;
  for (let i = 0; i < samples.length; i += 1) {
    const squared = (x - samples[i].x) ** 2 + (z - samples[i].z) ** 2;
    if (squared < bestSquared) { bestSquared = squared; best = i; }
  }
  return { index: best, distance: Math.sqrt(bestSquared) };
}

export function nearestShortcut({ points, length }, x, z) {
  let best = { distance: Infinity, s: 0, half: 0 };
  for (let i = 0; i < points.length - 1; i += 1) {
    const [ax, az, half] = points[i];
    const [bx, bz] = points[i + 1];
    const { distance, t } = segmentDistance(x, z, ax, az, bx, bz);
    if (distance < best.distance) best = { distance, half, s: (i + t) / (points.length - 1) * length };
  }
  return best;
}

/**
 * 타임어택 기록의 자취가 게임 규칙으로 달릴 수 있는 것인지 확인한다. 문제가 없으면 null, 있으면 이유.
 * 도로를 벗어나지 않았는지, 차가 낼 수 있는 속도와 가속인지, 체크포인트를 차례로 지나 3랩을 돌았는지 본다.
 * 사람이 실제로 조작했는지까지는 알 수 없다.
 */
export function verifyRun(course, vehicle, totalMs, path) {
  const tuning = Object.hasOwn(RULES.vehicles, vehicle) ? RULES.vehicles[vehicle] : null;
  if (!course || !tuning) return 'vehicle';
  if (!Number.isSafeInteger(totalMs) || totalMs <= 0 || totalMs > MAX_SECONDS * 1000) return 'time';
  const points = decodePath(path);
  if (!points || points.length !== Math.ceil(totalMs / SAMPLE_MS) + 1) return 'path';
  const top = course.maxSpeed * tuning.maxSpeed * BOOST_SPEED;
  const acceleration = RULES.car.accel * tuning.accel + BOOST_ACCEL + 4;
  const last = points.length - 1;
  const at = i => i === last ? totalMs : i * SAMPLE_MS;
  if (Math.hypot(points[0].x - course.start.x, points[0].z - course.start.z) > 1) return 'start';

  const { samples } = course.sampled;
  const main = points.map(point => nearestMain(course.sampled, point.x, point.z));
  const onMain = i => main[i].distance <= course.half + GUARDRAIL + 0.8;
  // 점프 지름길의 틈에 떨어지면 갈림목 앞으로 돌아온다.
  const retried = (from, to) => course.shortcuts.some(route => route.landS > 0 && Math.hypot(to.x - route.retry[0], to.z - route.retry[1]) <= 3
    && (near => near.distance <= near.half + GUARDRAIL + 0.8 && near.s < route.landS + 1)(nearestShortcut(route, from.x, from.z)));
  let resets = 0;
  let sinceReset = 0;
  // 정지한 상태에서 출발한다.
  const speeds = [0];
  for (let i = 1; i < points.length; i += 1) {
    const seconds = Math.max(1, at(i) - at(i - 1)) / 1000;
    const moved = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    sinceReset += 1;
    if (moved > top * seconds * 1.03 + 0.25) {
      // R 키는 바로 옆 도로 가운데로만 옮긴다. 앞으로 나아가는 데 쓸 수는 없다.
      const along = Math.abs(main[i].index - main[i - 1].index);
      const sideways = Math.min(along, samples.length - along) <= top * seconds + 3 && moved <= course.half * 2 + GUARDRAIL + top * seconds;
      resets += 1;
      if ((!sideways && !retried(points[i - 1], points[i])) || resets > MAX_RESETS) return 'speed';
      sinceReset = 0;
      speeds.push(0);
      continue;
    }
    speeds.push(moved / seconds);
    // 반올림 오차가 묻히도록 0.5초 동안 늘어난 속도를 본다.
    const gained = sinceReset >= 5 && i < last ? speeds[i] - speeds[i - 5] - (acceleration * 0.5 * 1.1 + 1.5) : 0;
    if (gained > 0) {
      // 거의 제자리에서 복귀하면 위치로는 알 수 없고 속도만 조금 뛴다. 이것도 복귀 횟수로 센다.
      resets += 1;
      if (gained > RESET_SPEED || resets > MAX_RESETS) return 'acceleration';
      sinceReset = 0;
    }
  }

  const count = course.checkpoints.length;
  const needed = course.laps * count + 1;
  let passed = 0;
  let travelled = 0;
  for (let i = 0; i < points.length; i += 1) {
    const { x, z } = points[i];
    let onShortcut = false;
    for (const route of course.shortcuts) {
      const near = nearestShortcut(route, x, z);
      if (near.distance > near.half + GUARDRAIL + 0.8) continue;
      onShortcut = true;
      // 입구부터 이어서 달린 거리만 센다. 두 길이 벌어지기 전이면 어디서 옮겨 타도 입구로 들어온 것이다.
      if (near.s <= Math.max(travelled, route.clearFrom) + 30) travelled = Math.max(travelled, near.s);
      const current = passed > 0 ? (passed - 1) % count : count - 1;
      const span = (route.toCheckpoint - route.fromCheckpoint + count) % count;
      const done = (current - route.fromCheckpoint + count) % count;
      if (done < span && travelled > Math.max(route.length * 0.6, route.landS)) {
        passed += span - done;
        travelled = 0;
      }
    }
    if (!onShortcut) travelled = 0;
    if (!onShortcut && !onMain(i)) return 'road';
    // 지름길 옆을 지나는 본선 체크포인트는 지름길 위에서 통과한 것으로 보지 않는다.
    if (passed < needed && (!onShortcut || onMain(i))) {
      const target = course.checkpoints[passed % count];
      const from = points[Math.max(0, i - 1)];
      if (segmentDistance(target.x, target.z, from.x, from.z, x, z).distance <= CHECKPOINT_REACH + REACH_MARGIN) passed += 1;
    }
    // 완주한 뒤에 더 달린 자취는 기록 시간과 맞지 않는다.
    // 게임이 완주로 보는 거리부터 따진다. 여유를 둔 거리로 따지면 결승선 앞에서 느린 차를 거르게 된다.
    if (passed >= needed && i < last - 4 && Math.hypot(x - course.checkpoints[0].x, z - course.checkpoints[0].z) <= CHECKPOINT_REACH + 0.05) return 'finish';
  }
  return passed >= needed ? null : 'checkpoints';
}
