import * as THREE from 'three'
import type { VehicleId } from './vehicles'

export const SEAT_COLORS = { p1: '#ff6b4a', p2: '#38d6ff' } as const

const PAINT: Record<string, THREE.MeshStandardMaterial> = {}

function paint(color: string): THREE.MeshStandardMaterial {
  if (!PAINT[color]) PAINT[color] = new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.34 })
  return PAINT[color]
}

const DARK = new THREE.MeshStandardMaterial({ color: '#171a24', metalness: 0.3, roughness: 0.72 })
const TYRE = new THREE.MeshStandardMaterial({ color: '#0d0e12', roughness: 0.95 })
const RIM = new THREE.MeshStandardMaterial({ color: '#aebbd0', metalness: 0.9, roughness: 0.28 })
const SEAT = new THREE.MeshStandardMaterial({ color: '#252a34', roughness: 0.9 })
const HELMET = new THREE.MeshStandardMaterial({ color: '#f2f3ef', metalness: 0.28, roughness: 0.32 })
const VISOR = new THREE.MeshStandardMaterial({ color: '#172d42', metalness: 0.72, roughness: 0.18 })
const HEAD = new THREE.MeshStandardMaterial({ color: '#fff8dd', emissive: '#fff1b8', emissiveIntensity: 2.4, toneMapped: false })
const TAIL = new THREE.MeshStandardMaterial({ color: '#ff3654', emissive: '#ff2244', emissiveIntensity: 2.6, toneMapped: false })
const SHADOW = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.34, depthWrite: false })
const BOOST_OUTER_MATERIAL = new THREE.MeshBasicMaterial({ color: '#ff6b24', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
const BOOST_CORE_MATERIAL = new THREE.MeshBasicMaterial({ color: '#d9fbff', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
const BOOST_OUTER_GEOMETRY = new THREE.ConeGeometry(0.22, 0.95, 10)
BOOST_OUTER_GEOMETRY.rotateX(-Math.PI / 2)
const BOOST_CORE_GEOMETRY = new THREE.ConeGeometry(0.11, 0.62, 10)
BOOST_CORE_GEOMETRY.rotateX(-Math.PI / 2)

function box(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  return mesh
}

function limb(parent: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, radius: number, material: THREE.Material): void {
  const delta = to.clone().sub(from)
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.84, radius, delta.length(), 8), material)
  mesh.position.copy(from).add(to).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize())
  mesh.castShadow = true
  parent.add(mesh)
}

type DriftPuff = { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; age: number; life: number; vx: number; vz: number; vy: number }
const PUFF_GEOMETRY = new THREE.SphereGeometry(0.24, 7, 5)

/**
 * One car body. Local +Z is forward, matching the physics yaw (`forward = (sin yaw, cos yaw)`).
 * The mesh never moves on its own: the gameplay root owns the world transform.
 */
export class CarView {
  readonly root = new THREE.Group()
  readonly effects = new THREE.Group()
  readonly vehicleId: VehicleId
  private readonly shell = new THREE.Group()
  private readonly alternate = new THREE.Group()
  private readonly wheels: THREE.Mesh[] = []
  private readonly steered: THREE.Group[] = []
  private readonly puffs: DriftPuff[] = []
  private readonly boostFlames: THREE.Mesh[] = []
  private altSteering: THREE.Group | null = null
  private puffClock = 0
  private puffIndex = 0
  private spin = 0
  private boostTime = 0

  constructor(color: string, vehicleId: VehicleId = 'kart') {
    this.vehicleId = vehicleId
    const body = paint(color)
    this.root.add(this.shell)
    this.root.add(this.alternate)
    for (let i = 0; i < 28; i += 1) {
      const material = new THREE.MeshBasicMaterial({ color: i % 3 === 0 ? '#b9f7ff' : '#f7f2e6', transparent: true, opacity: 0, depthWrite: false })
      const mesh = new THREE.Mesh(PUFF_GEOMETRY, material)
      mesh.visible = false
      this.effects.add(mesh)
      this.puffs.push({ mesh, material, age: 1, life: 0.55, vx: 0, vz: 0, vy: 0 })
    }

    this.shell.add(box(1.86, 0.4, 4.15, 0, 0.54, 0, body))
    this.shell.add(box(1.72, 0.2, 1.3, 0, 0.78, 1.35, body))
    this.shell.add(box(1.9, 0.1, 0.5, 0, 0.32, 1.98, DARK))
    this.shell.add(box(1.7, 0.14, 0.42, 0, 0.32, -2.02, DARK))
    this.shell.add(box(0.1, 0.14, 2.2, 0.93, 0.32, 0, DARK))
    this.shell.add(box(0.1, 0.14, 2.2, -0.93, 0.32, 0, DARK))
    this.shell.add(box(1.3, 0.2, 0.92, 0, 0.68, 1.48, body))
    this.shell.add(box(0.42, 0.28, 1.2, 0.78, 0.58, 0.18, body))
    this.shell.add(box(0.42, 0.28, 1.2, -0.78, 0.58, 0.18, body))
    this.shell.add(box(0.88, 0.16, 0.72, 0, 0.78, -0.55, SEAT))
    this.shell.add(box(0.84, 0.56, 0.2, 0, 1.02, -0.86, SEAT))
    this.shell.add(box(0.16, 0.5, 0.16, 0, 1.02, 0.45, RIM))
    const kartWheel = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.045, 8, 18), DARK)
    kartWheel.position.set(0, 1.28, 0.72)
    this.shell.add(kartWheel)
    this.buildRider(this.shell, 'kart', body)

    for (const x of [-0.56, 0.56]) this.addExhaust(this.shell, x, 0.34, -2.13)

    // Rear wing.
    this.shell.add(box(0.07, 0.32, 0.12, 0.62, 1.12, -1.96, DARK))
    this.shell.add(box(0.07, 0.32, 0.12, -0.62, 1.12, -1.96, DARK))
    this.shell.add(box(1.66, 0.07, 0.44, 0, 1.3, -2.0, body))

    this.shell.add(box(0.44, 0.11, 0.07, 0.58, 0.72, 2.09, HEAD))
    this.shell.add(box(0.44, 0.11, 0.07, -0.58, 0.72, 2.09, HEAD))
    this.shell.add(box(0.5, 0.1, 0.06, 0.55, 0.7, -2.09, TAIL))
    this.shell.add(box(0.5, 0.1, 0.06, -0.55, 0.7, -2.09, TAIL))

    // Side accent in the seat colour, so the two cars read apart at a distance.
    const accent = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, toneMapped: false })
    this.shell.add(box(0.03, 0.05, 2.3, 0.945, 0.58, 0, accent))
    this.shell.add(box(0.03, 0.05, 2.3, -0.945, 0.58, 0, accent))

    const tyre = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 18)
    tyre.rotateZ(Math.PI / 2)
    const rim = new THREE.CylinderGeometry(0.19, 0.19, 0.32, 12)
    rim.rotateZ(Math.PI / 2)
    for (const [x, z, front] of [[0.9, 1.3, true], [-0.9, 1.3, true], [0.9, -1.32, false], [-0.9, -1.32, false]] as const) {
      const wheel = new THREE.Mesh(tyre, TYRE)
      wheel.castShadow = true
      const hub = new THREE.Mesh(rim, RIM)
      wheel.add(hub)
      const holder = new THREE.Group()
      holder.position.set(x, 0.36, z)
      holder.add(wheel)
      this.shell.add(holder)
      this.wheels.push(wheel)
      if (front) this.steered.push(holder)
    }

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 4.6), SHADOW)
    shadow.rotation.x = -Math.PI / 2
    shadow.position.y = 0.02
    this.root.add(shadow)

    if (vehicleId === 'bike') {
      this.buildBike(body)
      this.buildRider(this.alternate, 'bike', body)
    }
    if (vehicleId === 'atv') {
      this.buildAtv(body)
      this.buildRider(this.alternate, 'atv', body)
    }
    this.shell.visible = vehicleId === 'kart'
    this.alternate.visible = vehicleId !== 'kart'
  }

  private addExhaust(parent: THREE.Group, x: number, y: number, z: number): void {
    const geometry = new THREE.CylinderGeometry(0.1, 0.1, 0.22, 12)
    geometry.rotateX(Math.PI / 2)
    const pipe = new THREE.Mesh(geometry, DARK)
    pipe.position.set(x, y - 0.04, z)
    pipe.castShadow = false
    parent.add(pipe)

    const outer = new THREE.Mesh(BOOST_OUTER_GEOMETRY, BOOST_OUTER_MATERIAL)
    outer.position.set(x, y + 0.04, z - 0.5)
    outer.visible = false
    outer.renderOrder = 2
    parent.add(outer)
    this.boostFlames.push(outer)

    const core = new THREE.Mesh(BOOST_CORE_GEOMETRY, BOOST_CORE_MATERIAL)
    core.position.set(x, y + 0.04, z - 0.35)
    core.visible = false
    core.renderOrder = 3
    parent.add(core)
    this.boostFlames.push(core)
  }

  private buildBike(body: THREE.MeshStandardMaterial): void {
    const tireGeometry = new THREE.CylinderGeometry(0.48, 0.48, 0.18, 20)
    tireGeometry.rotateZ(Math.PI / 2)
    const rimGeometry = new THREE.CylinderGeometry(0.2, 0.2, 0.2, 14)
    rimGeometry.rotateZ(Math.PI / 2)
    for (const [z, front] of [[1.12, true], [-1.16, false]] as const) {
      const holder = new THREE.Group()
      holder.position.set(0, 0.5, z)
      const tire = new THREE.Mesh(tireGeometry, TYRE)
      const rim = new THREE.Mesh(rimGeometry, RIM)
      tire.add(rim)
      tire.castShadow = true
      holder.add(tire)
      this.alternate.add(holder)
      this.wheels.push(tire)
      if (front) this.steered.push(holder)
    }
    this.alternate.add(box(0.34, 0.2, 1.45, 0, 0.72, -0.02, DARK))
    this.alternate.add(box(0.56, 0.32, 0.7, 0, 0.93, 0.15, body))
    this.alternate.add(box(0.46, 0.15, 0.68, 0, 1.02, -0.62, DARK))
    this.alternate.add(box(0.16, 0.55, 0.14, 0, 0.88, 0.87, RIM))
    const handle = new THREE.Group()
    handle.position.set(0, 1.36, 0.92)
    handle.add(box(1.0, 0.08, 0.1, 0, 0, 0, DARK))
    handle.add(box(0.12, 0.18, 0.12, 0, 0.08, 0, body))
    this.alternate.add(handle)
    this.altSteering = handle
    this.alternate.add(box(0.34, 0.12, 0.18, 0, 0.82, 1.12, HEAD))
    this.addExhaust(this.alternate, 0.32, 0.4, -1.17)
  }

  private buildAtv(body: THREE.MeshStandardMaterial): void {
    const tireGeometry = new THREE.CylinderGeometry(0.46, 0.46, 0.32, 16)
    tireGeometry.rotateZ(Math.PI / 2)
    const rimGeometry = new THREE.CylinderGeometry(0.2, 0.2, 0.34, 12)
    rimGeometry.rotateZ(Math.PI / 2)
    for (const [x, z, front] of [[-0.88, 0.82, true], [0.88, 0.82, true], [-0.88, -0.82, false], [0.88, -0.82, false]] as const) {
      const holder = new THREE.Group()
      holder.position.set(x, 0.46, z)
      const tire = new THREE.Mesh(tireGeometry, TYRE)
      tire.add(new THREE.Mesh(rimGeometry, RIM))
      tire.castShadow = true
      holder.add(tire)
      this.alternate.add(holder)
      this.wheels.push(tire)
      if (front) this.steered.push(holder)
    }
    this.alternate.add(box(1.42, 0.32, 1.56, 0, 0.72, 0, body))
    this.alternate.add(box(1.16, 0.3, 0.68, 0, 0.94, 0.56, body))
    this.alternate.add(box(0.72, 0.16, 0.66, 0, 0.99, -0.45, DARK))
    this.alternate.add(box(0.16, 0.12, 1.28, 0.94, 0.91, 0, DARK))
    this.alternate.add(box(0.16, 0.12, 1.28, -0.94, 0.91, 0, DARK))
    this.alternate.add(box(1.6, 0.12, 0.22, 0, 0.9, 0.82, body))
    this.alternate.add(box(1.6, 0.12, 0.22, 0, 0.86, -0.82, body))
    const handle = new THREE.Group()
    handle.position.set(0, 1.18, 0.82)
    handle.add(box(1.0, 0.08, 0.1, 0, 0, 0, DARK))
    this.alternate.add(handle)
    this.altSteering = handle
    for (const x of [-0.36, 0.36]) this.addExhaust(this.alternate, x, 0.44, -0.89)
  }

  private buildRider(parent: THREE.Group, pose: VehicleId, body: THREE.MeshStandardMaterial): void {
    const suit = new THREE.MeshStandardMaterial({ color: body.color.clone().offsetHSL(0, -0.12, -0.28), roughness: 0.82 })
    const torsoGeo = new THREE.SphereGeometry(1, 14, 10)
    const torso = new THREE.Mesh(torsoGeo, suit)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.31, 14, 10), HELMET)
    const visor = box(0.42, 0.13, 0.1, 0, 0, 0, VISOR)
    const gloves = paint('#242a32')
    let shoulderY = 1.35
    let shoulderZ = -0.12
    let headY = 1.72
    let headZ = -0.1
    let handY = 1.3
    let handZ = 0.85
    let hipY = 0.92
    let hipZ = -0.42
    let kneeY = 0.64
    let kneeZ = 0.08
    let footY = 0.42
    let footZ = 0.57
    if (pose === 'bike') {
      shoulderY = 1.4; shoulderZ = 0.02; headY = 1.66; headZ = 0.38
      handY = 1.36; handZ = 0.9; hipY = 1.0; hipZ = -0.2
      kneeY = 0.78; kneeZ = -0.55; footY = 0.63; footZ = -0.84
      torso.position.set(0, 1.24, 0.02)
      torso.rotation.x = 0.28
    } else if (pose === 'atv') {
      shoulderY = 1.55; shoulderZ = -0.1; headY = 2.0; headZ = -0.1
      handY = 1.2; handZ = 0.78; hipY = 1.12; hipZ = -0.25
      kneeY = 0.78; kneeZ = -0.48; footY = 0.55; footZ = -0.58
      torso.position.set(0, 1.5, -0.14)
    } else {
      torso.position.set(0, 1.2, -0.24)
    }
    if (pose === 'kart') torso.scale.set(0.37, 0.48, 0.31)
    else if (pose === 'bike') torso.scale.set(0.34, 0.46, 0.3)
    else torso.scale.set(0.39, 0.48, 0.32)
    torso.castShadow = true
    parent.add(torso)

    head.position.set(0, headY, headZ)
    head.castShadow = true
    parent.add(head)
    visor.position.set(0, headY - 0.015, headZ + 0.255)
    parent.add(visor)
    parent.add(box(0.48, 0.055, 0.08, 0, headY + 0.2, headZ + 0.015, body))

    for (const side of [-1, 1]) {
      const shoulder = new THREE.Vector3(side * 0.27, shoulderY, shoulderZ)
      const elbow = new THREE.Vector3(side * 0.43, handY + 0.06, handZ - 0.28)
      const hand = new THREE.Vector3(side * (pose === 'atv' ? 0.48 : 0.37), handY, handZ)
      limb(parent, shoulder, elbow, 0.12, suit)
      limb(parent, elbow, hand, 0.095, suit)
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), gloves)
      glove.position.copy(hand)
      parent.add(glove)

      const hip = new THREE.Vector3(side * 0.19, hipY, hipZ)
      const knee = new THREE.Vector3(side * (pose === 'bike' ? 0.34 : 0.26), kneeY, kneeZ)
      const foot = new THREE.Vector3(side * (pose === 'atv' ? 0.62 : pose === 'bike' ? 0.39 : 0.24), footY, footZ)
      limb(parent, hip, knee, 0.15, suit)
      limb(parent, knee, foot, 0.12, DARK)
      const boot = box(0.22, 0.14, 0.34, foot.x, foot.y - 0.04, foot.z + 0.08, DARK)
      parent.add(boot)
    }
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible
    this.effects.visible = visible
  }

  setEffectsScene(scene: THREE.Scene): void {
    if (this.effects.parent !== scene) scene.add(this.effects)
  }

  /** Places the car and animates wheels, steering and a little body roll. */
  update(x: number, z: number, yaw: number, vx: number, vz: number, steer: number, seconds: number, drift = 0, y = 0, grade = 0, boosting = false): void {
    this.root.position.set(x, y, z)
    this.root.rotation.y = yaw
    const speed = Math.hypot(vx, vz)
    const lateral = vx * Math.cos(yaw) - vz * Math.sin(yaw)
    const slide = Math.max(Math.min(1, Math.max(0, drift)), Math.min(1, Math.max(0, (Math.abs(lateral) - 2.2) / 5)))
    this.spin = (this.spin + (speed * seconds) / 0.36) % (Math.PI * 2)
    for (const wheel of this.wheels) wheel.rotation.x = this.spin
    for (const holder of this.steered) holder.rotation.y = -steer * 0.42
    if (this.altSteering) this.altSteering.rotation.y = -steer * 0.3
    // Lateral speed in the car's own frame tilts the body into the slide.
    this.shell.rotation.z += (Math.max(-0.17, Math.min(0.17, -lateral * 0.024)) - this.shell.rotation.z) * Math.min(1, seconds * 10)
    this.shell.rotation.x += (-Math.atan(grade) - this.shell.rotation.x) * Math.min(1, seconds * 10)
    const alternateLean = Math.max(-0.24, Math.min(0.24, -lateral * (this.vehicleId === 'bike' ? 0.035 : 0.018)))
    this.alternate.rotation.z += (alternateLean - this.alternate.rotation.z) * Math.min(1, seconds * 10)
    this.alternate.rotation.x += (-Math.atan(grade) - this.alternate.rotation.x) * Math.min(1, seconds * 10)
    this.updatePuffs(x, z, y, yaw, vx, vz, lateral, slide, seconds)
    this.updateBoostFlames(seconds, boosting)
  }

  private updateBoostFlames(seconds: number, boosting: boolean): void {
    this.boostTime += seconds
    const pulse = 0.82 + 0.18 * (0.5 + 0.5 * Math.sin(this.boostTime * 42))
    for (let i = 0; i < this.boostFlames.length; i += 1) {
      const flame = this.boostFlames[i]
      flame.visible = boosting
      const layerScale = i % 2 === 0 ? pulse : 0.86 + pulse * 0.14
      flame.scale.setScalar(layerScale)
    }
  }

  private updatePuffs(x: number, z: number, y: number, yaw: number, vx: number, vz: number, lateral: number, slide: number, seconds: number): void {
    if (slide > 0.22) {
      this.puffClock += seconds
      while (this.puffClock >= 0.045) {
        this.puffClock -= 0.045
        this.emitPuff(x, z, y, yaw, vx, vz, lateral, -1)
        this.emitPuff(x, z, y, yaw, vx, vz, lateral, 1)
      }
    } else {
      this.puffClock = Math.min(this.puffClock, 0.045)
    }
    for (const puff of this.puffs) {
      if (puff.age >= puff.life) {
        puff.mesh.visible = false
        continue
      }
      puff.age += seconds
      const life = Math.min(1, puff.age / puff.life)
      puff.mesh.position.x += puff.vx * seconds
      puff.mesh.position.y += puff.vy * seconds
      puff.mesh.position.z += puff.vz * seconds
      puff.vy += 0.5 * seconds
      puff.mesh.scale.setScalar(0.22 + life * 1.05)
      puff.material.opacity = 0.52 * (1 - life)
      if (life >= 1) puff.mesh.visible = false
    }
  }

  dispose(): void {
    const sharedGeometries = new Set([PUFF_GEOMETRY, BOOST_OUTER_GEOMETRY, BOOST_CORE_GEOMETRY])
    const sharedMaterials = new Set<THREE.Material>([
      ...Object.values(PAINT), DARK, TYRE, RIM, SEAT, HELMET, VISOR, HEAD, TAIL, SHADOW, BOOST_OUTER_MATERIAL, BOOST_CORE_MATERIAL,
    ])
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    for (const group of [this.root, this.effects]) group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      if (!sharedGeometries.has(object.geometry)) geometries.add(object.geometry)
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) if (!sharedMaterials.has(material)) materials.add(material)
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    this.root.removeFromParent()
    this.effects.removeFromParent()
  }

  private emitPuff(x: number, z: number, y: number, yaw: number, vx: number, vz: number, lateral: number, wheelSide: number): void {
    const puff = this.puffs[this.puffIndex]
    this.puffIndex = (this.puffIndex + 1) % this.puffs.length
    if (puff.age < puff.life * 0.6) return
    const lx = wheelSide * 0.9
    const lz = -1.58
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    puff.mesh.position.set(x + cos * lx + sin * lz, y + 0.28, z - sin * lx + cos * lz)
    puff.mesh.visible = true
    puff.age = 0
    puff.life = 0.48 + Math.random() * 0.18
    const slip = Math.sign(lateral) || wheelSide
    puff.vx = -vx * 0.1 + cos * slip * 1.1 + (Math.random() - 0.5) * 0.5
    puff.vz = -vz * 0.1 - sin * slip * 1.1 + (Math.random() - 0.5) * 0.5
    puff.vy = 0.8 + Math.random() * 0.55
  }
}
