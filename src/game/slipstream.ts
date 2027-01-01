/** 차의 자리와 속도. 온라인 상대, AI, 내 차를 같은 모양으로 넘긴다. */
export type DraftCar = { x: number; z: number; vx: number; vz: number }

/** 앞차와 이 거리(m) 안에 있어야 걸린다. */
const REACH = 30
/** 이보다 가까우면 부딪히기 직전이므로 더 세지지 않는다. */
const NEAR = 5
const MIN_SPEED = 20
/** 바람길의 반폭(m). 멀수록 조금 넓어진다. */
const HALF_WIDTH = 1.9
const SPREAD = 0.05
const RISE_SECONDS = 0.45
const FALL_SECONDS = 0.9

/** 앞차 바로 뒤에서 받는 슬립스트림의 세기(0~1). 같은 쪽으로 달리는 차만 본다. */
export function slipstream(car: DraftCar, others: Iterable<DraftCar>): number {
  const speed = Math.hypot(car.vx, car.vz)
  if (speed < MIN_SPEED) return 0
  const fx = car.vx / speed
  const fz = car.vz / speed
  let best = 0
  for (const other of others) {
    const otherSpeed = Math.hypot(other.vx, other.vz)
    if (otherSpeed < MIN_SPEED * 0.75 || (other.vx * fx + other.vz * fz) / otherSpeed < 0.88) continue
    const dx = other.x - car.x
    const dz = other.z - car.z
    const along = dx * fx + dz * fz
    if (along < 2 || along > REACH) continue
    const width = HALF_WIDTH + along * SPREAD
    const aside = Math.abs(dx * fz - dz * fx) / width
    if (aside >= 1) continue
    const close = Math.min(1, (REACH - along) / (REACH - NEAR))
    best = Math.max(best, (0.35 + 0.65 * close) * Math.min(1, (1 - aside) * 2.2))
  }
  return best
}

/** 바람길에 들어오면 빠르게 차오르고, 옆으로 빠져 추월하는 동안 잠깐 남는다. */
export function easeDraft(current: number, target: number, seconds: number): number {
  const step = seconds / (target > current ? RISE_SECONDS : FALL_SECONDS)
  return current + Math.max(-step, Math.min(step, target - current))
}
