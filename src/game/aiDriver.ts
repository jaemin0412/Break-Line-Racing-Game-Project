import type { VehicleId } from '../net/protocol'
import type { AiLevel } from './aiLevels'
import { IDLE_INPUT, OwnCar, type CarInput } from './localCar'
import type { Track, TrackNearest } from './track'
import type { VehicleCarRules } from './vehicles'

/** `grip`은 코너에서 버티는 횡가속도, `pace`는 직선 최고 속도의 비율, `boostEvery`는 부스터를 다시 쓰기까지의 시간(초). */
type Skill = { grip: number; pace: number; brake: number; boostEvery: number; launch: boolean }
const SKILLS: Record<AiLevel, Skill> = {
  easy: { grip: 9, pace: 0.8, brake: 10, boostEvery: Infinity, launch: false },
  normal: { grip: 14, pace: 0.92, brake: 14, boostEvery: 16, launch: false },
  hard: { grip: 20, pace: 1, brake: 20, boostEvery: 8, launch: true },
}
/** 같은 난이도의 세 대가 한 줄로 붙어 다니지 않게 하는 실력 차이. 첫 번째가 가장 빠르다. */
const SPREAD = [1, 0.975, 0.95]
const LANES = [0, 2.4, -2.4]

const CURVE_REACH = 5
/** 체크포인트는 중심에서 이 거리 안에 들면 통과다. 사람 차와 같은 기준으로 결승을 판정한다. */
const LINE_REACH = 14
const STUCK_SECONDS = 1.6

/** 지점마다 낼 수 있는 속도(m/s). 앞 코너에 맞춰 미리 줄이는 것까지 포함한다. */
export function paceLimits(track: Track, { grip, brake }: Pick<Skill, 'grip' | 'brake'>): Float64Array {
  const { samples } = track
  const count = samples.length
  const limits = new Float64Array(count)
  for (let i = 0; i < count; i += 1) {
    const a = samples[(i - CURVE_REACH + count) % count]
    const b = samples[(i + CURVE_REACH) % count]
    const turn = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz))
    limits[i] = Math.sqrt(grip / Math.max(1e-4, turn / (CURVE_REACH * 2)))
  }
  const spacing = track.length / count
  // 출발선을 넘어 이어지므로 두 바퀴를 거꾸로 훑는다.
  for (let i = count * 2 - 1; i >= 0; i -= 1) {
    const here = i % count
    limits[here] = Math.min(limits[here], Math.sqrt(limits[(here + 1) % count] ** 2 + 2 * brake * spacing))
  }
  return limits
}

/** 출발선에서 지금까지 달린 거리(m). 출발선 앞에서는 음수, 거꾸로 달리면 줄어든다. */
export class RaceDistance {
  total = 0
  private last = 0

  constructor(private readonly length: number) {}

  reset(s: number): void {
    this.last = s
    this.total = s > this.length / 2 ? s - this.length : s
  }

  update(s: number): void {
    let moved = s - this.last
    if (moved > this.length / 2) moved -= this.length
    else if (moved < -this.length / 2) moved += this.length
    this.total += moved
    this.last = s
  }
}

/** 다른 차의 위치. 추월할 때 비켜 갈 쪽을 정하는 데 쓴다. */
export type Traffic = { total: number; lateral: number; speed: number }

/** 혼자 하는 레이스의 상대. 사람과 같은 차, 같은 물리로 달리고 입력만 스스로 만든다. */
export class AiDriver {
  readonly car = new OwnCar()
  readonly distance: RaceDistance
  lateral = 0
  input: CarInput = { ...IDLE_INPUT }
  /** 0이면 아직 달리는 중. */
  finishMs = 0
  readonly lapEnds: number[] = []
  private readonly limits: Float64Array
  private readonly skill: Skill
  private readonly pace: number
  private lane: number
  private boostWait: number
  private stuck = 0

  constructor(private readonly track: Track, readonly vehicle: VehicleId, private readonly rules: VehicleCarRules, level: AiLevel, private readonly index: number) {
    this.skill = SKILLS[level]
    const spread = SPREAD[index % SPREAD.length]
    this.pace = this.skill.pace * (1 + (spread - 1) * 0.5)
    this.limits = paceLimits(track, { grip: this.skill.grip * spread * spread, brake: this.skill.brake })
    this.distance = new RaceDistance(track.length)
    this.lane = this.homeLane
    this.boostWait = Math.min(6 + index * 2, this.skill.boostEvery)
  }

  private get homeLane(): number {
    return Math.max(-1, Math.min(1, (this.track.halfWidth - 3) / 4)) * LANES[this.index % LANES.length]
  }

  get laps(): number {
    return this.lapEnds.length
  }

  place(x: number, z: number, yaw: number): void {
    this.car.place(x, z, yaw)
    const near = this.track.nearest(x, z, this.track.id)
    this.distance.reset(near.pathS)
    this.lateral = near.lateral
    this.lane = near.lateral
  }

  launch(): void {
    if (this.skill.launch) this.car.activateLaunchBoost()
  }

  /** `playerLead`는 사람이 이 차보다 앞선 거리(m). 너무 벌어지면 조금 늦추거나 서두른다. */
  step(seconds: number, elapsedMs: number, traffic: readonly Traffic[], playerLead: number): void {
    const { car, track } = this
    const near = track.nearest(car.x, car.z, track.id)
    this.lateral = near.lateral
    this.input = this.finishMs > 0 ? this.coast(near) : this.drive(near, seconds, traffic, playerLead)
    car.step(seconds, this.input, track, this.rules, track.id)
    const after = track.nearest(car.x, car.z, track.id)
    this.distance.update(after.pathS)
    this.recover(seconds)
    if (this.finishMs > 0) return
    const reach = Math.sqrt(Math.max(0, LINE_REACH ** 2 - after.lateral ** 2))
    if (this.distance.total < (this.laps + 1) * track.length - reach) return
    this.lapEnds.push(elapsedMs)
    if (this.laps >= track.laps) this.finishMs = elapsedMs
  }

  /** 결승선을 지난 뒤에는 길을 따라가며 천천히 선다. */
  private coast(near: TrackNearest): CarInput {
    return { ...IDLE_INPUT, steer: this.steerTo(near, this.lane), brake: this.car.forward > 12 ? 0.35 : 0 }
  }

  private drive(near: TrackNearest, seconds: number, traffic: readonly Traffic[], playerLead: number): CarInput {
    const { car, limits } = this
    this.chooseLane(near, seconds, traffic)
    const catchUp = Math.max(-0.05, Math.min(0.05, (playerLead - 10) / 1600))
    const top = this.rules.maxSpeed * (this.pace + catchUp + 0.05 * car.draft)
    const at = (ahead: number) => limits[(near.index + Math.round(ahead)) % limits.length]
    // 조작과 차의 반응이 늦는 만큼 조금 앞의 속도를 맞춘다.
    const corner = Math.min(at(car.forward * 0.12), at(car.forward * 0.25))
    const allowed = Math.min(corner, car.boostRemaining > 0 ? Infinity : top)
    this.boostWait -= seconds
    const straight = at(40) > top * 1.15 && at(90) > top * 1.05 && corner > top * 1.1
    const boost = this.boostWait <= 0 && straight && car.forward > top * 0.6 && Math.abs(near.lateral - this.lane) < 1.5
    if (boost) {
      this.boostWait = this.skill.boostEvery
      car.boostSlots = Math.max(1, car.boostSlots)
    }
    const over = car.forward - allowed
    return { ...IDLE_INPUT, steer: this.steerTo(near, this.lane), throttle: over < 0 ? 1 : 0, brake: car.forward - corner > 1 ? Math.min(1, (car.forward - corner) / 5) : 0, boost }
  }

  private steerTo(near: TrackNearest, lane: number): number {
    const { car, track } = this
    const { samples } = track
    const aim = samples[(near.index + Math.round(6 + Math.max(0, car.forward) * 0.3)) % samples.length]
    const error = Math.atan2(aim.x + aim.rx * lane - car.x, aim.z + aim.rz * lane - car.z) - car.yaw
    return Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 2.5))
  }

  /** 앞에 느린 차가 있으면 자리가 넓은 쪽으로 비켜 간다. */
  private chooseLane(near: TrackNearest, seconds: number, traffic: readonly Traffic[]): void {
    let target = this.homeLane
    const edge = Math.max(0, this.track.halfWidth - 1.8)
    let nearest = 8 + Math.max(0, this.car.forward) * 0.6
    for (const other of traffic) {
      const gap = other.total - this.distance.total
      if (gap <= -2 || gap > nearest || other.speed > this.car.forward + 4) continue
      if (Math.abs(other.lateral - target) > 3.2 && Math.abs(other.lateral - near.lateral) > 3.2) continue
      nearest = gap
      const side = other.lateral > 0 ? -1 : 1
      target = other.lateral + side * 3.4
    }
    target = Math.max(-edge, Math.min(edge, target))
    this.lane += Math.max(-seconds * 4, Math.min(seconds * 4, target - this.lane))
  }

  private recover(seconds: number): void {
    this.stuck = this.finishMs === 0 && Math.abs(this.car.forward) < 2 ? this.stuck + seconds : 0
    if (this.stuck < STUCK_SECONDS) return
    this.stuck = 0
    this.car.reset(this.track, this.track.id)
  }
}
