import type { CarRules } from '../net/protocol'
import { Airtime } from './airtime'
import { GUARDRAIL_OFFSET, type Track, type TrackNearest, type TrackShortcut } from './track'

/** A car pose on the track plane. Yaw 0 points toward +Z. */
export type Motion = { x: number; z: number; yaw: number; vx: number; vz: number }

export type CarInput = { throttle: number; brake: number; steer: number; handbrake: boolean; handbrakeStrength: number; boost: boolean; brakeLightOverride?: boolean; /** 키보드처럼 0과 1만 있는 조향. 램프로 부드럽게 만든다. */ digitalSteer?: boolean; /** 램프를 거치기 전의 조향. 방향키를 톡톡 치는 것을 읽는다. 없으면 `steer`를 쓴다. */ steerIntent?: number; /** 가속이 자동이라 다시 누를 수 없을 때. 순간 부스터가 저절로 나간다. */ autoInstant?: boolean }
export const IDLE_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, handbrakeStrength: 0, boost: false }

/** 드리프트 세기를 0(가장 얕음)에서 1(가장 깊음)로 바꾼 깊이. */
const depthOf = (strength: number): number => Math.max(0, Math.min(1, (strength - DRIFT_LIGHT) / (1 - DRIFT_LIGHT)))

/** 누르고 있는 방향. 왼쪽 -1, 오른쪽 1, 안 누르면 0. */
const intentOf = ({ steer, steerIntent = steer }: CarInput): number => (Math.abs(steerIntent) > 0.45 ? Math.sign(steerIntent) : 0)

/** Longest step the own car takes at once, so a resumed tab does not jump. */
const MAX_STEP = 0.05
const MAX_SUBSTEP = 1 / 120
/** 드리프트하거나 끌리는 동안 1초에 차는 게이지. 얕으면 앞, 깊으면 뒤 값이다. 부스터 중에는 더 빨리 차서 짧은 드리프트 한 번에 하나가 모인다. */
const DRIFT_CHARGE_RATE = [0.65, 1.15] as const
const BOOST_CHARGE = 1.8
/** 차 머리가 나아가는 방향에서 꺾이는 각도(라디안). 살짝 누르면 앞, 끝까지 누르면 뒤 값이다. */
const DRIFT_ANGLE = [0.2, 0.8] as const
/** 세기에 따라 각도가 깊어지는 곡선. 1에 가까울수록 처음부터 끝까지 고르게 깊어진다. */
const DRIFT_ANGLE_CURVE = 1.1
/** 드리프트하는 동안 나아가는 방향이 휘는 빠르기(rad/s). 얕으면 앞, 깊으면 뒤 값이다. 각도와 따로 정해야 오래 눌러도 어느 순간 확 꺾이지 않는다. */
const DRIFT_PATH = [1.25, 2.25] as const
/** 위의 빠르기를 내는 접지력(1/s)의 아래쪽 한계. */
const DRIFT_GRIP_MIN = 1.6
/** 위의 빠르기를 잰 기준 차(kart)의 driftGrip. 이보다 잘 미끄러지는 차는 조금 덜 휜다. */
const DRIFT_GRIP_BASE = 2
/** 깊을수록 줄어드는 가속의 비율. */
const DRIFT_DRAG = 0.6
/** 가장 얕은 드리프트의 세기. 키를 누른 순간의 값이다(src/engine/input.ts의 DRIFT_TAP_STRENGTH). */
const DRIFT_LIGHT = 0.25
/** 차 머리가 정해진 각도를 따라가는 빠르기(1/s)와, 비스듬해지는 속도의 상한(rad/s). 뒤의 값은 반대쪽으로 넘길 때 쓴다. */
const DRIFT_FOLLOW = 5
const DRIFT_SWING = [1.2, 2.6] as const
/** 드리프트를 새로 걸면 회전이 이 시간(초)에 걸쳐 서서히 붙는다. 첫 순간에는 보통 조향의 이 비율만큼 돈다. 너무 작으면 둔하고(0.65), 1이면 예민하게 느껴졌다. */
const DRIFT_ONSET = 0.4
const DRIFT_ONSET_TURN = 0.85
/** 각도가 다 찼을 때 보통 조향이 이 폭(라디안) 안에서 멎는다. */
const DRIFT_FADE = 0.12
/** 위 각도의 기준이 되는 `turnRate * driftTurn`. 이보다 큰 차는 더 비스듬해진다. */
const DRIFT_TURN_BASE = 3.6
/** 부스터 중에 더 휘는 비율. 빨라진 만큼 바깥으로 밀려 벽에 박는 일을 막는다. */
const BOOST_PATH = 0.28
/** 드리프트가 풀린 뒤 차체가 아직 돌아오는 동안 다시 걸어 이어 갈 수 있는 시간(초). 늦을수록 남은 깊이가 줄어든다. */
const REDRIFT_WINDOW = 0.5
/** 이어 간 드리프트에서 게이지가 더 차는 배율. 얕게 여러 번 이어도 게이지가 모인다. */
const LINK_CHARGE = 1.25
/** 다시 건 것을 화면에 알려 주는 시간(초). */
const REDRIFT_SHOWN = 0.9
const MIN_DRIFT_RELEASE_CHARGE = 0.08
export const MAX_BOOST_SLOTS = 2
export const BOOST_DURATION = 3.5
/** 드리프트를 하지 않아도 달리는 동안 1초에 차는 게이지. 약 25초에 부스터 하나다. */
const PASSIVE_CHARGE_RATE = 0.04
const BOOST_ACCEL = 22
/** 부스터를 쓰는 동안의 최고 속도 배율. 어떤 힘을 받아도 이 속도를 넘지 못한다(server/verifyRun.mjs의 BOOST_SPEED와 같은 값). */
const BOOST_CAP = 1.24
/** 순간 부스터. 드리프트가 풀린 직후 가속 키를 다시 누르면 나간다. 그 드리프트로 모은 게이지가 `charge` 이상이어야 한다. */
const INSTANT_BOOST = [{ charge: 0.7, seconds: 0.8 }, { charge: 0.28, seconds: 0.5 }] as const
/** 드리프트가 풀린 뒤 이 시간(초) 안에 눌러야 한다. 풀리기 직전에 누른 것도 조금은 받아 준다. */
const INSTANT_WINDOW = 0.7
const INSTANT_EARLY = 0.15
const INSTANT_ACCEL = 18
const INSTANT_CAP = 1.12
/** 미끄러지며 잃는 속도 중 되살리는 비율. 커팅을 하면 거의 잃지 않는다. */
const DRIFT_KEEP = [0.8, 0.65] as const
const CUT_KEEP = 0.95
/** 커팅: 드리프트가 풀린 직후 반대로 꺾으면 접지력이 더 빨리 돌아온다. 하지 않아도 저절로 풀린다. */
const CUT_GRIP = 4
/** 이보다 얕은 드리프트는 커팅했다고 알리지 않는다. */
const CUT_STRENGTH = 0.45
const CUT_SHOWN = 0.7
/** 끌림: 드리프트 키를 놓아도 차가 이 시간(초)만큼 저절로 더 끌린다. 얕으면 앞, 깊으면 뒤 값이다. */
const DRAG_SECONDS = [0.55, 0.75] as const
/** 끌리는 동안 지키는 최소 세기와, 키를 누를 때에 비해 휘는 정도. */
const DRAG_STRENGTH = 0.42
const DRAG_PATH = 0.6
/** 끌리는 동안 지키는 최소 각도(라디안). 드리프트가 끊긴 순간에도 차체가 정면을 보지 않아 바로 이어 갈 수 있다. */
const DRAG_ANGLE = 0.4
/** 끌림이 끝나 갈 때 이 시간(초)에 걸쳐 차체가 돌아온다. */
const DRAG_FADE = 0.25
/** 반대키로 끊는 동안 휘는 정도. */
const BREAK_PATH = 0.3
/** 끌리는 동안 반대 방향키를 누르면 1초에 이만큼 얕아지고, 아래 세기가 되면 끊긴다. 얕은 드리프트일수록 바로 끊긴다. */
const BREAK_RATE = 3
const BREAK_STRENGTH = 0.12
/** 톡톡이: 끌리는 동안 코너 쪽 방향키를 톡톡 치면, 칠 때마다 이 시간(초)만큼 더 끌린다. 치지 않으면 저절로 풀린다. */
const TAP_SECONDS = 0.34
/** 칠 때마다 남는 깊이의 비율. 이보다 얕아지면 더 끌리지 않는다. */
const TAP_KEEP = 0.85
const TAP_MIN_STRENGTH = 0.25
/** 끌리는 동안 지키는 속도. */
const TAP_SPEED_KEEP = 0.9
/** 숏드리프트: 드리프트 키를 이 시간(초) 안에 놓으면 차가 머리를 돌린 쪽으로 바로 자리를 옮긴다. 게이지도 조금 찬다. */
const SHORT_DRIFT_SECONDS = 0.14
const SHORT_SETTLE_SECONDS = 0.3
const SHORT_GRIP = 9
/** 짧게 끊은 쪽으로 머리를 조금 더 돌려 주는 회전 속도(rad/s). 부드럽게 사라진다. */
const SHORT_TURN = 1.4
const SHORT_CHARGE = 0.05
/** 톡톡이, 숏드리프트, 두개 먹기를 화면에 알려 주는 시간(초). */
const TECHNIQUE_SHOWN = 0.7
/** 점프대를 떠나는 순간 부스터가 켜져 있고(막 끝난 것도 조금 봐준다) 이 속도(m/s)를 넘어야 틈을 건넌다. */
const JUMP_BOOST_GRACE = 0.25
const JUMP_MIN_SPEED = 28
const FALL_GRAVITY = 26
/** 틈의 바닥에 떨어지고 나서 복귀할 때까지의 시간(초). */
const FALL_REST = 0.4
/** 본선 점프대에서 떠 있는 동안 차 머리를 돌릴 수 있는 빠르기(rad/s). 나아가는 방향은 내려앉아야 바뀐다. */
const AIR_TURN = 0.5
/** 오르막과 내리막에서 속도가 줄고 느는 정도(m/s²). 언덕이 느껴지게 실제 중력보다 크게 둔다. */
const SLOPE_GRAVITY = 15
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
  driftStrength = 0
  /** 드리프트가 풀리자마자 다시 걸었다고(투드립) 알려 줄 남은 시간(초). */
  redriftSeconds = 0
  /** 끊기지 않고 이어 간 드리프트의 수. 두 번부터 링크 드리프트다. */
  links = 0
  /** 방금 끝난 드리프트. `side`는 오른쪽이 1이고, `left`는 이어 갈 수 있는 남은 시간(초)이다. */
  private lastDrift = { side: 0, strength: 0, left: 0 }
  /** 투드립으로 이어받은 깊이. 키를 누르는 동안 이보다 얕아지지 않는다. */
  private carriedStrength = 0
  private handbrakeWasHeld = false
  /** 누른 드리프트 키로 아직 드리프트를 걸 수 있는지. 반대키로 끊은 뒤에는 키를 새로 눌러야 한다. */
  private armed = false
  /** 정면을 보지 않고 이어 간 드리프트로 모은 부스터의 수. 두 개가 되면 두개 먹기다. */
  private chainSlots = 0
  /** 드리프트를 건 뒤 회전이 얼마나 붙었는지(0~1). 투드립은 처음부터 1이다. */
  private onset = 1
  /** 커팅했다고 알려 줄 남은 시간(초). */
  cutSeconds = 0
  /** 지금 가속 키를 다시 누르면 나갈 순간 부스터의 길이와, 누를 수 있는 남은 시간(초). */
  private instant = { seconds: 0, left: 0 }
  private throttleHeld = true
  private sinceThrottlePress = Infinity
  /** 순간 부스터가 남은 시간(초). 아이템 부스터를 쓰는 동안에는 줄지 않고 이어서 나간다. */
  turboRemaining = 0
  /** 앞차의 바람길을 타는 정도(0~1). 다른 차를 아는 쪽(game.ts)이 스텝마다 정해 준다. */
  draft = 0
  private boostWasHeld = false
  /** 톡톡이로 끌리는 남은 시간(초)과 깊이. */
  private tap = { left: 0, strength: 0 }
  private steerHeld = 0
  private driftSeconds = 0
  private settleSeconds = 0
  /** 방금 쓴 기술과 화면에 알려 줄 남은 시간(초). */
  technique: { id: 'tap' | 'short' | 'double'; left: number } = { id: 'tap', left: 0 }
  /** 점프 지름길의 틈 위에 떠 있는 동안, 건너는 중인지 떨어지는 중인지. */
  flight: 'clear' | 'fall' | null = null
  /** 틈으로 떨어진 깊이(m). 그릴 때 길 높이에서 뺀다. */
  drop = 0
  private dropSpeed = 0
  /** 본선 점프대에서 떠오른 높이. */
  readonly air = new Airtime()
  private previousAir = 0
  private grounded = 0
  /** 틈에 떨어져 복귀를 기다린다. 게임이 R 키와 같은 복귀를 부른다. */
  fallen = false
  /** 틈을 건너 방금 내려앉았다. 게임이 읽고 지운다. */
  landed = false
  private sinceBoost = Infinity
  /** 직전 고정 스텝의 자세. 60Hz보다 빠른 화면에서 두 스텝 사이를 보간할 때 쓴다. */
  private previous = { x: 0, z: 0, yaw: 0 }

  /** 고정 스텝마다 물리를 계산하기 전에 부른다. 멈춘 스텝에서도 불러야 이전 위치로 되돌아가지 않는다. */
  capture(): void {
    this.previous.x = this.x
    this.previous.z = this.z
    this.previous.yaw = this.yaw
    this.previousAir = this.air.height
  }

  /** 직전 스텝과 현재 스텝 사이의 화면용 자세. alpha 1이 현재 스텝이다. */
  renderPose(alpha: number): { x: number; z: number; yaw: number } {
    const { x, z, yaw } = this.previous
    return { x: x + (this.x - x) * alpha, z: z + (this.z - z) * alpha, yaw: yaw + (this.yaw - yaw) * alpha }
  }

  /** 화면에 그릴 때 노면에서 떠 있는 높이. */
  airAt(alpha: number): number {
    return this.previousAir + (this.air.height - this.previousAir) * alpha
  }

  /** 떠 있는 동안 차체가 기운 경사. */
  get pitch(): number {
    return this.air.rise / Math.max(10, this.forward)
  }

  place(x: number, z: number, yaw: number): void {
    this.air.reset()
    Object.assign(this, { x, z, vx: 0, vz: 0, yaw, yawVelocity: 0, forward: 0, lateral: 0, driftCharge: 0, boostCharge: 0, boostSlots: 0, boostRemaining: 0, turboRemaining: 0, draft: 0, drifting: false, driftStrength: 0, redriftSeconds: 0, links: 0, lastDrift: { side: 0, strength: 0, left: 0 }, carriedStrength: 0, handbrakeWasHeld: false, armed: false, chainSlots: 0, cutSeconds: 0, instant: { seconds: 0, left: 0 }, throttleHeld: true, sinceThrottlePress: Infinity, boostWasHeld: false,
      tap: { left: 0, strength: 0 }, steerHeld: 0, driftSeconds: 0, settleSeconds: 0, technique: { id: 'tap', left: 0 }, flight: null, drop: 0, dropSpeed: 0, grounded: 0, fallen: false, landed: false, sinceBoost: Infinity })
    this.capture()
  }

  /** Applies a server-approved position correction and collision impulse. */
  applyImpact(separation: { x: number; z: number }, impulse: { vx: number; vz: number; yaw: number }): void {
    this.x += separation.x; this.z += separation.z; this.vx += impulse.vx; this.vz += impulse.vz;
    this.yawVelocity = Math.max(-3, Math.min(3, this.yawVelocity + impulse.yaw))
    this.forward = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
    this.lateral = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
  }

  /** Puts the car back on the centreline at the nearest point, facing along the track. 돌아온 길의 id를 준다. */
  reset(track: Track, preferredPathId = track.id, speed = 0): string {
    const near = track.respawnAt(track.nearest(this.x, this.z, preferredPathId))
    // 모아 둔 부스터는 복귀해도 잃지 않는다. 쓰던 부스터와 순간 부스터만 끝난다.
    const { boostSlots, boostCharge } = this
    this.place(near.x, near.z, Math.atan2(near.tx, near.tz))
    Object.assign(this, { boostSlots, boostCharge, vx: near.tx * speed, vz: near.tz * speed, forward: speed })
    return near.pathId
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
    const here = track.nearest(this.x, this.z, preferredPathId)
    this.sinceBoost = this.boostRemaining > 0 ? 0 : this.sinceBoost + dt
    const gap = track.gapAt(here)
    if (gap) return this.fly(dt, input, track, rules, here, gap, preferredPathId)
    if (this.flight) Object.assign(this, { landed: this.flight === 'clear', flight: null, drop: 0, dropSpeed: 0, grounded: 0 })
    if (this.air.update(track, here, this.vx * here.tx + this.vz * here.tz, dt)) this.landed = true
    if (this.air.flying) return this.glide(dt, input, track, rules, preferredPathId)
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    let vf = this.vx * sin + this.vz * cos
    let vr = this.vx * cos - this.vz * sin

    const entering = Math.hypot(vf, vr)
    const depth = depthOf(this.driftStrength)
    if (input.throttle > 0) {
      // Power tapers off as the car approaches its top speed.
      const headroom = Math.max(0, 1 - Math.max(0, vf) / rules.maxSpeed)
      vf += rules.accel * input.throttle * (0.25 + 0.75 * headroom) * (1 - DRIFT_DRAG * depth) * dt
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
    vf -= here.grade * SLOPE_GRAVITY * dt
    // Drift turn, grip loss and charge all scale continuously with how firmly the brake is held.
    const wasDrifting = this.drifting
    const handbrakeStrength = input.handbrake ? Math.max(0, Math.min(1, input.handbrakeStrength)) : 0
    const last = this.lastDrift
    const pressed = handbrakeStrength > 0.04 && !this.handbrakeWasHeld
    this.handbrakeWasHeld = handbrakeStrength > 0.04
    if (pressed) this.armed = true
    const wasDragging = this.tap.left > 0
    // 조향 램프가 아직 반대쪽에 있어도 누른 방향을 따른다. 반대키로 끊고 바로 다시 걸 때 엉뚱한 쪽으로 걸리지 않는다.
    const side = intentOf(input) || (Math.abs(input.steer) > 0.12 ? Math.sign(input.steer) : 0)
    // 누르고 있던 키로 반대쪽 드리프트가 걸리지는 않는다. 그때 반대키는 드리프트를 끊는다.
    const counter = side !== 0 && side !== last.side && !pressed && (wasDrifting || wasDragging)
    this.drifting = this.armed && handbrakeStrength > 0.04 && side !== 0 && !counter && Math.abs(vf) > 7
    this.redriftSeconds = Math.max(0, this.redriftSeconds - dt)
    this.technique.left = Math.max(0, this.technique.left - dt)
    this.settleSeconds = Math.max(0, this.settleSeconds - dt)
    if (this.drifting) {
      if (!wasDrifting) {
        // 투드립: 차체가 돌아오기 전에 키를 다시 누르면 이어 간다. 같은 쪽이면 남은 깊이를 이어받는다.
        const chained = (pressed || wasDragging) && last.left > 0
        this.carriedStrength = chained && side === last.side ? last.strength * last.left / REDRIFT_WINDOW : 0
        this.onset = chained ? 1 : 0
        if (pressed || !chained) {
          this.links = chained ? this.links + 1 : 0
          if (chained) this.redriftSeconds = REDRIFT_SHOWN
          else this.chainSlots = 0
          this.bankDrift(vf)
        }
        this.driftSeconds = 0
      } else if (side !== last.side) this.carriedStrength = 0
      this.driftSeconds += dt
      this.tap.left = 0
      this.onset = Math.min(1, this.onset + dt / DRIFT_ONSET)
      this.driftStrength = Math.max(handbrakeStrength, this.carriedStrength)
      Object.assign(last, { side, strength: this.driftStrength, left: REDRIFT_WINDOW })
    } else {
      last.left = Math.max(0, last.left - dt)
      if (wasDrifting && vf > 7 && this.driftSeconds > 0) {
        if (this.driftSeconds <= SHORT_DRIFT_SECONDS) {
          this.settleSeconds = SHORT_SETTLE_SECONDS
          this.yawVelocity -= last.side * SHORT_TURN
          this.addCharge(SHORT_CHARGE)
          this.technique = { id: 'short', left: TECHNIQUE_SHOWN }
        } else {
          // 키를 놓아도 바로 풀리지 않고 저절로 끌린다.
          this.tap.strength = Math.max(DRAG_STRENGTH, last.strength)
          this.tap.left = DRAG_SECONDS[0] + (DRAG_SECONDS[1] - DRAG_SECONDS[0]) * depthOf(this.tap.strength)
        }
      }
      this.driftStrength = this.stepDrag(dt, input, side, vf)
      if (this.driftStrength <= 0) {
        if (wasDrifting || wasDragging) this.bankDrift(vf)
        else this.driftCharge = Math.max(0, this.driftCharge - dt * 2.5)
        if (Math.abs(vf) > 7) this.addCharge(dt * PASSIVE_CHARGE_RATE)
      }
    }
    this.steerHeld = intentOf(input)
    const sliding = this.driftStrength > 0
    const dragging = sliding && !this.drifting
    if (sliding) {
      const rate = DRIFT_CHARGE_RATE[0] + (DRIFT_CHARGE_RATE[1] - DRIFT_CHARGE_RATE[0]) * depthOf(this.driftStrength)
      this.driftCharge = Math.min(1, this.driftCharge + dt * rate * (this.boostRemaining > 0 ? BOOST_CHARGE : 1) * (this.links > 0 ? LINK_CHARGE : 1) * (rules.driftCharge ?? 1))
    }
    this.stepInstant(dt, input)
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
    } else if (vf > 0) vf += ((turboActive ? INSTANT_ACCEL : 0) + (input.throttle > 0 ? DRAFT_ACCEL * this.draft : 0)) * dt
    if (!boostActive) this.turboRemaining = Math.max(0, this.turboRemaining - dt)
    // A discrete turbo may exceed the normal cap, but cannot retrigger while its button is held.
    const maxForward = rules.maxSpeed * (boostActive ? BOOST_CAP : (turboActive ? INSTANT_CAP : 1) + DRAFT_CAP * this.draft)
    if (vf > maxForward) vf = Math.min(rules.maxSpeed * BOOST_CAP, Math.max(maxForward, vf - OVERSPEED_DROP * dt))
    vf = Math.max(-rules.maxReverse, vf)

    // Back to world velocity, then steer the chassis.
    this.vx = sin * vf + cos * vr
    this.vz = cos * vf - sin * vr

    const speed = Math.abs(vf)
    // Full steering above 9 m/s, gentler at top speed so high-speed corners need braking.
    const authority = Math.min(1, speed / 9) * (1 - 0.34 * Math.min(1, speed / rules.maxSpeed))
    let turn = rules.turnRate * authority
    // 부스터가 막 끝나 아직 최고 속도보다 빠를 때도 넘친 만큼 도와준다.
    const boosted = (boostActive ? 1 : Math.max(0, Math.min(1, (vf / rules.maxSpeed - 1) / (BOOST_CAP - 1))))
    let grip = rules.grip
    // 차 머리를 돌리는 쪽. 끌리는 동안에는 방향키를 놓아도 드리프트하던 쪽으로 돈다.
    let heading = input.steer
    if (sliding && vf > 0) {
      heading = dragging || this.links > 0 ? last.side : last.side * Math.max(0, input.steer * last.side)
      const angle = Math.atan2(vr, vf) * last.side
      const depth = depthOf(this.driftStrength)
      const agility = rules.turnRate * rules.driftTurn / DRIFT_TURN_BASE
      // 누른 세기가 정한 각도만큼 비스듬해진 채, 차가 나아가는 방향이 휘는 만큼만 같이 돈다.
      const ease = dragging ? Math.min(1, this.tap.left / DRAG_FADE) : 1
      const target = Math.max(dragging ? DRAG_ANGLE : 0, DRIFT_ANGLE[0] + (DRIFT_ANGLE[1] - DRIFT_ANGLE[0]) * depth ** DRIFT_ANGLE_CURVE) * Math.min(1, speed / 9) * agility
      const path = (DRIFT_PATH[0] + (DRIFT_PATH[1] - DRIFT_PATH[0]) * depth) * agility * (rules.driftGrip / DRIFT_GRIP_BASE) ** 0.2 * (1 + BOOST_PATH * boosted) * (!dragging || side === last.side ? 1 : side === 0 ? DRAG_PATH : BREAK_PATH)
      grip = Math.max(DRIFT_GRIP_MIN, Math.min(rules.grip, path / Math.tan(Math.max(0.1, target))))
      const swing = Math.max(-DRIFT_SWING[1], Math.min(angle < 0 ? DRIFT_SWING[1] : DRIFT_SWING[0], DRIFT_FOLLOW * (target * ease - angle)))
      // 얕은 드리프트라도 그냥 방향을 튼 것보다 덜 돌지는 않는다.
      const least = dragging ? 0 : turn * Math.max(0, Math.min(1, (target + DRIFT_FADE - angle) / DRIFT_FADE))
      const full = Math.max(least, grip * Math.tan(Math.max(0, Math.min(1.1, angle))) + swing)
      const eased = this.drifting ? this.onset * this.onset * (3 - 2 * this.onset) : 1
      const first = Math.min(full, turn * DRIFT_ONSET_TURN)
      turn = first + (full - first) * eased
    }
    // With local +Z forward, a Three.js camera behind the car sees positive world-X on screen-left.
    // Keep positive input as the player's screen-right intent by turning yaw in the opposite sign.
    this.yaw -= heading * turn * (vf < -0.2 ? -1 : 1) * dt
    this.yaw += this.yawVelocity * dt
    this.yawVelocity *= Math.exp(-dt * 8)

    // New heading: keep the world velocity, then let the tyres remove the sideways part.
    const nsin = Math.sin(this.yaw)
    const ncos = Math.cos(this.yaw)
    vf = this.vx * nsin + this.vz * ncos
    vr = this.vx * ncos - this.vz * nsin
    // 드리프트가 풀린 직후 반대로 꺾으면 커팅이다.
    const cutting = !sliding && last.left > 0 && vf > 7 ? Math.max(0, -input.steer * last.side) : 0
    if (cutting > 0.5 && last.strength >= CUT_STRENGTH && this.cutSeconds <= 0 && Math.abs(vr) > 2) this.cutSeconds = CUT_SHOWN
    else this.cutSeconds = Math.max(0, this.cutSeconds - dt)
    const before = Math.hypot(vf, vr)
    vr *= Math.exp(-(grip + CUT_GRIP * cutting + (this.settleSeconds > 0 ? SHORT_GRIP : 0)) * dt)
    if (vf > 7 && (this.drifting || last.left > 0)) {
      // 미끄러짐이 잡히며 사라지는 속도의 일부를 차가 보는 쪽으로 되살린다. 원래보다 빨라지지는 않는다.
      const after = Math.hypot(vf, vr)
      // 얕으면 거의 지키고 깊으면 많이 잃는다.
      const keep = DRIFT_KEEP[0] + (DRIFT_KEEP[1] - DRIFT_KEEP[0]) * depthOf(this.drifting ? this.driftStrength : last.strength)
      const speed = after + (before - after) * (this.settleSeconds > 0 ? CUT_KEEP : dragging ? TAP_SPEED_KEEP : keep + (CUT_KEEP - keep) * cutting)
      vf = Math.sqrt(Math.max(0, speed * speed - vr * vr))
    }
    if (sliding || last.left > 0) {
      // 옆으로 미끄러지는 몫까지 더해도 최고 속도를 넘지 않는다.
      const total = Math.hypot(vf, vr)
      const cap = Math.max(maxForward, entering - OVERSPEED_DROP * dt)
      if (total > cap) { vf *= cap / total; vr *= cap / total }
    }
    this.vx = nsin * vf + ncos * vr
    this.vz = ncos * vf - nsin * vr
    this.forward = vf
    this.lateral = vr

    this.x += this.vx * dt
    this.z += this.vz * dt
    this.distance += Math.hypot(this.vx, this.vz) * dt

    return this.collide(track, rules, preferredPathId)
  }

  /** 게이지를 채운다. 가득 차면 부스터 팩이 되고, 팩이 두 개면 더 모이지 않는다. */
  private addCharge(amount: number): void {
    if (this.boostSlots >= MAX_BOOST_SLOTS) return
    this.boostCharge += amount
    while (this.boostCharge >= 1 && this.boostSlots < MAX_BOOST_SLOTS) {
      this.boostCharge -= 1
      this.boostSlots += 1
      // 이어 간 드리프트에서 두 번째 부스터가 모이면 두개 먹기다.
      if (this.links > 0 && (this.drifting || this.lastDrift.left > 0) && (this.chainSlots += 1) === 2) this.technique = { id: 'double', left: TECHNIQUE_SHOWN * 2 }
      else if (this.links === 0 && this.lastDrift.left > 0) this.chainSlots = 1
    }
    if (this.boostSlots >= MAX_BOOST_SLOTS) this.boostCharge = 0
  }

  /** 방금 끝난 드리프트로 모은 게이지를 넣고, 충분히 모았으면 순간 부스터를 준비한다. */
  private bankDrift(vf: number): void {
    const reward = vf > 7 ? INSTANT_BOOST.find(level => this.driftCharge >= level.charge) : undefined
    if (reward) Object.assign(this.instant, { seconds: reward.seconds, left: INSTANT_WINDOW })
    if (this.driftCharge >= MIN_DRIFT_RELEASE_CHARGE) this.addCharge(this.driftCharge)
    this.driftCharge = 0
  }

  /** 끌림. 드리프트 키를 놓은 뒤 저절로 끌리다 풀린다. 같은 쪽 방향키를 톡톡 치면 더 끌리고, 반대키를 누르면 바로 끊긴다. 끌리는 깊이를 돌려준다. */
  private stepDrag(dt: number, input: CarInput, side: number, vf: number): number {
    const { tap, lastDrift: last } = this
    if (tap.left <= 0) return 0
    if (vf <= 7) tap.left = 0
    else if (side !== 0 && side !== last.side) {
      tap.strength -= BREAK_RATE * dt
      if (tap.strength <= BREAK_STRENGTH) {
        tap.left = 0
        this.armed = false
        this.cutSeconds = CUT_SHOWN
      }
    } else if (intentOf(input) !== 0 && intentOf(input) !== this.steerHeld && !this.handbrakeWasHeld && tap.strength * TAP_KEEP >= TAP_MIN_STRENGTH) {
      tap.strength *= TAP_KEEP
      tap.left = Math.max(tap.left, TAP_SECONDS)
      this.technique = { id: 'tap', left: TECHNIQUE_SHOWN }
    }
    tap.left = Math.max(0, tap.left - dt)
    Object.assign(last, { strength: Math.max(0, tap.strength), left: REDRIFT_WINDOW })
    return tap.left > 0 ? tap.strength : 0
  }

  /** 본선 점프대에서 떠 있는 동안. 바퀴가 땅에 닿지 않아 속도는 그대로고, 머리만 조금 돌릴 수 있다. */
  private glide(dt: number, input: CarInput, track: Track, rules: CarRules, preferredPathId?: string): number {
    this.float(dt, input)
    this.yaw -= input.steer * AIR_TURN * dt
    return this.coast(dt, track, rules, preferredPathId)
  }

  /** 땅에 닿지 않는 동안 드리프트를 끝내고 부스터 시간만 흘려 보낸다. */
  private float(dt: number, input: CarInput): void {
    if (this.driftStrength > 0) this.addCharge(this.driftCharge)
    this.tap.left = 0
    Object.assign(this, { drifting: false, driftStrength: 0, driftCharge: 0, handbrakeWasHeld: input.handbrake, boostWasHeld: input.boost, steerHeld: intentOf(input) })
    this.boostRemaining = Math.max(0, this.boostRemaining - dt)
    this.turboRemaining = Math.max(0, this.turboRemaining - dt)
    this.yaw += this.yawVelocity * dt
    this.yawVelocity *= Math.exp(-dt * 8)
  }

  private coast(dt: number, track: Track, rules: CarRules, preferredPathId?: string): number {
    this.forward = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw)
    this.lateral = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw)
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.distance += Math.hypot(this.vx, this.vz) * dt
    return this.collide(track, rules, preferredPathId)
  }

  /** 점프 지름길의 틈 위. 부스터를 켠 차는 그대로 날아가고, 아니면 바닥으로 떨어져 복귀를 기다린다. */
  private fly(dt: number, input: CarInput, track: Track, rules: CarRules, here: TrackNearest, route: TrackShortcut, preferredPathId?: string): number {
    const along = this.vx * here.tx + this.vz * here.tz
    this.flight ??= this.sinceBoost <= JUMP_BOOST_GRACE && along >= JUMP_MIN_SPEED ? 'clear' : 'fall'
    this.float(dt, input)
    if (this.flight === 'fall') {
      const floor = route.samples[here.index].lift ?? 0
      this.dropSpeed += FALL_GRAVITY * dt
      this.drop += this.dropSpeed * dt
      if (this.drop >= floor) {
        this.drop = floor
        this.grounded += dt
        this.vx *= Math.exp(-dt * 4)
        this.vz *= Math.exp(-dt * 4)
        if (this.grounded >= FALL_REST) this.fallen = true
      }
      // 점프대와 착지대의 벽에 막혀 틈을 벗어나지 못한다.
      const { takeoffS, landS } = route.jump!
      if ((along > 0 && here.pathS > landS - 1.8) || (along < 0 && here.pathS < takeoffS + 1.8)) this.vx = this.vz = 0
    }
    return this.coast(dt, track, rules, preferredPathId)
  }

  /** 가속 키를 다시 누르면 순간 부스터가 나간다. */
  get instantReady(): boolean {
    return this.instant.left > 0
  }

  private stepInstant(dt: number, input: CarInput): void {
    const { instant } = this
    this.sinceThrottlePress += dt
    if (!this.throttleHeld && input.throttle > 0.5) {
      this.throttleHeld = true
      this.sinceThrottlePress = 0
    } else if (input.throttle < 0.3) this.throttleHeld = false
    if (instant.left <= 0) return
    if (input.autoInstant || this.sinceThrottlePress <= INSTANT_EARLY) {
      this.turboRemaining = Math.max(this.turboRemaining, instant.seconds)
      this.sinceThrottlePress = Infinity
      instant.left = 0
    } else instant.left = Math.max(0, instant.left - dt)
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
