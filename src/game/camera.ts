import * as THREE from 'three'
import { CONFIG } from './config'

const C = CONFIG.camera

/**
 * Chase camera behind the own car. It follows the chassis with a short lag, leans into a slide and
 * opens the field of view with speed. The title screen uses `orbit()` instead.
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

  /** Title screen: a slow orbit around `center`. */
  orbit(seconds: number, center: { x: number; z: number; y?: number }, radius = C.orbitRadius, height = C.orbitHeight): void {
    this.time += seconds
    const angle = this.time * 0.12
    const centerY = center.y ?? 0
    this.camera.position.set(center.x + Math.sin(angle) * radius, centerY + height + Math.sin(this.time * 0.35) * 1.5, center.z + Math.cos(angle) * radius)
    this.camera.lookAt(center.x, centerY + 0.6, center.z)
    this.setFov(C.fov)
    this.placed = false
  }

  /** Jumps straight behind the car, e.g. after a reset or a new race. */
  snapTo(car: { x: number; z: number; y?: number; yaw: number }): void {
    const fx = Math.sin(car.yaw)
    const fz = Math.cos(car.yaw)
    const y = car.y ?? 0
    this.position.set(car.x - fx * C.distance, y + C.height, car.z - fz * C.distance)
    this.look.set(car.x + fx * C.lookAhead, y + C.lookHeight, car.z + fz * C.lookAhead)
    this.camera.position.copy(this.position)
    this.camera.lookAt(this.look)
    this.lastX = car.x
    this.lastZ = car.z
    this.placed = true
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
  follow(car: { x: number; z: number; y?: number; yaw: number; lateral: number }, speedRatio: number, seconds: number, reducedMotion: boolean, driftStrength = 0, boosting = false): void {
    this.time += seconds
    if (!this.placed) {
      this.snapTo(car)
      return
    }
    const fx = Math.sin(car.yaw)
    const fz = Math.cos(car.yaw)
    const y = car.y ?? 0
    const rx = Math.cos(car.yaw)
    const rz = -Math.sin(car.yaw)
    const slide = Math.min(1, Math.max(Math.abs(car.lateral) / 7, driftStrength))
    const lean = reducedMotion ? 0 : Math.max(-2.1, Math.min(2.1, car.lateral * C.driftLean * 1.45))
    const targetX = car.x - fx * C.distance + rx * lean
    const targetZ = car.z - fz * C.distance + rz * lean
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
    this.position.y += (y + C.height - this.position.y) * k
    this.look.x += (car.x + fx * C.lookAhead - this.look.x) * k
    this.look.z += (car.z + fz * C.lookAhead - this.look.z) * k
    this.look.y += (y + C.lookHeight - this.look.y) * k

    this.camera.position.copy(this.position)
    if (this.shake > 0 && !reducedMotion) {
      const amount = this.shake * this.shake * 0.42
      this.camera.position.x += Math.sin(this.time * 71) * amount
      this.camera.position.y += Math.sin(this.time * 53 + 1.3) * amount * 0.7
      this.camera.position.z += Math.cos(this.time * 61) * amount * 0.5
    }
    this.shake = Math.max(0, this.shake - Math.max(0, seconds) * 2.2)
    this.camera.lookAt(this.look.x, this.look.y, this.look.z)
    if (!reducedMotion && slide > 0.05) this.camera.rotateZ(-Math.sign(car.lateral || 1) * slide * 0.055)
    // 부스터가 켜지고 꺼질 때 화각이 한 프레임에 튀지 않도록 따라가게 한다.
    const boostFov = boosting ? (reducedMotion ? 2.5 : C.boostFov) : 0
    this.boostFov += (boostFov - this.boostFov) * (1 - Math.exp(-Math.max(0, seconds) * 7))
    this.setFov(C.fov + C.fovKick * Math.min(1, Math.max(0, speedRatio)) + slide * 2.2 + this.boostFov)
  }

  private setFov(value: number): void {
    if (Math.abs(this.fov - value) < 0.01) return
    this.fov = value
    this.camera.fov = value
    this.camera.updateProjectionMatrix()
  }
}
