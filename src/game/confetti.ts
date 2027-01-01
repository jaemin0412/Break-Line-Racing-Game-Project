import * as THREE from 'three'

const COUNT = 260
const LIFE = 5.2
const COLORS = ['#d9ff63', '#50ddff', '#ff5a7a', '#ffd34d', '#ffffff', '#a77bff']
type Piece = { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; angle: number; tilt: number; sway: number }

/** 결승선 양쪽에서 터지는 종이 꽃가루. 인스턴스 메시 하나로 그린다. */
export class Confetti {
  private readonly mesh: THREE.InstancedMesh
  private readonly pieces: Piece[] = []
  private readonly placer = new THREE.Object3D()
  private age = LIFE

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.26), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), COUNT)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    const color = new THREE.Color()
    for (let i = 0; i < COUNT; i += 1) this.mesh.setColorAt(i, color.set(COLORS[i % COLORS.length]))
  }

  setScene(scene: THREE.Scene): void {
    scene.add(this.mesh)
    this.clear()
  }

  clear(): void {
    this.age = LIFE
    this.mesh.count = 0
  }

  /** `origin`은 결승선 가운데, `yaw`는 진행 방향, `half`는 도로 절반 폭이다. */
  burst(origin: { x: number; y: number; z: number; yaw: number }, half: number): void {
    const forward = { x: Math.sin(origin.yaw), z: Math.cos(origin.yaw) }
    const right = { x: Math.cos(origin.yaw), z: -Math.sin(origin.yaw) }
    this.pieces.length = 0
    for (let i = 0; i < COUNT; i += 1) {
      const side = i % 2 === 0 ? 1 : -1
      const across = -side * (1 + Math.random() * 7)
      const along = 4 + Math.random() * 17
      this.pieces.push({
        x: origin.x + right.x * side * half + forward.x * Math.random() * 3, y: origin.y + 1 + Math.random() * 2, z: origin.z + right.z * side * half + forward.z * Math.random() * 3,
        vx: right.x * across + forward.x * along, vy: 7 + Math.random() * 8, vz: right.z * across + forward.z * along,
        spin: 4 + Math.random() * 9, angle: Math.random() * 6.28, tilt: Math.random() * 6.28, sway: Math.random() * 6.28,
      })
    }
    this.age = 0
    this.mesh.count = COUNT
  }

  update(seconds: number): void {
    if (this.age >= LIFE) return
    this.age += seconds
    if (this.age >= LIFE) {
      this.clear()
      return
    }
    // 마지막 0.8초 동안 작아지며 사라진다.
    const scale = Math.min(1, (LIFE - this.age) / 0.8)
    const drag = Math.exp(-seconds * 1.5)
    this.pieces.forEach((piece, i) => {
      piece.vx *= drag
      piece.vz *= drag
      piece.vy = Math.max(-2.3, piece.vy * drag - 9 * seconds)
      piece.x += (piece.vx + Math.sin(this.age * 2.6 + piece.sway) * 0.8) * seconds
      piece.y += piece.vy * seconds
      piece.z += (piece.vz + Math.cos(this.age * 2.2 + piece.sway) * 0.8) * seconds
      piece.angle += piece.spin * seconds
      this.placer.position.set(piece.x, piece.y, piece.z)
      this.placer.rotation.set(piece.angle, piece.tilt, piece.angle * 0.6)
      this.placer.scale.setScalar(scale)
      this.placer.updateMatrix()
      this.mesh.setMatrixAt(i, this.placer.matrix)
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
