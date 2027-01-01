import RECORDS from '../../shared/records.json'
import type { Seat } from '../net/protocol'
import type { VehicleId } from './vehicles'

/** 리플레이에 남기는 간격(ms). 기록 검증용 자취(0.1초)보다 촘촘해야 드리프트와 충돌이 자연스럽다. */
export const REPLAY_SAMPLE_MS = 50
const MAX_SAMPLES = RECORDS.maxSeconds * 1000 / REPLAY_SAMPLE_MS
/** 한 간격에 이보다 멀리 갔으면 트랙 복귀(R)로 순간 이동한 것이라 사이를 잇지 않는다(m). */
const JUMP = 9

export type ReplayFrame = { x: number; z: number; yaw: number; vx: number; vz: number; steer: number; drift: number; throttle: number; brake: number; boosting: boolean }

/** 차 한 대가 지나온 모습. 이 탭에서만 쓰고 저장하지 않는다. */
export class ReplayTrack {
  private readonly frames: ReplayFrame[] = []

  constructor(readonly vehicle: VehicleId) {}

  push(frame: ReplayFrame): void {
    this.frames.push(frame)
  }

  at(ms: number): ReplayFrame {
    const position = Math.max(0, Math.min(this.frames.length - 1, ms / REPLAY_SAMPLE_MS))
    const index = Math.min(Math.max(0, this.frames.length - 2), Math.floor(position))
    const a = this.frames[index]
    const b = this.frames[index + 1] ?? a
    const t = position - index
    if (Math.hypot(b.x - a.x, b.z - a.z) > JUMP) return t < 1 ? a : b
    const mix = (from: number, to: number) => from + (to - from) * t
    const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))
    return {
      x: mix(a.x, b.x), z: mix(a.z, b.z), yaw: a.yaw + turn * t, vx: mix(a.vx, b.vx), vz: mix(a.vz, b.vz),
      steer: mix(a.steer, b.steer), drift: mix(a.drift, b.drift), throttle: mix(a.throttle, b.throttle), brake: mix(a.brake, b.brake), boosting: a.boosting,
    }
  }
}

/** 출발부터 결승 직후까지 모든 차를 같은 시각에 기록한다. */
export class ReplayRecording {
  readonly tracks = new Map<Seat, ReplayTrack>()
  private elapsedMs = 0
  private count = 0
  private closed = false

  /** 재생할 수 있는 길이(ms). */
  get durationMs(): number {
    return Math.max(0, this.count - 1) * REPLAY_SAMPLE_MS
  }

  get full(): boolean {
    return this.count >= MAX_SAMPLES
  }

  /** 고정 스텝마다 부른다. 정해진 간격이 지났을 때만 `cars`를 읽는다. */
  step(seconds: number, cars: () => readonly { seat: Seat; vehicle: VehicleId; frame: ReplayFrame }[]): void {
    if (this.closed || this.full) return
    if (this.count > 0) this.elapsedMs += seconds * 1000
    if (this.elapsedMs + 0.01 < this.count * REPLAY_SAMPLE_MS) return
    this.count += 1
    for (const { seat, vehicle, frame } of cars()) {
      let track = this.tracks.get(seat)
      if (!track) this.tracks.set(seat, track = new ReplayTrack(vehicle))
      track.push(frame)
    }
  }

  close(): void {
    this.closed = true
  }
}
