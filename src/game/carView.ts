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

function box(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  return mesh
}

/**
 * One car body. Local +Z is forward, matching the physics yaw (`forward = (sin yaw, cos yaw)`).
 * The mesh never moves on its own: the gameplay root owns the world transform.
 */
export class CarView {
  readonly root = new THREE.Group()
  private readonly shell = new THREE.Group()
  private readonly wheels: THREE.Mesh[] = []
  private readonly steered: THREE.Group[] = []
  private spin = 0

  constructor(color: string) {
    const body = paint(color)
    this.root.add(this.shell)

    this.shell.add(box(1.86, 0.4, 4.15, 0, 0.54, 0, body))
    this.shell.add(box(1.72, 0.2, 1.3, 0, 0.78, 1.35, body))
    this.shell.add(box(1.9, 0.1, 0.5, 0, 0.32, 1.98, DARK))
    this.shell.add(box(1.7, 0.14, 0.42, 0, 0.32, -2.02, DARK))
    this.shell.add(box(0.1, 0.14, 2.2, 0.93, 0.32, 0, DARK))
    this.shell.add(box(0.1, 0.14, 2.2, -0.93, 0.32, 0, DARK))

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
  }

  /** Places the car and animates wheels, steering and a little body roll. */
  update(x: number, z: number, yaw: number, vx: number, vz: number, steer: number, seconds: number): void {
    this.root.position.set(x, 0, z)
    this.root.rotation.y = yaw
    const speed = Math.hypot(vx, vz)
    this.spin = (this.spin + (speed * seconds) / 0.36) % (Math.PI * 2)
    for (const wheel of this.wheels) wheel.rotation.x = this.spin
    for (const holder of this.steered) holder.rotation.y = steer * 0.42
    // Lateral speed in the car's own frame tilts the body into the slide.
    const lateral = vx * Math.cos(yaw) - vz * Math.sin(yaw)
    this.shell.rotation.z += (Math.max(-0.07, Math.min(0.07, -lateral * 0.012)) - this.shell.rotation.z) * Math.min(1, seconds * 8)
  }
}
