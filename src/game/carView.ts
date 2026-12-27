import * as THREE from 'three'

export const SEAT_COLORS = { p1: '#ff6b4a', p2: '#38d6ff' } as const

const PAINT: Record<string, THREE.MeshStandardMaterial> = {}

function paint(color: string): THREE.MeshStandardMaterial {
  if (!PAINT[color]) PAINT[color] = new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.34 })
  return PAINT[color]
}

const DARK = new THREE.MeshStandardMaterial({ color: '#171a24', metalness: 0.3, roughness: 0.72 })
const GLASS = new THREE.MeshStandardMaterial({ color: '#0c1524', metalness: 0.85, roughness: 0.12 })
const TYRE = new THREE.MeshStandardMaterial({ color: '#0d0e12', roughness: 0.95 })
const RIM = new THREE.MeshStandardMaterial({ color: '#aebbd0', metalness: 0.9, roughness: 0.28 })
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

type DriftPuff = { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; age: number; life: number; vx: number; vz: number; vy: number }
const PUFF_GEOMETRY = new THREE.SphereGeometry(0.24, 7, 5)

/**
 * One car body. Local +Z is forward, matching the physics yaw (`forward = (sin yaw, cos yaw)`).
 * The mesh never moves on its own: the gameplay root owns the world transform.
 */
export class CarView {
  readonly root = new THREE.Group()
  readonly effects = new THREE.Group()
  private readonly shell = new THREE.Group()
  private readonly wheels: THREE.Mesh[] = []
  private readonly steered: THREE.Group[] = []
  private readonly puffs: DriftPuff[] = []
  private readonly boostFlames: THREE.Mesh[] = []
  private puffClock = 0
  private puffIndex = 0
  private spin = 0
  private boostTime = 0

  constructor(color: string) {
    const body = paint(color)
    this.root.add(this.shell)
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

    const exhaustGeometry = new THREE.CylinderGeometry(0.1, 0.1, 0.22, 12)
    exhaustGeometry.rotateX(Math.PI / 2)
    for (const x of [-0.56, 0.56]) {
      const exhaust = new THREE.Mesh(exhaustGeometry, DARK)
      exhaust.position.set(x, 0.34, -2.13)
      exhaust.castShadow = false
      this.shell.add(exhaust)

      const outer = new THREE.Mesh(BOOST_OUTER_GEOMETRY, BOOST_OUTER_MATERIAL)
      outer.position.set(x, 0.38, -2.63)
      outer.visible = false
      outer.renderOrder = 2
      this.shell.add(outer)
      this.boostFlames.push(outer)

      const core = new THREE.Mesh(BOOST_CORE_GEOMETRY, BOOST_CORE_MATERIAL)
      core.position.set(x, 0.38, -2.48)
      core.visible = false
      core.renderOrder = 3
      this.shell.add(core)
      this.boostFlames.push(core)
    }

    // Cabin is glass; the roof panel keeps the silhouette readable from above.
    this.shell.add(box(1.5, 0.44, 1.9, 0, 0.95, -0.22, GLASS))
    this.shell.add(box(1.36, 0.08, 1.62, 0, 1.2, -0.3, body))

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
    for (const holder of this.steered) holder.rotation.y = steer * 0.42
    // Lateral speed in the car's own frame tilts the body into the slide.
    this.shell.rotation.z += (Math.max(-0.17, Math.min(0.17, -lateral * 0.024)) - this.shell.rotation.z) * Math.min(1, seconds * 10)
    this.shell.rotation.x += (-Math.atan(grade) - this.shell.rotation.x) * Math.min(1, seconds * 10)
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
