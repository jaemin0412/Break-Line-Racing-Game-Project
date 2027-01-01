/**
 * Catmull-Rom sampling shared by the referee and its tests. The client has the same maths in
 * `src/game/track.ts`; both must produce the same centreline or checkpoint calls would disagree.
 */

const SAMPLES_PER_SEGMENT = 48;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Closed polyline through the control points, then resampled at one metre. */
export function sampleTrack(data) {
  const points = data.points;
  const count = points.length;
  const dense = [];
  for (let i = 0; i < count; i += 1) {
    const p0 = points[(i - 1 + count) % count];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = points[(i + 2) % count];
    for (let k = 0; k < SAMPLES_PER_SEGMENT; k += 1) {
      const t = k / SAMPLES_PER_SEGMENT;
      dense.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), z: catmull(p0[1], p1[1], p2[1], p3[1], t) });
    }
  }
  let length = 0;
  for (let i = 0; i < dense.length; i += 1) {
    const a = dense[i];
    const b = dense[(i + 1) % dense.length];
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  const step = length / Math.max(1, Math.round(length));
  const samples = Math.max(64, Math.round(length / step));
  const out = [];
  let cursor = 0;
  let carried = 0;
  for (let i = 0; i < samples; i += 1) {
    const target = i * step;
    while (cursor < dense.length - 1) {
      const a = dense[cursor];
      const b = dense[cursor + 1];
      const segment = Math.hypot(b.x - a.x, b.z - a.z);
      if (carried + segment >= target) break;
      carried += segment;
      cursor += 1;
    }
    const a = dense[cursor];
    const b = dense[(cursor + 1) % dense.length];
    const segment = Math.max(1e-6, Math.hypot(b.x - a.x, b.z - a.z));
    const t = Math.min(1, Math.max(0, (target - carried) / segment));
    out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s: target });
  }
  for (let i = 0; i < out.length; i += 1) {
    const prev = out[(i - 1 + out.length) % out.length];
    const next = out[(i + 1) % out.length];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.max(1e-6, Math.hypot(dx, dz));
    out[i].tx = dx / len;
    out[i].tz = dz / len;
    out[i].rx = out[i].tz;
    out[i].rz = -out[i].tx;
  }
  return { samples: out, length };
}

/** 타임어택과 온라인에서 함께 쓰는 코스별 최고 속도(m/s). 클라이언트 `timeAttackMaxSpeed`와 같은 식이다. */
export function courseMaxSpeed(length) {
  return Math.round(Math.min(26, Math.max(14, (length / 60) * 1.15)) * 10) / 10 * 2;
}

/** Checkpoint centres, evenly spaced by arc length. */
export function checkpointPoints(sampled, count) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const index = Math.min(sampled.samples.length - 1, Math.floor((i / count) * sampled.samples.length));
    points.push(sampled.samples[index]);
  }
  return points;
}

/** A point on the centreline at arc length `s`, offset to the right by `lateral` metres. */
export function pointAt(sampled, s, lateral = 0) {
  const length = sampled.length;
  const wrapped = ((s % length) + length) % length;
  const index = Math.min(sampled.samples.length - 1, Math.floor((wrapped / length) * sampled.samples.length));
  const sample = sampled.samples[index];
  return {
    x: sample.x + sample.rx * lateral,
    z: sample.z + sample.rz * lateral,
    yaw: Math.atan2(sample.tx, sample.tz),
  };
}
