import type { CarRules } from '../net/protocol'
import { GUARDRAIL_OFFSET, type Track } from './track'

/** A car pose on the track plane. Yaw 0 points toward +Z. */
export type Motion = { x: number; z: number; yaw: number; vx: number; vz: number }

export type CarInput = { throttle: number; brake: number; steer: number; handbrake: boolean; handbrakeStrength: number; boost: boolean; brakeLightOverride?: boolean; /** 키보드처럼 0과 1만 있는 조향. 램프로 부드럽게 만든다. */ digitalSteer?: boolean }
export const IDLE_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, handbrakeStrength: 0, boost: false }

/** Longest step the own car takes at once, so a resumed tab does not jump. */
const MAX_STEP = 0.05
const MAX_SUBSTEP = 1 / 120
/** 가장 깊은 드리프트에서 1초에 차는 게이지. 얕으면 세기의 1.5제곱만큼 줄어든다. */
const DRIFT_CHARGE_RATE = 2
/** 차 머리가 나아가는 방향에서 꺾이는 최대 각도(라디안). 살짝 누르면 앞, 끝까지 누르면 뒤 값이다. */
const DRIFT_ANGLE = [0.18, 0.84] as const
/** 최대 각도를 넘으면 이 폭 안에서 회전이 멎어, 오래 눌러도 차가 돌아 버리지 않는다. */
const DRIFT_ANGLE_FADE = 0.15
const MIN_DRIFT_RELEASE_CHARGE = 0.08
export const MAX_BOOST_SLOTS = 3
const BOOST_DURATION = 2
export const LAUNCH_BOOST_DURATION = 3

/**
 * The player's own car. This client owns its movement: input acts immediately, the car slides on
 * its own tyres, and the result is published as a `pose`. Every client runs the same maths with the
 * numbers in `welcome.rules.car`, so both cars follow one set of rules.
 *
 * The model keeps velocity in world space. Steering turns the chassis; the velocity keeps its
 * direction until the tyres pull it back in line, which is where the drift comes from. The
 * handbrake lowers that grip.
 */
export class OwnCar implements Motion {
  x = 0
  z = 0
  yaw = 0
  vx = 0
  vz = 0
  yawVelocity = 0
  /** Forward speed in m/s (negative in reverse). */
  forward = 0
  /** Lateral speed in m/s, for the HUD and the tyre smoke. */
  lateral = 0
  /** Distance driven since the race started, in metres. */
  distance = 0
  /** Charge accumulated during the current drift. */
  driftCharge = 0
  /** Progress toward the next stored boost slot. */
  boostCharge = 0
  boostSlots = 0
  boostRemaining = 0
  drifting = false
  driftStrength = 0
  private boostWasHeld = false
  /** 직전 고정 스텝의 자세. 60Hz보다 빠른 화면에서 두 스텝 사이를 보간할 때 쓴다. */
  private previous = { x: 0, z: 0, yaw: 0 }

  /** 고정 스텝마다 물리를 계산하기 전에 부른다. 멈춘 스텝에서도 불러야 이전 위치로 되돌아가지 않는다. */
  capture(): void {
    this.previous.x = this.x
    this.previous.z = this.z
    this.previous.yaw = this.yaw
  }

  /** 직전 스텝과 현재 스텝 사이의 화면용 자세. alpha 1이 현재 스텝이다. */
  renderPose(alpha: number): { x: number; z: number; yaw: number } {
    const { x, z, yaw } = this.previous
    return { x: x + (this.x - x) * alpha, z: z + (this.z - z) * alpha, yaw: yaw + (this.yaw - yaw) * alpha }
  }

  place(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, vx: 0, vz: 0, yaw, yawVelocity: 0, forward: 0, lateral: 0, driftCharge: 0, boostCharge: 0, boostSlots: 0, boostRemaining: 0, drifting: false, driftStrength: 0, boostWasHeld: false })
    this.capture()
  }

  /** Applies a server-approved position correction and collision impulse. */
  applyImpact(separation: { x: number; z: number }, impulse: { vx: number; vz: number; yaw: number }): void {
    this.x += separation.x; this.z += separation.z; this.vx += impulse.vx; this.vz += impulse.vz;
    this.yawVelocity = Math.max(-3, Math.min(3, this.yawVelocity + impulse.yaw))
    this.forward = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
    this.lateral = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
  }

  /** Puts the car back on the centreline at the nearest point, facing along the track. */
  reset(track: Track, preferredPathId = track.id): void {
    const near = track.nearest(this.x, this.z, preferredPathId)
    this.place(near.cx, near.cz, Math.atan2(near.tx, near.tz))
  }

  /** A clean start boost: it uses the existing effect without spending a drift-earned slot. */
  activateLaunchBoost(): void {
    this.boostRemaining = Math.max(this.boostRemaining, LAUNCH_BOOST_DURATION)
  }

  /**
   * Advances one fixed step. Returns the outward speed lost to a wall (0 when there was no hit),
   * so the caller can shake the camera and play a scrape.
   */
  step(seconds: number, input: CarInput, track: Track, rules: CarRules & { driftCharge?: number }, preferredPathId?: string): number {
    const dt = Math.min(Math.max(seconds, 0), MAX_STEP)
    if (dt <= 0) return 0
    const count = Math.max(1, Math.ceil(dt / MAX_SUBSTEP))
    const substep = dt / count
    let wall = 0
    for (let i = 0; i < count; i += 1) wall = Math.max(wall, this.stepSubstep(substep, input, track, rules, preferredPathId))
    return wall
  }

  private stepSubstep(dt: number, input: CarInput, track: Track, rules: CarRules & { driftCharge?: number }, preferredPathId?: string): number {
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    let vf = this.vx * sin + this.vz * cos
    let vr = this.vx * cos - this.vz * sin

    if (input.throttle > 0) {
      // Power tapers off as the car approaches its top speed.
      const headroom = Math.max(0, 1 - Math.max(0, vf) / rules.maxSpeed)
      vf += rules.accel * input.throttle * (0.25 + 0.75 * headroom) * dt
    }
    if (input.brake > 0) {
      if (vf > 0.2) vf = Math.max(0, vf - rules.brake * input.brake * dt)
      else vf = Math.max(-rules.maxReverse, vf - rules.reverseAccel * input.brake * dt)
    }
    vf -= vf * rules.drag * dt
    if (input.throttle <= 0 && input.brake <= 0) {
      const drop = rules.rolling * dt
      vf = Math.abs(vf) <= drop ? 0 : vf - Math.sign(vf) * drop
    }
    // Gravity opposes climbs and assists descents; online/default tracks remain flat.
    vf -= track.nearest(this.x, this.z, preferredPathId).grade * 9.81 * dt
    // Drift turn, grip loss and charge all scale continuously with how firmly the brake is held.
    const wasDrifting = this.drifting
    const handbrakeStrength = input.handbrake ? Math.max(0, Math.min(1, input.handbrakeStrength)) : 0
    this.drifting = handbrakeStrength > 0.04 && Math.abs(input.steer) > 0.12 && Math.abs(vf) > 7
    this.driftStrength = this.drifting ? handbrakeStrength : 0
    if (this.drifting) {
      this.driftCharge = Math.min(1, this.driftCharge + dt * DRIFT_CHARGE_RATE * (rules.driftCharge ?? 1) * this.driftStrength ** 1.5)
    } else {
      if (wasDrifting && this.driftCharge >= MIN_DRIFT_RELEASE_CHARGE) {
        if (this.boostSlots < MAX_BOOST_SLOTS) {
          this.boostCharge += this.driftCharge
          while (this.boostCharge >= 1 && this.boostSlots < MAX_BOOST_SLOTS) {
            this.boostCharge -= 1
            this.boostSlots += 1
          }
          if (this.boostSlots >= MAX_BOOST_SLOTS) this.boostCharge = 0
        }
        this.driftCharge = 0
      } else {
        this.driftCharge = Math.max(0, this.driftCharge - dt * 2.5)
      }
    }
    // One fresh press spends one stored item; holding the key cannot consume the next slot.
    const boostPressed = input.boost && !this.boostWasHeld
    if (boostPressed && this.boostSlots > 0 && this.boostRemaining <= 0) {
      this.boostSlots -= 1
      this.boostRemaining = BOOST_DURATION
    }
    this.boostWasHeld = input.boost
    const boostActive = this.boostRemaining > 0
    if (boostActive) {
      vf += 22 * dt
      this.boostRemaining = Math.max(0, this.boostRemaining - dt)
    }
    // A discrete turbo may exceed the normal cap, but cannot retrigger while its button is held.
    const maxForward = rules.maxSpeed * (boostActive ? 1.24 : 1)
    vf = Math.min(maxForward, Math.max(-rules.maxReverse, vf))

    // Back to world velocity, then steer the chassis.
    this.vx = sin * vf + cos * vr
    this.vz = cos * vf - sin * vr

    const speed = Math.abs(vf)
    // Full steering above 9 m/s, gentler at top speed so high-speed corners need braking.
    const authority = Math.min(1, speed / 9) * (1 - 0.34 * Math.min(1, speed / rules.maxSpeed))
    let turn = rules.turnRate * (this.drifting ? 1 + (rules.driftTurn - 1) * this.driftStrength : 1)
    if (this.drifting && vf > 0) {
      const angle = Math.atan2(vr, vf) * Math.sign(input.steer)
      const limit = DRIFT_ANGLE[0] + (DRIFT_ANGLE[1] - DRIFT_ANGLE[0]) * this.driftStrength
      turn *= Math.max(0, Math.min(1, 1 - (angle - limit) / DRIFT_ANGLE_FADE))
    }
    // With local +Z forward, a Three.js camera behind the car sees positive world-X on screen-left.
    // Keep positive input as the player's screen-right intent by turning yaw in the opposite sign.
    this.yaw -= input.steer * turn * authority * (vf < -0.2 ? -1 : 1) * dt
    this.yaw += this.yawVelocity * dt
    this.yawVelocity *= Math.exp(-dt * 8)

    // New heading: keep the world velocity, then let the tyres remove the sideways part.
    const nsin = Math.sin(this.yaw)
    const ncos = Math.cos(this.yaw)
    vf = this.vx * nsin + this.vz * ncos
    vr = this.vx * ncos - this.vz * nsin
    const grip = rules.grip + (rules.driftGrip - rules.grip) * this.driftStrength
    vr *= Math.exp(-grip * dt)
    this.vx = nsin * vf + ncos * vr
    this.vz = ncos * vf - nsin * vr
    this.forward = vf
    this.lateral = vr

    this.x += this.vx * dt
    this.z += this.vz * dt
    this.distance += Math.hypot(this.vx, this.vz) * dt

    return this.collide(track, rules, preferredPathId)
  }

  /** Keeps the car inside the visible guardrails, leaving the kerb and runoff driveable. */
  private collide(track: Track, rules: CarRules, preferredPathId?: string): number {
    const near = track.nearest(this.x, this.z, preferredPathId)
    const limit = Math.max(0.5, near.halfWidth + GUARDRAIL_OFFSET - rules.carRadius)
    const overshoot = Math.abs(near.lateral) - limit
    if (overshoot <= 0) return 0
    const side = Math.sign(near.lateral) || 1
    this.x = near.cx + near.rx * side * limit
    this.z = near.cz + near.rz * side * limit
    const outward = (this.vx * near.rx + this.vz * near.rz) * side
    if (outward > 0) {
      // Remove the outward component, add a small bounce, and scrub speed along the wall.
      this.vx -= near.rx * side * outward * 1.25
      this.vz -= near.rz * side * outward * 1.25
      this.vx *= 0.94
      this.vz *= 0.94
    }
    return Math.max(0, outward)
  }
}

/** Speed in km/h from a velocity vector. */
export function speedKmh(vx: number, vz: number): number {
  return Math.hypot(vx, vz) * 3.6
}
