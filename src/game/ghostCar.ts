import * as THREE from 'three'
import { CarView } from './carView'
import type { DriverId } from './drivers'
import { GhostPlayer, type Ghost, type GhostPose } from './ghost'
import type { Track } from './track'

/** 반투명 차 전체가 함께 쓰는 재질. 깊이를 써서 안쪽 부품이 겹쳐 비치지 않게 한다. */
const MATERIAL = new THREE.MeshStandardMaterial({ color: '#9fe8ff', emissive: '#2fb4ff', emissiveIntensity: 0.55, roughness: 0.6, transparent: true, opacity: 0.38 })
const COLOR = '#7fe3ff'
/** 내 차와 이 거리(m) 안에서는 시야를 가리지 않게 숨긴다. */
const HIDE_DISTANCE = 2.6

/** 최고 기록 때의 내 차. 부딪히지 않고 모습만 보인다. */
export class GhostCar {
  readonly pose: GhostPose & { yaw: number } = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 }
  visible = false
  private readonly player: GhostPlayer
  private readonly view: CarView
  private readonly originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
  private ready = false
  private disposed = false
  private pathId: string

  constructor(ghost: Ghost, private readonly track: Track, scene: THREE.Scene, driver: DriverId) {
    this.player = new GhostPlayer(ghost)
    this.pathId = track.id
    this.view = new CarView(COLOR, ghost.vehicle, 1, driver)
    this.view.setVisible(false)
    // 조명 수가 바뀌면 씬의 셰이더를 모두 다시 컴파일하므로 고스트의 조명은 처음부터 떼어 둔다.
    const lights: THREE.Object3D[] = []
    this.view.root.traverse(object => { if (object instanceof THREE.Light) lights.push(object) })
    for (const light of lights) light.visible = false
    scene.add(this.view.root)
    void this.view.ready.then(() => {
      if (this.disposed) return
      this.haunt()
      this.ready = true
    })
  }

  private haunt(): void {
    this.view.root.traverse(object => {
      if (object instanceof THREE.Light) object.visible = false
      if (!(object instanceof THREE.Mesh) || this.originals.has(object)) return
      const list = Array.isArray(object.material) ? object.material : [object.material]
      this.originals.set(object, object.material)
      object.castShadow = false
      object.receiveShadow = false
      // 바닥 그림자와 불꽃처럼 원래 투명한 판은 고스트에 필요 없다.
      if (list.every(material => material instanceof THREE.MeshBasicMaterial || material instanceof THREE.ShaderMaterial)) object.layers.disableAll()
      else object.material = MATERIAL
    })
  }

  update(elapsedMs: number, own: { x: number; z: number }, seconds: number): void {
    const pose = this.ready ? this.player.at(elapsedMs) : null
    this.visible = pose !== null
    this.view.setVisible(pose !== null && Math.hypot(pose.x - own.x, pose.z - own.z) > HIDE_DISTANCE)
    if (!pose) return
    Object.assign(this.pose, pose)
    const surface = this.track.nearest(pose.x, pose.z, this.pathId)
    this.pathId = surface.pathId
    this.view.update(pose.x, pose.z, pose.yaw, pose.vx, pose.vz, 0, seconds, surface.y, surface.grade)
  }

  hide(): void {
    this.visible = false
    this.view.setVisible(false)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const [mesh, material] of this.originals) mesh.material = material
    this.view.dispose()
  }
}
