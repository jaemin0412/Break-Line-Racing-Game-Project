import type { CollisionImpulse, CollisionOffset, Seat, SnapshotCar, VehicleId } from '../net/protocol'
import { CONFIG } from './config'
import type { Motion } from './localCar'
import { DEFAULT_VEHICLE_ID } from './vehicles'

const INTERPOLATION_DELAY_MS = 100
const MAX_EXTRAPOLATION_MS = 100
const MAX_BUFFER = 12
const STALE_AFTER_MS = 1800

type Sample = SnapshotCar & { time: number; frame: number }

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

  get hasPose(): boolean { return this.samples.length > 0 }

  isStale(nowMs: number): boolean {
    return this.lastReceivedAt > 0 && nowMs - this.lastReceivedAt > STALE_AFTER_MS
  }

  /** Holds the car still at a spawn and forgets older poses. */
  place(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, yaw, vx: 0, vz: 0, steer: 0, throttle: 0, brake: 0, driftStrength: 0, drifting: false, boosting: false, vehicle: DEFAULT_VEHICLE_ID, seat: null, lastFrame: -1, lastReceivedAt: 0, yawInitialized: false, smoothedYaw: yaw, collisionYawVelocity: 0, collisionYawOffset: 0 })
    this.samples.length = 0
  }

  applyImpact(separation: CollisionOffset, impulse: CollisionImpulse): void {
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
  }

  /** Accepts only new server frames. Offset is server epoch minus this client's epoch, in ms. */
  push(pose: SnapshotCar, frame: number, serverTimeMs: number, serverClockOffsetMs: number, receivedAtMs: number): void {
    if (frame <= this.lastFrame) return
    const time = (serverTimeMs - serverClockOffsetMs) / 1000
    const previous = this.samples[this.samples.length - 1]
    if (previous && Math.hypot(pose.x - previous.x, pose.z - previous.z) > CONFIG.net.snapDistance * 3) this.samples.length = 0
    const sample: Sample = { ...pose, time, frame }
    this.samples.push(sample)
    if (this.samples.length > MAX_BUFFER) this.samples.splice(0, this.samples.length - MAX_BUFFER)
    this.lastFrame = frame
    this.lastReceivedAt = receivedAtMs
    this.seat = pose.seat
    this.vehicle = pose.vehicle
    this.boosting = pose.boosting
  }

  /** Interpolates by server timestamp. Frame delta is clamped after tab stalls. */
  update(nowMs: number, seconds: number): void {
    if (this.samples.length === 0) return
    const dt = Math.min(Math.max(seconds, 0), 0.05)
    const targetTime = (nowMs - INTERPOLATION_DELAY_MS) / 1000
    while (this.samples.length > 2 && this.samples[1].time <= targetTime) this.samples.shift()
    const first = this.samples[0]
    const second = this.samples[1]
    let x: number, z: number, yaw: number, vx: number, vz: number
    let steer: number, throttle: number, brake: number, driftStrength: number
    let drifting: boolean, boosting: boolean, vehicle: VehicleId
    if (!second || targetTime <= first.time) {
      const ahead = Math.min(MAX_EXTRAPOLATION_MS, Math.max(0, (targetTime - first.time) * 1000)) / 1000
      x = first.x + first.vx * ahead
      z = first.z + first.vz * ahead
      yaw = first.yaw; vx = first.vx; vz = first.vz
      steer = first.steer; throttle = first.throttle; brake = first.brake
      drifting = first.drifting; boosting = first.boosting; vehicle = first.vehicle
      driftStrength = drifting ? 0.65 : 0
    } else {
      const span = Math.max(1e-4, second.time - first.time)
      const t = Math.max(0, Math.min(1, (targetTime - first.time) / span))
      x = first.x + (second.x - first.x) * t
      z = first.z + (second.z - first.z) * t
      yaw = first.yaw + angleDelta(first.yaw, second.yaw) * t
      vx = first.vx + (second.vx - first.vx) * t
      vz = first.vz + (second.vz - first.vz) * t
      steer = first.steer + (second.steer - first.steer) * t
      throttle = first.throttle + (second.throttle - first.throttle) * t
      brake = first.brake + (second.brake - first.brake) * t
      drifting = t < 0.5 ? first.drifting : second.drifting
      boosting = t < 0.5 ? first.boosting : second.boosting
      vehicle = t < 0.5 ? first.vehicle : second.vehicle
      driftStrength = drifting ? 0.65 : 0
    }
    this.x = x; this.z = z; this.vx = vx; this.vz = vz
    this.steer = steer; this.throttle = throttle; this.brake = brake; this.driftStrength = driftStrength
    this.drifting = drifting; this.boosting = boosting; this.vehicle = vehicle
    if (!this.yawInitialized) { this.smoothedYaw = yaw; this.yawInitialized = true }
    else this.smoothedYaw += angleDelta(this.smoothedYaw, yaw) * (1 - Math.exp(-dt / Math.max(CONFIG.net.yawSmoothTime, 1e-3)))
    this.collisionYawOffset += this.collisionYawVelocity * dt
    this.collisionYawVelocity *= Math.exp(-dt * 9)
    this.collisionYawOffset *= Math.exp(-dt * 5)
    this.yaw = this.smoothedYaw + this.collisionYawOffset
  }
}
