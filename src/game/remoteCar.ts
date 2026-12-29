import type { Pose, VehicleId } from '../net/protocol'
import { CONFIG } from './config'
import type { Motion } from './localCar'
import { DEFAULT_VEHICLE_ID } from './vehicles'

/** Shortest signed angle from `from` to `to`, in radians. */
export function angleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

/**
 * A car another client owns, drawn in present time so the own car meets it where it appears.
 *
 * The estimate projects the last relayed pose forward by its age: the sender's latency, this
 * client's latency and the time since receipt, capped at `net.maxLead`. A new pose moves the
 * estimate at once; the drawn car keeps its place and carries the jump as an offset that fades over
 * `net.smoothTime`. A jump larger than `net.snapDistance` is applied at once, so a correction does
 * not slide the car across the track. Heading is smoothed toward the reported yaw on the shortest
 * arc.
 */
export class RemoteCar implements Motion {
  x = 0
  z = 0
  yaw = 0
  vx = 0
  vz = 0
  boosting = false
  vehicle: VehicleId = DEFAULT_VEHICLE_ID
  private last: (Motion & { at: number; lead: number; seq: number }) | null = null
  private offsetX = 0
  private offsetZ = 0

  /** Holds the car still at a spawn and forgets older poses. */
  place(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, yaw, vx: 0, vz: 0, boosting: false, offsetX: 0, offsetZ: 0 })
    this.last = null
  }

  applyImpact(delta: { dx: number; dz: number; dvx: number; dvz: number }): void {
    this.x += delta.dx; this.z += delta.dz; this.vx += delta.dvx; this.vz += delta.dvz;
    if (this.last) { this.last.x += delta.dx; this.last.z += delta.dz; this.last.vx += delta.dvx; this.last.vz += delta.dvz; }
  }

  /** Accepts a pose in order. `latency` is this client's one-way latency in seconds; `now` in seconds. */
  push(pose: Pose, latency: number, now: number): void {
    const previous = this.last
    if (previous && pose.seq <= previous.seq) return
    this.boosting = pose.boosting ?? false
    this.vehicle = pose.vehicle ?? DEFAULT_VEHICLE_ID
    const shown = previous ? this.estimate(previous, now) : { x: this.x, z: this.z }
    const shownX = shown.x + (previous ? this.offsetX : 0)
    const shownZ = shown.z + (previous ? this.offsetZ : 0)
    this.last = { x: pose.x, z: pose.z, yaw: pose.yaw, vx: pose.vx, vz: pose.vz, at: now, lead: pose.lat / 1000 + latency, seq: pose.seq }
    const target = this.estimate(this.last, now)
    this.offsetX = shownX - target.x
    this.offsetZ = shownZ - target.z
    if (Math.hypot(this.offsetX, this.offsetZ) > CONFIG.net.snapDistance) this.offsetX = this.offsetZ = 0
  }

  update(now: number, seconds: number): void {
    const last = this.last
    if (!last) return
    const dt = Math.max(seconds, 0)
    const keep = Math.exp(-dt / Math.max(CONFIG.net.smoothTime, 1e-3))
    this.offsetX *= keep
    this.offsetZ *= keep
    const target = this.estimate(last, now)
    this.x = target.x + this.offsetX
    this.z = target.z + this.offsetZ
    this.vx = last.vx
    this.vz = last.vz
    // Cars change heading continuously; a short blend keeps the body from snapping.
    const k = 1 - Math.exp(-dt / Math.max(CONFIG.net.yawSmoothTime, 1e-3))
    this.yaw += angleDelta(this.yaw, last.yaw) * k
  }

  private estimate(last: Motion & { at: number; lead: number }, now: number): { x: number; z: number } {
    const lead = Math.min(last.lead + now - last.at, CONFIG.net.maxLead)
    return { x: last.x + last.vx * lead, z: last.z + last.vz * lead }
  }
}
