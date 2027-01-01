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
/** 부스터 중 가장 깊은 드리프트에서 더해지는 회전 배율과 접지력. 빨라진 만큼 바깥으로 밀려 벽에 박는 일을 막는다. */
const BOOST_DRIFT_TURN = 0.5
const BOOST_DRIFT_GRIP = 1.6
/** 드리프트가 이 세기를 넘은 적이 있으면 반대로 꺾어야 풀린다. 그보다 약하면 키를 놓는 순간 풀린다. */
const DRIFT_LOCK_STRENGTH = 0.5
/** 드리프트가 풀리기 전에 다시 건 것을 화면에 알려 주는 시간(초). */
const REDRIFT_SHOWN = 0.9
/** 가장 깊은 드리프트를 풀려면 반대로 끝까지 꺾고 있어야 하는 시간(초). 얕으면 그만큼 짧아진다. */
const DRIFT_COUNTER_SECONDS = 0.45
/** 이만큼은 반대로 꺾어야 푸는 것으로 본다. */
const COUNTER_DEAD = 0.08
/** 방향키를 놓아도 드리프트하던 쪽으로 차가 끌려가는 정도. */
const DRIFT_DRAG_STEER = 0.35
/** 반대로 꺾는 동안 차 머리가 돌아오는 정도. 작을수록 드리프트로 만든 방향이 남는다. */
const COUNTER_STEER = 0.55
/** 벽에 이보다 세게(m/s) 부딪히면 드리프트가 끊긴다. */
const DRIFT_BREAK_IMPACT = 5
const MIN_DRIFT_RELEASE_CHARGE = 0.08
export const MAX_BOOST_SLOTS = 3
const BOOST_DURATION = 2
const BOOST_ACCEL = 22
/** 부스터를 쓰는 동안의 최고 속도 배율. 어떤 힘을 받아도 이 속도를 넘지 못한다(server/verifyRun.mjs의 BOOST_SPEED와 같은 값). */
const BOOST_CAP = 1.24
/** 드리프트를 놓는 순간의 미니 터보. 모은 게이지가 `charge` 이상이면 그 시간만큼 밀어 준다. */
const MINI_TURBO = [{ charge: 0.9, seconds: 0.9 }, { charge: 0.45, seconds: 0.45 }] as const
const MINI_TURBO_ACCEL = 15
const MINI_TURBO_CAP = 1.1
/** 앞차 뒤에 바짝 붙었을 때 더해지는 가속(m/s²)과 최고 속도 배율. */
const DRAFT_ACCEL = 6
const DRAFT_CAP = 0.06
/** 최고 속도를 올려 주던 힘이 끝난 뒤 1초에 줄어드는 속도(m/s). 한순간에 뚝 떨어지지 않게 한다. */
const OVERSPEED_DROP = 13
/** 벽을 스칠 때마다 줄어드는 속도의 비율. 파고드는 속도에 비례하고, 세게 부딪혀도 이 값까지만 줄어든다. */
const WALL_SCRUB = 0.006
const WALL_SCRUB_MAX = 0.06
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
  /** 드리프트의 깊이(0~1). 깊게 걸렸으면 키를 놓아도 남아 있고, 반대로 꺾어야 줄어든다. */
  driftStrength = 0
  /** 드리프트하는 쪽. 오른쪽이 1, 왼쪽이 -1, 드리프트가 아니면 0. */
  driftSide = 0
  /** 반대로 꺾어야 풀리는 깊은 드리프트인지. */
  driftLocked = false
  /** 풀리기 전에 드리프트를 다시 걸었다고(투드립) 알려 줄 남은 시간(초). */
  redriftSeconds = 0
  private handbrakeWasHeld = false
  /** 미니 터보가 남은 시간(초). */
  turboRemaining = 0
  /** 앞차의 바람길을 타는 정도(0~1). 다른 차를 아는 쪽(game.ts)이 스텝마다 정해 준다. */
  draft = 0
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
    Object.assign(this, { x, z, vx: 0, vz: 0, yaw, yawVelocity: 0, forward: 0, lateral: 0, driftCharge: 0, boostCharge: 0, boostSlots: 0, boostRemaining: 0, turboRemaining: 0, draft: 0, drifting: false, driftStrength: 0, driftSide: 0, driftLocked: false, redriftSeconds: 0, handbrakeWasHeld: false, boostWasHeld: false })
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
  reset(track: Track, preferredPathId = track.id, speed = 0): void {
    const near = track.nearest(this.x, this.z, preferredPathId)
    // 모아 둔 부스터는 복귀해도 잃지 않는다. 쓰던 부스터와 미니 터보만 끝난다.
    const { boostSlots, boostCharge } = this
    this.place(near.cx, near.cz, Math.atan2(near.tx, near.tz))
    Object.assign(this, { boostSlots, boostCharge, vx: near.tx * speed, vz: near.tz * speed, forward: speed })
  }

  /** 반대로 꺾지 않고 드리프트를 끊는다. 모은 게이지는 남지만 미니 터보는 나가지 않는다. */
  releaseDrift(): void {
    if (!this.drifting) return
    this.drifting = false
    this.driftStrength = this.driftSide = 0
    this.driftLocked = false
    this.storeDriftCharge()
  }

  /** 드리프트로 모은 게이지만큼 미니 터보를 켠다. */
  private fireMiniTurbo(): void {
    this.turboRemaining = Math.max(this.turboRemaining, MINI_TURBO.find(level => this.driftCharge >= level.charge)?.seconds ?? 0)
  }

  /** 드리프트로 모은 게이지를 부스터 게이지로 옮긴다. */
  private storeDriftCharge(): void {
    if (this.driftCharge < MIN_DRIFT_RELEASE_CHARGE) return
    if (this.boostSlots < MAX_BOOST_SLOTS) {
      this.boostCharge += this.driftCharge
      while (this.boostCharge >= 1 && this.boostSlots < MAX_BOOST_SLOTS) {
        this.boostCharge -= 1
        this.boostSlots += 1
      }
      if (this.boostSlots >= MAX_BOOST_SLOTS) this.boostCharge = 0
    }
    this.driftCharge = 0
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
    const pressed = handbrakeStrength > 0.04 && !this.handbrakeWasHeld
    this.handbrakeWasHeld = handbrakeStrength > 0.04
    this.redriftSeconds = Math.max(0, this.redriftSeconds - dt)
    if (wasDrifting && pressed && vf > 7) {
      // 투드립: 차체가 돌아오기 전에 키를 다시 누르면 남은 미끄러짐에서 바로 이어 간다. 모은 것은 지금 받고 게이지는 새로 모은다.
      this.fireMiniTurbo()
      this.storeDriftCharge()
      this.redriftSeconds = REDRIFT_SHOWN
      if (input.steer * this.driftSide < -0.12) {
        this.driftSide = Math.sign(input.steer)
        this.driftStrength = handbrakeStrength
        this.driftLocked = false
      }
    }
    const counter = Math.max(0, -input.steer * this.driftSide)
    if (!wasDrifting) {
      if (handbrakeStrength > 0.04 && Math.abs(input.steer) > 0.12 && vf > 7) {
        this.driftSide = Math.sign(input.steer)
        this.driftStrength = handbrakeStrength
      }
    } else if (counter > COUNTER_DEAD) this.driftStrength -= counter * dt / DRIFT_COUNTER_SECONDS
    else if (handbrakeStrength > 0 || this.driftLocked) this.driftStrength = Math.max(this.driftStrength, handbrakeStrength)
    else this.driftStrength = 0
    if (this.driftStrength >= DRIFT_LOCK_STRENGTH) this.driftLocked = true
    this.drifting = this.driftSide !== 0 && this.driftStrength > 0 && vf > 7
    if (!this.drifting) {
      this.driftStrength = this.driftSide = 0
      this.driftLocked = false
    }
    if (this.drifting) {
      // 키를 놓은 뒤에는 미끄러지기만 하고 게이지는 더 차지 않는다.
      if (handbrakeStrength > 0 && counter <= COUNTER_DEAD) this.driftCharge = Math.min(1, this.driftCharge + dt * DRIFT_CHARGE_RATE * (rules.driftCharge ?? 1) * this.driftStrength ** 1.5)
    } else {
      if (wasDrifting && vf > 7) this.fireMiniTurbo()
      if (wasDrifting && this.driftCharge >= MIN_DRIFT_RELEASE_CHARGE) {
        this.storeDriftCharge()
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
    // 힘은 겹쳐 더하지 않는다. 부스터가 가장 세고, 그보다 약한 힘은 부스터가 없을 때만 민다.
    const turboActive = this.turboRemaining > 0
    if (boostActive) {
      vf += BOOST_ACCEL * dt
      this.boostRemaining = Math.max(0, this.boostRemaining - dt)
    } else if (vf > 0) vf += ((turboActive ? MINI_TURBO_ACCEL : 0) + (input.throttle > 0 ? DRAFT_ACCEL * this.draft : 0)) * dt
    this.turboRemaining = Math.max(0, this.turboRemaining - dt)
    // A discrete turbo may exceed the normal cap, but cannot retrigger while its button is held.
    const maxForward = rules.maxSpeed * (boostActive ? BOOST_CAP : (turboActive ? MINI_TURBO_CAP : 1) + DRAFT_CAP * this.draft)
    if (vf > maxForward) vf = Math.min(rules.maxSpeed * BOOST_CAP, Math.max(maxForward, vf - OVERSPEED_DROP * dt))
    vf = Math.max(-rules.maxReverse, vf)

    // Back to world velocity, then steer the chassis.
    this.vx = sin * vf + cos * vr
    this.vz = cos * vf - sin * vr

    const speed = Math.abs(vf)
    // Full steering above 9 m/s, gentler at top speed so high-speed corners need braking.
    const authority = Math.min(1, speed / 9) * (1 - 0.34 * Math.min(1, speed / rules.maxSpeed))
    let turn = rules.turnRate * (this.drifting ? 1 + (rules.driftTurn - 1) * this.driftStrength : 1)
    // 부스터가 막 끝나 아직 최고 속도보다 빠를 때도 넘친 만큼 도와준다.
    const boostDrift = this.driftStrength * (boostActive ? 1 : Math.max(0, Math.min(1, (vf / rules.maxSpeed - 1) / (BOOST_CAP - 1))))
    turn *= 1 + BOOST_DRIFT_TURN * boostDrift
    let steer = input.steer
    if (this.drifting && vf > 0) {
      const into = steer * this.driftSide
      steer = this.driftSide * (into < -COUNTER_DEAD ? into * COUNTER_STEER : Math.max(DRIFT_DRAG_STEER, into))
      const angle = Math.atan2(vr, vf) * Math.sign(steer)
      const limit = DRIFT_ANGLE[0] + (DRIFT_ANGLE[1] - DRIFT_ANGLE[0]) * this.driftStrength
      turn *= Math.max(0, Math.min(1, 1 - (angle - limit) / DRIFT_ANGLE_FADE))
    }
    // With local +Z forward, a Three.js camera behind the car sees positive world-X on screen-left.
    // Keep positive input as the player's screen-right intent by turning yaw in the opposite sign.
    this.yaw -= steer * turn * authority * (vf < -0.2 ? -1 : 1) * dt
    this.yaw += this.yawVelocity * dt
    this.yawVelocity *= Math.exp(-dt * 8)

    // New heading: keep the world velocity, then let the tyres remove the sideways part.
    const nsin = Math.sin(this.yaw)
    const ncos = Math.cos(this.yaw)
    vf = this.vx * nsin + this.vz * ncos
    vr = this.vx * ncos - this.vz * nsin
    const grip = rules.grip + (rules.driftGrip - rules.grip) * this.driftStrength + BOOST_DRIFT_GRIP * boostDrift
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
    if (outward > DRIFT_BREAK_IMPACT) this.releaseDrift()
    if (outward > 0) {
      // Remove the outward component, add a small bounce, and scrub speed along the wall.
      this.vx -= near.rx * side * outward * 1.25
      this.vz -= near.rz * side * outward * 1.25
      const keep = 1 - Math.min(WALL_SCRUB_MAX, outward * WALL_SCRUB)
      this.vx *= keep
      this.vz *= keep
    }
    return Math.max(0, outward)
  }
}

/** Speed in km/h from a velocity vector. */
export function speedKmh(vx: number, vz: number): number {
  return Math.hypot(vx, vz) * 3.6
}
