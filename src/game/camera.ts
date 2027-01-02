import * as THREE from 'three'
import type { CameraViewId } from './cameraViews'
import { CONFIG } from './config'

const C = CONFIG.camera

const CLOSE = { distance: 0.74, height: 0.7, lookHeight: 1.05 }
const HOOD = { ahead: 0.9, height: 1.12, look: 14, lookHeight: 0.75, fov: 6 }
const BACK = { ahead: 6.4, height: 2.5, look: 9, lookHeight: 1.1 }
/** 빠를수록 카메라가 낮아지는 비율과, 부스터를 쓸 때 뒤로 밀리는 거리(m). */
const SPEED_DROP = 0.16
const BOOST_PULL = 1.1
/** 드리프트로 비스듬해진 각도 중 카메라가 따라 돌지 않는 비율. 차체가 옆으로 선 모습과 나아갈 길이 함께 보인다. */
const SLIP_HOLD = 0.6
/** 이 각도(라디안)보다 얕으면 차를 그대로 따라간다. */
const SLIP_FREE = 0.12

/**
 * Chase camera behind the own car. It follows the chassis with a short lag, leans into a slide and
 * opens the field of view with speed. The title screen and cinematics use `place()` instead.
 */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(C.fov, 1, 0.25, 1100)
  private readonly position = new THREE.Vector3()
  private readonly look = new THREE.Vector3()
  private shake = 0
  private time = 0
  private fov = C.fov
  private boostFov = 0
  private placed = false
  private lastX = 0
  private lastZ = 0
  private shiftKey = ''
  private looking = false
  view: CameraViewId = 'chase'
  /** 누르고 있는 동안 뒤를 본다. */
  lookBack = false
  /** 연석이나 부스터처럼 이어지는 잔떨림(0~1). 매 프레임 새로 정한다. */
  rumble = 0

  /** 시작 화면에서 메뉴에 차가 가리지 않게 화면 중심을 옮긴다. 비율은 화면 크기 기준이고 0이면 원래대로다. */
  shift(x: number, y: number): void {
    const width = window.innerWidth
    const height = window.innerHeight
    const key = x === 0 && y === 0 ? '' : `${width}x${height}:${x},${y}`
    if (key === this.shiftKey) return
    this.shiftKey = key
    if (key) this.camera.setViewOffset(width, height, -x * width, -y * height, width, height)
    else this.camera.clearViewOffset()
  }

  /** Jumps straight behind the car, e.g. after a reset or a new race. */
  snapTo(car: { x: number; z: number; y?: number; yaw: number }): void {
    const fx = Math.sin(car.yaw)
    const fz = Math.cos(car.yaw)
    const y = car.y ?? 0
    const { distance, height } = this.frame()
    this.position.set(car.x - fx * distance, y + height, car.z - fz * distance)
    this.look.set(car.x + fx * C.lookAhead, y + C.lookHeight, car.z + fz * C.lookAhead)
    this.camera.position.copy(this.position)
    this.camera.lookAt(this.look)
    this.lastX = car.x
    this.lastZ = car.z
    this.placed = true
    this.looking = false
  }

  private frame(): { distance: number; height: number; lookHeight: number } {
    const near = this.view === 'close'
    return near ? { distance: C.distance * CLOSE.distance, height: C.height * CLOSE.height, lookHeight: C.lookHeight * CLOSE.lookHeight } : { distance: C.distance, height: C.height, lookHeight: C.lookHeight }
  }

  /** 차에 붙은 시점. 늦게 따라오지 않고 차와 함께 움직인다. */
  private mount(car: { x: number; z: number; yaw: number }, y: number, ahead: number, height: number, look: number, lookHeight: number): void {
    const fx = Math.sin(car.yaw)
    const fz = Math.cos(car.yaw)
    this.camera.position.set(car.x + fx * ahead, y + height, car.z + fz * ahead)
    this.camera.lookAt(car.x + fx * look, y + lookHeight, car.z + fz * look)
  }

  /** 연출 카메라가 정한 자리에 그대로 놓는다. 다음 `follow()`는 차 뒤에서 다시 시작한다. */
  place(shot: { x: number; y: number; z: number; lookX: number; lookY: number; lookZ: number; fov: number }): void {
    this.camera.position.set(shot.x, shot.y, shot.z)
    this.camera.lookAt(shot.lookX, shot.lookY, shot.lookZ)
    this.setFov(shot.fov)
    this.placed = false
  }

  addShake(amount: number): void {
    this.shake = Math.min(CONFIG.look.maxShake, this.shake + amount)
  }

  /**
   * Follows the car. `speedRatio` is 0..1 of top speed and `lateral` is the car's sideways speed,
   * used to lean the camera away from the slide.
   */
  follow(car: { x: number; z: number; y?: number; yaw: number; lateral: number; /** 차 머리 방향에서 실제로 나아가는 방향까지의 각도(라디안). */ slip?: number }, speedRatio: number, seconds: number, reducedMotion: boolean, driftStrength = 0, boosting = false): void {
    this.time += seconds
    if (!this.placed || (this.looking && !this.lookBack && this.view !== 'hood')) {
      this.snapTo(car)
      return
    }
    const ratio = Math.min(1, Math.max(0, speedRatio))
    const shaking = reducedMotion ? 0 : Math.max(this.shake, this.rumble)
    if (this.lookBack || this.view === 'hood') {
      if (this.lookBack) this.mount(car, car.y ?? 0, BACK.ahead, BACK.height, -BACK.look, BACK.lookHeight)
      else this.mount(car, car.y ?? 0, HOOD.ahead, HOOD.height, HOOD.look, HOOD.lookHeight)
      this.jitter(shaking * 0.7, seconds)
      this.boostFov += ((boosting ? (reducedMotion ? 2.5 : C.boostFov) : 0) - this.boostFov) * (1 - Math.exp(-Math.max(0, seconds) * 7))
      this.setFov(C.fov + (this.lookBack ? 0 : HOOD.fov) + C.fovKick * ratio + this.boostFov)
      // 차에 붙어 있다가 추적 시점으로 돌아올 때는 차 바로 뒤에서 다시 시작한다.
      this.looking = true
      return
    }
    const frame = this.frame()
    const drop = reducedMotion ? 1 : 1 - SPEED_DROP * ratio * ratio
    const distance = frame.distance + (reducedMotion ? 0 : BOOST_PULL * this.boostFov / C.boostFov)
    const slip = car.slip ?? 0
    const yaw = car.yaw + Math.sign(slip) * Math.min(1, Math.max(0, Math.abs(slip) - SLIP_FREE)) * SLIP_HOLD
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    const y = car.y ?? 0
    const rx = Math.cos(yaw)
    const rz = -Math.sin(yaw)
    const slide = Math.min(1, Math.max(Math.abs(car.lateral) / 7, driftStrength))
    const lean = reducedMotion ? 0 : Math.max(-2.1, Math.min(2.1, car.lateral * C.driftLean * 1.45))
    const targetX = car.x - fx * distance + rx * lean
    const targetZ = car.z - fz * distance + rz * lean
    const k = 1 - Math.exp(-Math.max(0, seconds) * C.follow)
    // 차가 이번 프레임에 간 만큼 카메라도 먼저 옮긴다. 그래야 최고 속도에서 차가 점처럼 멀어지지 않는다.
    const movedX = car.x - this.lastX
    const movedZ = car.z - this.lastZ
    this.lastX = car.x
    this.lastZ = car.z
    if (seconds > 0 && Math.hypot(movedX, movedZ) < 6) {
      this.position.x += movedX * C.lead
      this.position.z += movedZ * C.lead
      this.look.x += movedX * C.lead
      this.look.z += movedZ * C.lead
    }
    this.position.x += (targetX - this.position.x) * k
    this.position.z += (targetZ - this.position.z) * k
    this.position.y += (y + frame.height * drop - this.position.y) * k
    this.look.x += (car.x + fx * C.lookAhead - this.look.x) * k
    this.look.z += (car.z + fz * C.lookAhead - this.look.z) * k
    this.look.y += (y + frame.lookHeight - this.look.y) * k

    this.camera.position.copy(this.position)
    this.jitter(shaking, seconds)
    this.camera.lookAt(this.look.x, this.look.y, this.look.z)
    if (!reducedMotion && slide > 0.05) this.camera.rotateZ(-Math.sign(car.lateral || 1) * slide * 0.055)
    // 부스터가 켜지고 꺼질 때 화각이 한 프레임에 튀지 않도록 따라가게 한다.
    const boostFov = boosting ? (reducedMotion ? 2.5 : C.boostFov) : 0
    this.boostFov += (boostFov - this.boostFov) * (1 - Math.exp(-Math.max(0, seconds) * 7))
    this.setFov(C.fov + C.fovKick * ratio + slide * 2.2 + this.boostFov)
  }

  private jitter(level: number, seconds: number): void {
    if (level > 0) {
      const amount = level * level * 0.42
      this.camera.position.x += Math.sin(this.time * 71) * amount
      this.camera.position.y += Math.sin(this.time * 53 + 1.3) * amount * 0.7
      this.camera.position.z += Math.cos(this.time * 61) * amount * 0.5
    }
    this.shake = Math.max(0, this.shake - Math.max(0, seconds) * 2.2)
  }

  private setFov(value: number): void {
    if (Math.abs(this.fov - value) < 0.01) return
    this.fov = value
    this.camera.fov = value
    this.camera.updateProjectionMatrix()
  }
}
