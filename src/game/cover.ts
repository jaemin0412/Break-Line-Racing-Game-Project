import type { Shot } from './cinematics'
import { paceLimits } from './aiDriver'
import type { Track, TrackSample } from './track'

/** 표지 장면에서 달리는 차 한 대. 물리 대신 트랙 위의 거리와 차선으로 자리를 정한다. */
export type CoverCar = { x: number; y: number; z: number; yaw: number; grade: number; vx: number; vz: number; steer: number; drift: number; braking: boolean }

/** 내 차를 기준으로 한 앞뒤 거리(m)와 차선. 첫 번째가 내 차다. 한 대는 쫓고 두 대에게는 쫓긴다. */
const FORMATION = [{ gap: 0, lane: 0.1 }, { gap: 13, lane: -0.34 }, { gap: -7, lane: -0.2 }, { gap: -10.5, lane: 0.66 }]
const TOP_SPEED = 34
const ACCEL = 9
const BRAKE = 17
/** 출발선에서 이만큼 지난 곳(m)에서 시작한다. 첫 화면에 관중석이 보인다. */
const START_S = -70
/** 이보다 큰 횡가속도(m/s²)부터 미끄러진다. */
const SLIDE_FROM = 7
const SLIDE_RANGE = 8

/** 장면마다 머무는 시간(초). 카메라도 트랙을 따라 움직여 벽이나 관중석을 지나지 않는다. */
const SHOTS = [
  { seconds: 11, ahead: 5.6, lane: -0.06, height: 1.15, look: 0.62, fov: 44 },
  { seconds: 7, ahead: -5.4, lane: 0.42, height: 1.05, look: 0.75, fov: 50 },
  { seconds: 8, ahead: 12, lane: 0.62, height: 3.6, look: 0.4, fov: 36 },
] as const

const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** 시작 화면 배경: 내 차가 상대 세 대와 지금 코스를 계속 돈다. */
export class CoverDrive {
  s = START_S
  private speed = TOP_SPEED * 0.8
  private braking = false
  private time = 0
  private readonly limits: Float64Array

  constructor(readonly track: Track) {
    this.limits = paceLimits(track, { grip: 15, brake: BRAKE * 0.8 })
  }

  step(seconds: number): void {
    this.time += seconds
    const { length, samples } = this.track
    const index = Math.floor(this.wrap(this.s) / length * samples.length) % samples.length
    const wanted = Math.min(TOP_SPEED, this.limits[index])
    const change = Math.max(-BRAKE * seconds, Math.min(ACCEL * seconds, wanted - this.speed))
    this.braking = seconds > 0 ? change < -3 * seconds : this.braking
    this.speed += change
    this.s += this.speed * seconds
  }

  /** `index` 0은 내 차, 1부터는 상대 차. */
  car(index: number): CoverCar {
    const { gap, lane } = FORMATION[index]
    const sway = index === 0 ? 0 : Math.sin(this.time * (0.3 + index * 0.07) + index * 2)
    const s = this.s + gap + sway * 1.1
    const here = this.point(s, lane + sway * 0.05)
    const turn = this.heading(s + 5) - this.heading(s - 5)
    const bend = Math.atan2(Math.sin(turn), Math.cos(turn))
    const sliding = Math.max(0, Math.min(1, (Math.abs(bend) / 10 * this.speed ** 2 - SLIDE_FROM) / SLIDE_RANGE))
    const side = Math.sign(bend)
    const heading = this.heading(s)
    return {
      x: here.x, y: here.y, z: here.z, grade: here.grade,
      yaw: heading + side * sliding * 0.34,
      vx: Math.sin(heading) * this.speed, vz: Math.cos(heading) * this.speed,
      // yaw가 커지는 쪽이 화면 왼쪽이라 조향 부호가 반대다. 미끄러질 때는 반대로 꺾는다.
      steer: Math.max(-1, Math.min(1, -bend * 1.6)) * (1 - sliding) + side * sliding * 0.45,
      drift: sliding, braking: this.braking,
    }
  }

  /** 지금 장면의 카메라. `still`이면 첫 구도에 머문다. */
  shot(still = false): Shot {
    const total = SHOTS.reduce((sum, shot) => sum + shot.seconds, 0)
    let t = still ? 0 : this.time % total
    let shot: (typeof SHOTS)[number] = SHOTS[0]
    for (const item of SHOTS) {
      shot = item
      if (t < item.seconds) break
      t -= item.seconds
    }
    const progress = t / shot.seconds
    const eye = this.point(this.s + shot.ahead * mix(1.1, 0.92, progress), shot.lane + mix(-0.05, 0.05, progress))
    const own = this.point(this.s, FORMATION[0].lane)
    return { x: eye.x, y: eye.y + shot.height, z: eye.z, lookX: own.x, lookY: own.y + shot.look, lookZ: own.z, fov: shot.fov }
  }

  private wrap(s: number): number {
    const { length } = this.track
    return ((s % length) + length) % length
  }

  /** 샘플 사이를 이어 화면이 떨리지 않게 한 중심선. `lane`은 도로 반폭에 대한 비율이다. */
  private point(s: number, lane: number): { x: number; y: number; z: number; grade: number } {
    const { samples, length, halfWidth } = this.track
    const at = this.wrap(s) / length * samples.length
    const a: TrackSample = samples[Math.floor(at) % samples.length]
    const b: TrackSample = samples[(Math.floor(at) + 1) % samples.length]
    const t = at - Math.floor(at)
    const lateral = lane * halfWidth
    return {
      x: mix(a.x + a.rx * lateral, b.x + b.rx * lateral, t), y: mix(a.y, b.y, t),
      z: mix(a.z + a.rz * lateral, b.z + b.rz * lateral, t), grade: mix(a.grade, b.grade, t),
    }
  }

  private heading(s: number): number {
    const a = this.point(s - 2, 0)
    const b = this.point(s + 2, 0)
    return Math.atan2(b.x - a.x, b.z - a.z)
  }
}
