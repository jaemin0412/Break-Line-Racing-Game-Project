import * as THREE from 'three'
import type { Renderer } from '../engine/renderer'
import { CarView, SEAT_COLORS } from './carView'
import { DEFAULT_DRIVER_ID, type DriverId } from './drivers'
import { VEHICLES, type VehicleId } from './vehicles'
import { VEHICLE_MODELS } from './vehicleModels'

const TURN_SPEED = 0.32
const DRAG_SPEED = 0.0085
const START_ANGLE = 0.62
const MIN_PITCH = 0.06
const MAX_PITCH = 0.75

type Slot = { holder: THREE.Group; view: CarView; ready: boolean }

/** 스튜디오 조명 상자들. 도장면에 길게 맺히는 반사를 만든다. */
function studioEnvironment(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new THREE.Scene()
  room.background = new THREE.Color('#0d131a')
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const lights: [number, number, number, number, number, number, string, number][] = [
    [0, 7, 0, 7, 0.1, 3, '#ffffff', 7], [-8, 3.2, 1, 0.1, 2.4, 9, '#dcecff', 4], [8, 3.2, -1, 0.1, 2.4, 9, '#fff1de', 4],
    [0, 3.5, 9, 7, 1.2, 0.1, '#ffffff', 3.2], [0, 3, -9, 9, 1, 0.1, '#bfe6ff', 3.2], [0, -4, 0, 30, 0.1, 30, '#161d25', 1],
  ]
  for (const [x, y, z, w, h, d, color, power] of lights) {
    const light = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) }))
    light.position.set(x, y, z)
    light.scale.set(w, h, d)
    room.add(light)
  }
  const generator = new THREE.PMREMGenerator(gl)
  const target = generator.fromScene(room, 0.03)
  generator.dispose()
  geometry.dispose()
  room.traverse(object => { if (object instanceof THREE.Mesh) (object.material as THREE.Material).dispose() })
  return target
}

/** 차고의 3D 전시대. 주행 장면과 따로 그리며, 닫으면 차량을 모두 해제한다. */
export class Garage {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80)
  private readonly turntable = new THREE.Group()
  private readonly slots = new Map<VehicleId, Slot>()
  private environment: THREE.WebGLRenderTarget | null = null
  private open = false
  private current: VehicleId | null = null
  private driver: DriverId = DEFAULT_DRIVER_ID
  private angle = START_ANGLE
  private pitch = 0.2
  private zoom = 1
  private distance = 9
  private lookY = 0.9
  private pop = 0
  private idle = 0
  private drag: { id: number; x: number; y: number } | null = null

  constructor(private readonly renderer: Renderer) {
    this.build()
    const canvas = renderer.canvas
    canvas.addEventListener('pointerdown', e => {
      if (!this.open || this.drag) return
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove', e => {
      if (!this.drag || e.pointerId !== this.drag.id) return
      this.angle += (e.clientX - this.drag.x) * DRAG_SPEED
      this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch + (e.clientY - this.drag.y) * DRAG_SPEED * 0.6))
      this.drag.x = e.clientX
      this.drag.y = e.clientY
      this.idle = 0
    })
    const release = (e: PointerEvent) => { if (e.pointerId === this.drag?.id) this.drag = null }
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', release)
    canvas.addEventListener('wheel', e => {
      if (this.open) this.zoom = Math.max(0.72, Math.min(1.3, this.zoom * Math.exp(e.deltaY * 0.0008)))
    }, { passive: true })
  }

  /** 지금 보여 주는 차의 모델이 다 준비됐는지. */
  get shown(): VehicleId | null {
    return this.current && this.slots.get(this.current)?.ready ? this.current : null
  }

  render(vehicle: VehicleId, driver: DriverId, color: string | undefined, seconds: number, reducedMotion: boolean): void {
    if (!this.open) {
      this.open = true
      this.environment ??= studioEnvironment(this.renderer.gl)
      this.scene.environment = this.environment.texture
      this.angle = START_ANGLE
      this.pitch = 0.2
      this.zoom = 1
    }
    this.driver = driver
    if (vehicle !== this.current) {
      this.current = vehicle
      this.pop = 0
      this.load(vehicle)
    }
    const slot = this.slots.get(vehicle)!
    slot.view.setDriver(driver)
    slot.view.setColor(color ?? SEAT_COLORS.p1, color !== undefined)
    for (const other of this.slots.values()) other.holder.visible = other === slot && slot.ready
    this.idle += seconds
    if (!this.drag && !reducedMotion && this.idle > 1.2) this.angle += seconds * TURN_SPEED
    if (slot.ready) this.pop = reducedMotion ? 1 : Math.min(1, this.pop + seconds * 3)
    const ease = 1 - (1 - this.pop) ** 3
    slot.holder.position.y = (1 - ease) * 0.35
    slot.holder.scale.setScalar(0.9 + ease * 0.1)
    // 앞바퀴를 살짝 꺾어 둔다.
    slot.view.update(0, 0, 0, 0, 0, 0.35, seconds)
    this.turntable.rotation.y = this.angle
    this.placeCamera(vehicle, seconds)
    this.renderer.render(this.scene, this.camera)
  }

  close(): void {
    if (!this.open) return
    this.open = false
    this.current = null
    this.drag = null
    for (const slot of this.slots.values()) {
      slot.view.dispose()
      slot.holder.removeFromParent()
    }
    this.slots.clear()
  }

  private load(vehicle: VehicleId): void {
    if (this.slots.has(vehicle)) return
    const view = new CarView(SEAT_COLORS.p1, vehicle, 1, this.driver)
    // 차고에서는 줄이지 않은 크기로 보여 준다.
    view.root.scale.setScalar(1)
    // 차에 달린 노면 조명을 끄면 어느 차를 올려도 조명 수가 같아 셰이더를 다시 만들지 않는다.
    view.root.traverse(object => { if (object instanceof THREE.PointLight) object.visible = false })
    const holder = new THREE.Group()
    holder.visible = false
    holder.add(view.root)
    this.turntable.add(holder)
    const slot: Slot = { holder, view, ready: false }
    this.slots.set(vehicle, slot)
    void view.ready
      .then(() => { if (!view.isDisposed) return this.renderer.prepare(view.root, this.scene, this.camera) })
      .catch(error => console.warn('[Garage] shader warmup failed', error))
      .then(() => {
        slot.ready = true
        // 첫 차가 나온 뒤 나머지를 차례로 받아 두면 바꿀 때 기다리지 않는다.
        const next = this.open ? VEHICLES.find(item => !this.slots.has(item.id)) : undefined
        if (next) this.load(next.id)
      })
  }

  private placeCamera(vehicle: VehicleId, seconds: number): void {
    const canvas = this.renderer.canvas
    const width = canvas.clientWidth || window.innerWidth
    const height = canvas.clientHeight || window.innerHeight
    const narrow = Math.min(1, width / height / 1.5)
    const { length, rider } = VEHICLE_MODELS[vehicle]
    // 드라이버 머리까지의 높이. 드라이버가 없는 차는 차체 높이다.
    const tall = rider ? rider.hip[1] + 1.4 : 1.2
    const target = Math.max(3.9 + length * 1.12, 2.4 + tall * 2.5) * this.zoom / narrow
    this.distance += (target - this.distance) * (1 - Math.exp(-seconds * 6))
    this.lookY += (tall / 2 - this.lookY) * (1 - Math.exp(-seconds * 6))
    const { lookY } = this
    this.camera.position.set(0, lookY + Math.sin(this.pitch) * this.distance, Math.cos(this.pitch) * this.distance)
    this.camera.lookAt(0, lookY, 0)
    // 아래 카드와 오른쪽 설명에 차가 가리지 않게 화면 중심을 옮긴다.
    this.camera.aspect = width / height
    this.camera.setViewOffset(width, height, width > 900 ? width * 0.07 : 0, height * 0.075, width, height)
  }

  private build(): void {
    const { scene } = this
    scene.background = new THREE.Color('#070c12')
    scene.fog = new THREE.Fog('#070c12', 13, 30)
    scene.environmentIntensity = 0.75
    scene.userData.grade = { shadows: [0.94, 1, 1.07], highlights: [1.02, 1, 0.98], saturation: 1.06, contrast: 1.05, vignette: 0.45 }

    const key = new THREE.SpotLight('#fff4e4', 190, 30, 0.62, 0.75, 2)
    key.position.set(4.5, 7.5, 5.5)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.02
    key.shadow.camera.near = 3
    key.shadow.camera.far = 18
    const rim = new THREE.SpotLight('#7fd6ff', 75, 30, 0.7, 0.8, 2)
    rim.position.set(-6, 5, -6)
    scene.add(key, key.target, rim, rim.target, new THREE.HemisphereLight('#a9c6de', '#10161d', 0.35))

    const floor = new THREE.Mesh(new THREE.CircleGeometry(26, 64), new THREE.MeshStandardMaterial({ color: '#10161d', roughness: 0.42, metalness: 0.35 }))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -0.14
    floor.receiveShadow = true
    scene.add(floor)

    const stage = new THREE.Mesh(new THREE.CylinderGeometry(3.05, 3.12, 0.14, 96), new THREE.MeshStandardMaterial({ color: '#1b232c', roughness: 0.3, metalness: 0.6 }))
    stage.position.y = -0.07
    stage.receiveShadow = true
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.022, 8, 128), new THREE.MeshBasicMaterial({ color: new THREE.Color('#d9ff63').multiplyScalar(1.5), fog: false }))
    ring.rotation.x = Math.PI / 2
    ring.position.y = -0.05
    // 전시대가 도는 것이 보이도록 눈금을 둔다.
    const ticks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 0.004, 0.16), new THREE.MeshBasicMaterial({ color: '#5d6b78' }), 48)
    const place = new THREE.Object3D()
    for (let i = 0; i < 48; i += 1) {
      const angle = i / 48 * Math.PI * 2
      place.position.set(Math.sin(angle) * 2.86, 0.002, Math.cos(angle) * 2.86)
      place.rotation.y = angle
      place.updateMatrix()
      ticks.setMatrixAt(i, place.matrix)
    }
    this.turntable.add(stage, ticks)
    scene.add(this.turntable, ring)

    // 뒤쪽 벽의 세로 조명. 카메라가 돌지 않으므로 뒤에만 둔다.
    const tube = new THREE.BoxGeometry(0.09, 3.4, 0.05)
    const cool = new THREE.MeshBasicMaterial({ color: new THREE.Color('#50ddff').multiplyScalar(0.9), fog: false })
    const dim = new THREE.MeshBasicMaterial({ color: '#33424f', fog: false })
    for (let i = -3; i <= 3; i += 1) {
      const angle = i * 0.085
      const light = new THREE.Mesh(tube, i % 3 === 0 ? cool : dim)
      light.position.set(Math.sin(angle) * 13, 1.9, -Math.cos(angle) * 13 + 2)
      light.rotation.y = -angle
      scene.add(light)
    }
  }
}
