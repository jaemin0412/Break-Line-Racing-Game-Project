import type { CollisionImpulse, CollisionOffset, Seat, SnapshotCar, VehicleId } from '../net/protocol'
import { CONFIG } from './config'
import type { Motion } from './localCar'
import { DEFAULT_VEHICLE_ID } from './vehicles'

const INTERPOLATION_DELAY_MS = 100
const MAX_EXTRAPOLATION_MS = 100
/** 보간 지연만큼 앞으로 투영해, 60m/s에서 6m 뒤가 아니라 현재 위치에 그린다. */
const LEAD_SECONDS = INTERPOLATION_DELAY_MS / 1000
const MAX_YAW_LEAD = 0.35
const MAX_BUFFER = 12
const STALE_AFTER_MS = 1800

type Sample = SnapshotCar & { time: number; frame: number; poseTime: number }

/** Shortest signed angle from `from` to `to`, in radians. */
export function angleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

/**
 * A remote car rendered from timestamped server snapshots. A short bounded history is sampled
 * slightly behind wall time, so network jitter is smoothed without changing local-car physics.
 * 샘플 시각은 스냅샷 전송 시각이 아니라 차량별 pose 시각이고, 보간 지연은 속도로 투영해 메운다.
 */
export class RemoteCar implements Motion {
  x = 0
  z = 0
  yaw = 0
  vx = 0
  vz = 0
  steer = 0
  throttle = 0
  brake = 0
  driftStrength = 0
  drifting = false
  boosting = false
  vehicle: VehicleId = DEFAULT_VEHICLE_ID
  seat: Seat | null = null
  private samples: Sample[] = []
  private lastFrame = -1
  private lastReceivedAt = 0
  private yawInitialized = false
  private smoothedYaw = 0
  private collisionYawVelocity = 0
  private collisionYawOffset = 0
  /** 새 샘플이 바꾼 위치를 한 번에 옮기지 않고 서서히 흡수하기 위한 오차. */
  private offsetX = 0
  private offsetZ = 0
  private lastUpdateAt = 0

  get hasPose(): boolean { return this.samples.length > 0 }

  isStale(nowMs: number): boolean {
    return this.lastReceivedAt > 0 && nowMs - this.lastReceivedAt > STALE_AFTER_MS
  }

  /** Holds the car still at a spawn and forgets older poses. */
  place(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, yaw, vx: 0, vz: 0, steer: 0, throttle: 0, brake: 0, driftStrength: 0, drifting: false, boosting: false, vehicle: DEFAULT_VEHICLE_ID, seat: null, lastFrame: -1, lastReceivedAt: 0, yawInitialized: false, smoothedYaw: yaw, collisionYawVelocity: 0, collisionYawOffset: 0, offsetX: 0, offsetZ: 0, lastUpdateAt: 0 })
    this.samples.length = 0
  }

  applyImpact(separation: CollisionOffset, impulse: CollisionImpulse): void {
    const before = this.position()
    this.x += separation.x
    this.z += separation.z
    this.vx += impulse.vx
    this.vz += impulse.vz
    this.collisionYawVelocity = Math.max(-3, Math.min(3, this.collisionYawVelocity + impulse.yaw))
    for (const sample of this.samples) {
      sample.x += separation.x
      sample.z += separation.z
      sample.vx += impulse.vx
      sample.vz += impulse.vz
    }
    if (before) this.absorb({ x: before.x + separation.x, z: before.z + separation.z })
  }

  /** Accepts only new server frames. Offset is server epoch minus this client's epoch, in ms. */
  push(pose: SnapshotCar, frame: number, serverTimeMs: number, serverClockOffsetMs: number, receivedAtMs: number): void {
    if (frame <= this.lastFrame) return
    this.lastFrame = frame
    this.lastReceivedAt = receivedAtMs
    const poseTime = pose.pose_time_ms ?? serverTimeMs
    const time = (poseTime - serverClockOffsetMs) / 1000
    const previous = this.samples[this.samples.length - 1]
    // 두 스냅샷 사이에 새 pose가 없었으면 같은 샘플이 다시 온다.
    if (previous && (poseTime <= previous.poseTime || time <= previous.time)) return
    const before = this.position()
    const teleported = !!previous && Math.hypot(pose.x - previous.x, pose.z - previous.z) > CONFIG.net.snapDistance * 3
    if (teleported) this.samples.length = 0
    const sample: Sample = { ...pose, time, frame, poseTime }
    this.samples.push(sample)
    if (this.samples.length > MAX_BUFFER) this.samples.splice(0, this.samples.length - MAX_BUFFER)
    if (teleported) this.offsetX = this.offsetZ = 0
    else if (before) this.absorb(before)
    this.seat = pose.seat
    this.vehicle = pose.vehicle
    this.boosting = pose.boosting
  }

  /** 마지막으로 그린 시각에 현재 샘플들이 가리키는 위치. 아직 그린 적이 없으면 null. */
  private position(): { x: number; z: number } | null {
    if (this.lastUpdateAt <= 0 || this.samples.length === 0) return null
    const { x, z, vx, vz } = this.sampleAt((this.lastUpdateAt - INTERPOLATION_DELAY_MS) / 1000)
    return { x: x + vx * LEAD_SECONDS, z: z + vz * LEAD_SECONDS }
  }

  /** 샘플이 바뀌어 생긴 위치 차이를 오프셋으로 옮긴다. 너무 크면 바로 새 위치로 간다. */
  private absorb(before: { x: number; z: number }): void {
    const after = this.position()!
    this.offsetX += before.x - after.x
    this.offsetZ += before.z - after.z
    if (Math.hypot(this.offsetX, this.offsetZ) > CONFIG.net.snapDistance) this.offsetX = this.offsetZ = 0
  }

  private sampleAt(targetTime: number) {
    let index = 0
    while (index < this.samples.length - 2 && this.samples[index + 1].time <= targetTime) index += 1
    const first = this.samples[index]
    const second = this.samples[index + 1]
    const last = second ?? first
    if (!second || targetTime <= first.time || targetTime >= last.time) {
      const pose = second && targetTime >= last.time ? last : first
      const ahead = Math.min(MAX_EXTRAPOLATION_MS / 1000, Math.max(0, targetTime - pose.time))
      const { yaw, vx, vz, steer, throttle, brake, drifting, boosting, vehicle } = pose
      const yawRate = second ? angleDelta(first.yaw, second.yaw) / Math.max(0.01, second.time - first.time) : 0
      return { x: pose.x + vx * ahead, z: pose.z + vz * ahead, yaw: yaw + yawRate * ahead, yawRate, vx, vz, steer, throttle, brake, drifting, boosting, vehicle }
    }
    const span = Math.max(1e-4, second.time - first.time)
    const t = Math.max(0, Math.min(1, (targetTime - first.time) / span))
    const nearest = t < 0.5 ? first : second
    const turn = angleDelta(first.yaw, second.yaw)
    return {
      x: first.x + (second.x - first.x) * t,
      z: first.z + (second.z - first.z) * t,
      yaw: first.yaw + turn * t,
      yawRate: turn / Math.max(0.01, span),
      vx: first.vx + (second.vx - first.vx) * t,
      vz: first.vz + (second.vz - first.vz) * t,
      steer: first.steer + (second.steer - first.steer) * t,
      throttle: first.throttle + (second.throttle - first.throttle) * t,
      brake: first.brake + (second.brake - first.brake) * t,
      drifting: nearest.drifting, boosting: nearest.boosting, vehicle: nearest.vehicle,
    }
  }

  /** Interpolates by server timestamp. Frame delta is clamped after tab stalls. */
  update(nowMs: number, seconds: number): void {
    if (this.samples.length === 0) return
    const dt = Math.min(Math.max(seconds, 0), 0.05)
    const pose = this.sampleAt((nowMs - INTERPOLATION_DELAY_MS) / 1000)
    // 한 프레임에 step과 render가 각각 부르므로 감쇠는 실제로 지난 시간으로 계산한다.
    const elapsed = this.lastUpdateAt > 0 ? Math.min(0.05, Math.max(0, nowMs - this.lastUpdateAt) / 1000) : 0
    this.lastUpdateAt = nowMs
    const fade = Math.exp(-elapsed / Math.max(CONFIG.net.smoothTime, 1e-3))
    this.offsetX *= fade
    this.offsetZ *= fade
    this.x = pose.x + pose.vx * LEAD_SECONDS + this.offsetX
    this.z = pose.z + pose.vz * LEAD_SECONDS + this.offsetZ
    this.vx = pose.vx; this.vz = pose.vz
    this.steer = pose.steer; this.throttle = pose.throttle; this.brake = pose.brake; this.driftStrength = pose.drifting ? 0.65 : 0
    this.drifting = pose.drifting; this.boosting = pose.boosting; this.vehicle = pose.vehicle
    const yaw = pose.yaw + Math.max(-MAX_YAW_LEAD, Math.min(MAX_YAW_LEAD, pose.yawRate * LEAD_SECONDS))
    if (!this.yawInitialized) { this.smoothedYaw = yaw; this.yawInitialized = true }
    else this.smoothedYaw += angleDelta(this.smoothedYaw, yaw) * (1 - Math.exp(-dt / Math.max(CONFIG.net.yawSmoothTime, 1e-3)))
    this.collisionYawOffset += this.collisionYawVelocity * dt
    this.collisionYawVelocity *= Math.exp(-dt * 9)
    this.collisionYawOffset *= Math.exp(-dt * 5)
    this.yaw = this.smoothedYaw + this.collisionYawOffset
  }
}
