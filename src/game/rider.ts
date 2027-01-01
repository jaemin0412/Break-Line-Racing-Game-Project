import * as THREE from 'three'

/** 엉덩이, 손, 발의 목표 위치. 차체 좌표(+Z가 앞, +X가 화면 왼쪽)이고 배열은 [+X쪽, -X쪽]이다. */
export type RiderAnchors = {
  /** 사람 크기 배율. 1이면 키 1.75 m. */
  scale: number
  hip: readonly [number, number, number]
  /** 상체를 앞으로 숙이는 각도(라디안). 음수면 뒤로 기댄다. */
  crouch: number
  hand: readonly [number, number, number]
  foot: readonly [number, number, number]
  /** 팔꿈치와 무릎이 향하는 쪽. */
  elbow: readonly [number, number, number]
  knee: readonly [number, number, number]
}

/** 매 프레임 바뀌는 자세. 좌우는 +가 오른쪽(-X)이다. */
export type RiderMotion = { steer: number; lean: number; pitch: number; tuck: number }

const UPPER_ARM = 0.29
const FOREARM = 0.27
const THIGH = 0.44
const SHIN = 0.43
const SPINE = 0.46
const SHOULDER_HALF = 0.185
const HIP_HALF = 0.095

// 드라이버 GLB(키 1)의 관절 위치. scripts/build-vehicle-models.mjs 의 JOINTS 와 같아야 한다.
const HEIGHT = 1.75
const MODEL = {
  hip: new THREE.Vector3(0.055, 0.495, -0.008), pelvis: new THREE.Vector3(0, 0.5, -0.008), chest: new THREE.Vector3(0, 0.6, -0.01),
  neck: new THREE.Vector3(0, 0.845, -0.01), shoulder: new THREE.Vector3(0.118, 0.782, -0.034),
  upperArm: 0.144, forearm: 0.143, palm: 0.166, knuckle: 0.18, thigh: 0.222, shin: 0.214,
}
/** 손가락이 손잡이를 감싸 쥐는 각도. */
const GRIP = 1.75
/** 팔다리가 목표에 조금 모자라면 이만큼까지 늘린다. */
const STRETCH = 1.1

type Ring = [y: number, rx: number, rz: number, z: number, color: THREE.Color]

const DARK = new THREE.Color('#15171c')
const LIGHT = new THREE.Color('#e9ebee')
const VISOR = new THREE.MeshPhysicalMaterial({ color: '#0b1016', metalness: 0.55, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04 })
const SUIT = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.58, metalness: 0, sheen: 0.35, sheenRoughness: 0.5 })
const HELMET = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 })

/** 타원 단면을 이어 붙여 끝이 막힌 매끈한 덩어리를 만든다. */
function loft(rings: Ring[], around = 14): THREE.BufferGeometry {
  const position: number[] = []
  const color: number[] = []
  const index: number[] = []
  const put = (x: number, y: number, z: number, c: THREE.Color) => { position.push(x, y, z); color.push(c.r, c.g, c.b) }
  for (const [y, rx, rz, z, c] of rings) {
    for (let i = 0; i < around; i += 1) {
      const a = i / around * Math.PI * 2
      put(Math.cos(a) * rx, y, Math.sin(a) * rz + z, c)
    }
  }
  for (let r = 0; r < rings.length - 1; r += 1) for (let i = 0; i < around; i += 1) {
    const a = r * around + i
    const b = r * around + (i + 1) % around
    index.push(a, a + around, b, b, a + around, b + around)
  }
  for (const [ring, up] of [[0, false], [rings.length - 1, true]] as const) {
    const [y, rx, , z, c] = rings[ring]
    const centre = position.length / 3
    put(0, y + (up ? 1 : -1) * rx * 0.45, z, c)
    for (let i = 0; i < around; i += 1) {
      const a = ring * around + i
      const b = ring * around + (i + 1) % around
      index.push(...(up ? [a, centre, b] : [a, b, centre]))
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** 같은 색의 부품은 네 대가 나눠 쓴다. */
type Kit = { torso: THREE.BufferGeometry; upperArm: THREE.BufferGeometry; forearm: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry; boot: THREE.BufferGeometry; helmet: THREE.BufferGeometry; visor: THREE.BufferGeometry }
const KITS = new Map<string, Kit>()

/** 턱이 앞으로 나온 풀페이스 헬멧의 표면. */
function helmetPoint(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const front = Math.max(0, z)
  const low = THREE.MathUtils.smoothstep(-y, -0.05, 0.6)
  return out.set(
    x * (0.137 - 0.012 * low),
    Math.max(y, -0.86) * 0.158,
    z * (0.165 - 0.018 * low * (1 - front)) + front * low * 0.034 - THREE.MathUtils.smoothstep(y, 0.2, 1) * 0.008,
  )
}

function helmetPatch(columns: number, rows: number, fromAngle: number, toAngle: number, fromY: number, toY: number, lift: number, paint: (angle: number, y: number) => THREE.Color): THREE.BufferGeometry {
  const position: number[] = []
  const color: number[] = []
  const index: number[] = []
  const point = new THREE.Vector3()
  for (let r = 0; r <= rows; r += 1) for (let c = 0; c <= columns; c += 1) {
    const polar = Math.acos(THREE.MathUtils.clamp(toY, -1, 1)) + (Math.acos(THREE.MathUtils.clamp(fromY, -1, 1)) - Math.acos(THREE.MathUtils.clamp(toY, -1, 1))) * r / rows
    const angle = fromAngle + (toAngle - fromAngle) * c / columns
    const y = Math.cos(polar)
    helmetPoint(Math.sin(polar) * Math.sin(angle), y, Math.sin(polar) * Math.cos(angle), point).multiplyScalar(1 + lift)
    position.push(point.x, point.y, point.z)
    const shade = paint(angle, y)
    color.push(shade.r, shade.g, shade.b)
    if (r < rows && c < columns) {
      const a = r * (columns + 1) + c
      index.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

function kitFor(hex: string): Kit {
  const cached = KITS.get(hex)
  if (cached) return cached
  const main = new THREE.Color(hex)
  const deep = main.clone().multiplyScalar(0.55)
  const kit: Kit = {
    // 골반에서 목까지. 가슴은 앞으로, 등은 살짝 굽어 있다.
    torso: loft([
      [-0.07, 0.125, 0.1, 0, DARK], [0.02, 0.155, 0.118, 0, DARK], [0.075, 0.148, 0.112, 0.004, DARK], [0.08, 0.148, 0.112, 0.004, LIGHT],
      [0.1, 0.145, 0.11, 0.006, LIGHT], [0.105, 0.145, 0.11, 0.006, main], [0.2, 0.15, 0.115, 0.012, main], [0.31, 0.178, 0.128, 0.012, main],
      [0.38, 0.196, 0.124, 0.004, main], [0.385, 0.196, 0.123, 0.003, LIGHT], [0.4, 0.194, 0.118, 0, LIGHT], [0.405, 0.193, 0.117, 0, DARK],
      [0.455, 0.165, 0.092, -0.008, DARK], [0.49, 0.092, 0.075, -0.004, DARK], [0.52, 0.062, 0.062, 0.004, DARK], [0.57, 0.058, 0.06, 0.012, DARK],
    ], 20),
    upperArm: loft([[-0.02, 0.066, 0.07, 0, main], [0.05, 0.068, 0.07, 0, main], [0.13, 0.056, 0.058, 0, main], [0.135, 0.056, 0.058, 0, LIGHT], [0.16, 0.054, 0.056, 0, LIGHT], [0.165, 0.054, 0.056, 0, DARK], [0.25, 0.048, 0.05, 0, DARK], [0.3, 0.046, 0.048, 0, DARK]]),
    // 끝의 짙은 덩어리가 장갑이다.
    forearm: loft([[-0.01, 0.047, 0.049, 0, DARK], [0.04, 0.05, 0.051, 0, main], [0.13, 0.043, 0.044, 0, main], [0.18, 0.037, 0.037, 0, deep], [0.185, 0.044, 0.043, 0, LIGHT], [0.21, 0.042, 0.041, 0, LIGHT], [0.215, 0.041, 0.04, 0, DARK], [0.25, 0.046, 0.036, 0, DARK], [0.3, 0.05, 0.04, 0.004, DARK], [0.335, 0.038, 0.034, 0.008, DARK]]),
    thigh: loft([[-0.04, 0.084, 0.09, 0, DARK], [0.06, 0.088, 0.093, 0, main], [0.2, 0.077, 0.081, 0, main], [0.28, 0.068, 0.071, 0, main], [0.285, 0.068, 0.071, 0, LIGHT], [0.305, 0.066, 0.069, 0, LIGHT], [0.31, 0.066, 0.069, 0, DARK], [0.4, 0.06, 0.066, 0.004, DARK], [0.45, 0.056, 0.062, 0.006, DARK]]),
    shin: loft([[-0.02, 0.058, 0.062, 0.004, DARK], [0.05, 0.06, 0.066, 0, DARK], [0.09, 0.06, 0.066, -0.008, main], [0.16, 0.058, 0.064, -0.01, main], [0.2, 0.054, 0.06, -0.006, deep], [0.205, 0.062, 0.066, -0.004, DARK], [0.225, 0.061, 0.065, -0.004, DARK], [0.32, 0.048, 0.054, 0, DARK], [0.41, 0.046, 0.056, 0.004, DARK]]),
    // 발목이 원점이고 +Y가 발끝이다.
    boot: loft([[-0.07, 0.036, 0.044, 0.03, DARK], [-0.03, 0.044, 0.056, 0.022, DARK], [0.03, 0.045, 0.054, 0.024, DARK], [0.09, 0.048, 0.042, 0.036, DARK], [0.095, 0.048, 0.041, 0.036, LIGHT], [0.11, 0.048, 0.038, 0.038, LIGHT], [0.115, 0.048, 0.037, 0.038, DARK], [0.16, 0.044, 0.03, 0.044, DARK], [0.19, 0.032, 0.024, 0.048, DARK]]),
    helmet: helmetPatch(44, 26, -Math.PI, Math.PI, -1, 1, 0, (angle, y) => {
      if (y < -0.8) return DARK
      const side = Math.abs(Math.sin(angle)) * Math.sqrt(1 - y * y)
      if (side < 0.2 || (y > 0.02 && y < 0.2 && Math.abs(angle) > 1.35)) return main
      if (side < 0.29) return DARK
      return LIGHT
    }),
    visor: helmetPatch(20, 6, -1.28, 1.28, -0.16, 0.42, 0.022, () => LIGHT),
  }
  KITS.set(hex, kit)
  return kit
}

const Y = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)
/** 모델 드라이버의 형상과 재질. 여러 대가 나눠 쓴다. */
const SHARED = new Set<unknown>()

type LimbBones = { upper: THREE.Object3D; lower: THREE.Object3D; end: THREE.Object3D }
type Skeleton = { pelvis: THREE.Object3D; chest: THREE.Object3D; head: THREE.Object3D; arms: LimbBones[]; legs: LimbBones[]; skin: THREE.SkinnedMesh }

/**
 * 차에 앉은 드라이버. 손은 핸들, 발은 페달이나 발판에 붙어 있고 팔다리는 두 마디 IK로 따라간다.
 * 모든 좌표는 부모(차체) 기준이다.
 */
export class Rider {
  readonly group = new THREE.Group()
  private readonly torso: THREE.Mesh
  private readonly head = new THREE.Group()
  private readonly arms: { upper: THREE.Mesh; lower: THREE.Mesh }[] = []
  private readonly legs: { upper: THREE.Mesh; lower: THREE.Mesh; boot: THREE.Mesh }[] = []
  private readonly plate: THREE.Mesh
  private readonly hip = new THREE.Vector3()
  private readonly from = new THREE.Vector3()
  private readonly to = new THREE.Vector3()
  private readonly joint = new THREE.Vector3()
  private readonly pole = new THREE.Vector3()
  private readonly spine = new THREE.Quaternion()
  private readonly basis = new THREE.Matrix4()
  private readonly ax = new THREE.Vector3()
  private readonly ay = new THREE.Vector3()
  private readonly az = new THREE.Vector3()
  private readonly euler = new THREE.Euler()
  private readonly turn = new THREE.Quaternion()
  private readonly waist = new THREE.Quaternion()
  private skeleton: Skeleton | null = null

  constructor(color: string, number: number, private readonly anchors: RiderAnchors) {
    const kit = kitFor(color)
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = this.group): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }
    this.torso = add(kit.torso, SUIT)
    add(kit.helmet, HELMET, this.head)
    add(kit.visor, VISOR, this.head).castShadow = false
    this.group.add(this.head)
    for (let side = 0; side < 2; side += 1) {
      this.arms.push({ upper: add(kit.upperArm, SUIT), lower: add(kit.forearm, SUIT) })
      this.legs.push({ upper: add(kit.thigh, SUIT), lower: add(kit.shin, SUIT), boot: add(kit.boot, SUIT) })
    }
    this.plate = add(numberPlateGeometry(), numberMaterial(number), this.torso)
    this.plate.castShadow = false
    this.group.traverse(object => { if (object instanceof THREE.Mesh || object === this.head) object.scale.setScalar(object.parent === this.group ? anchors.scale : 1) })
    this.pose({ steer: 0, lean: 0, pitch: 0, tuck: 0 }, null)
  }

  /** 코드로 만든 몸이나 앞의 드라이버를 GLB 드라이버로 바꾼다. `model`은 이 드라이버만 쓰는 복제본이어야 한다. 뼈가 모자라면 그대로 둔다. */
  useModel(model: THREE.Object3D): boolean {
    const bone = (name: string) => model.getObjectByName(name)
    let skin: THREE.SkinnedMesh | null = null
    model.traverse(object => { if (object instanceof THREE.SkinnedMesh) skin = object })
    const [pelvis, chest, head] = ['pelvis', 'chest', 'head'].map(bone)
    const limbs = (names: readonly string[]) => ['l', 'r'].map(side => {
      const [upper, lower, end] = names.map(name => bone(`${name}_${side}`))
      return upper && lower && end ? { upper, lower, end } : null
    })
    const arms = limbs(['upperarm', 'forearm', 'fingers'])
    const legs = limbs(['thigh', 'shin', 'boot'])
    if (!skin || !pelvis || !chest || !head || arms.includes(null) || legs.includes(null)) return false
    const mesh = skin as THREE.SkinnedMesh
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      object.castShadow = true
      object.receiveShadow = true
      SHARED.add(object.geometry)
    })
    // 경계가 T자 자세 기준이라 화면 밖 판정에 쓸 수 없다.
    mesh.frustumCulled = false
    this.skeleton?.skin.skeleton.dispose()
    this.group.clear()
    this.group.add(model)
    // 뼈의 크기가 모델(키 1)을 차체 좌표로 키운다.
    const unit = HEIGHT * this.anchors.scale
    for (const object of [pelvis, chest, head, ...[...arms, ...legs].flatMap(limb => [limb!.upper, limb!.lower, limb!.end])]) object.scale.setScalar(unit)
    this.plate.removeFromParent()
    this.plate.geometry = modelPlateGeometry()
    this.plate.scale.setScalar(1)
    chest.add(this.plate)
    this.skeleton = { pelvis, chest, head, arms: arms as LimbBones[], legs: legs as LimbBones[], skin: mesh }
    this.pose({ steer: 0, lean: 0, pitch: 0, tuck: 0 }, null)
    return true
  }

  /** 뼈 행렬 텍스처는 드라이버마다 따로 있다. 형상은 나눠 쓰므로 남긴다. */
  dispose(): void {
    this.skeleton?.skin.skeleton.dispose()
  }

  /** `grips`는 조향으로 움직인 손 위치 [+X쪽, -X쪽]. 없으면 기본 위치를 쓴다. */
  pose(motion: RiderMotion, grips: readonly [THREE.Vector3, THREE.Vector3] | null): void {
    const { scale, hip, crouch, hand, foot, elbow, knee } = this.anchors
    this.hip.set(hip[0] - motion.lean * 0.12 * scale, hip[1] - Math.abs(motion.lean) * 0.02, hip[2])
    // 숙임, 코너 안쪽으로 비틀기, 안쪽으로 기울기.
    this.spine.setFromEuler(this.euler.set(crouch + motion.pitch + motion.tuck * 0.2, -motion.steer * 0.16, motion.lean * 0.42, 'YXZ'))
    if (this.skeleton) {
      this.poseModel(this.skeleton, motion, grips)
      return
    }
    this.torso.position.copy(this.hip)
    this.torso.quaternion.copy(this.spine)
    this.head.position.set(0, SPINE + 0.215, 0.035).multiplyScalar(scale).applyQuaternion(this.spine).add(this.hip)
    // 머리는 상체보다 덜 기울고 가려는 쪽을 본다.
    this.head.quaternion.setFromEuler(this.euler.set(Math.max(0, crouch) * 0.12 + motion.tuck * 0.1, -motion.steer * 0.42, motion.lean * 0.12, 'YXZ'))
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? 1 : -1
      this.from.set(side * SHOULDER_HALF, SPINE - 0.045, 0).multiplyScalar(scale).applyQuaternion(this.spine).add(this.hip)
      if (grips) this.to.copy(grips[i])
      else this.to.set(side * hand[0], hand[1], hand[2])
      this.pole.set(side * elbow[0], elbow[1], elbow[2])
      this.limb(this.arms[i].upper, this.arms[i].lower, UPPER_ARM * scale, (FOREARM + 0.03) * scale)
      this.from.set(side * HIP_HALF, 0, 0.02).multiplyScalar(scale).applyQuaternion(this.spine).add(this.hip)
      this.to.set(side * foot[0], foot[1], foot[2])
      // 코너 안쪽 무릎을 벌린다.
      this.pole.set(side * (knee[0] + Math.max(0, -side * motion.lean) * 1.4), knee[1], knee[2])
      const leg = this.legs[i]
      this.limb(leg.upper, leg.lower, THIGH * scale, SHIN * scale)
      leg.boot.position.copy(this.to)
      this.orient(leg.boot, this.ay.set(side * 0.12, -0.2, 1).normalize(), this.pole.set(0, -1, 0))
    }
  }

  private poseModel(bones: Skeleton, motion: RiderMotion, grips: readonly [THREE.Vector3, THREE.Vector3] | null): void {
    const { scale, crouch, hand, foot, elbow, knee } = this.anchors
    const unit = HEIGHT * scale
    // 골반은 상체의 절반만 숙여 허리가 굽는다.
    this.waist.setFromEuler(this.euler.set((crouch + motion.pitch) * 0.5, 0, motion.lean * 0.3, 'YXZ'))
    const place = (bone: THREE.Object3D, point: THREE.Vector3, base: THREE.Vector3, origin: THREE.Vector3, turn: THREE.Quaternion) =>
      bone.position.subVectors(point, base).multiplyScalar(unit).applyQuaternion(turn).add(origin)
    // 기준점은 양쪽 고관절의 가운데다.
    bones.pelvis.position.set(0, MODEL.pelvis.y - MODEL.hip.y, 0).multiplyScalar(unit).applyQuaternion(this.waist).add(this.hip)
    bones.pelvis.quaternion.copy(this.waist)
    place(bones.chest, MODEL.chest, MODEL.pelvis, bones.pelvis.position, this.waist)
    bones.chest.quaternion.copy(this.spine)
    place(bones.head, MODEL.neck, MODEL.chest, bones.chest.position, this.spine)
    // 머리는 상체보다 덜 기울고 가려는 쪽을 본다.
    bones.head.quaternion.setFromEuler(this.euler.set(Math.max(0, crouch) * 0.3 + motion.tuck * 0.1, -motion.steer * 0.42, motion.lean * 0.12, 'YXZ'))
    for (let i = 0; i < 2; i += 1) {
      const side = i === 0 ? 1 : -1
      const arm = bones.arms[i]
      this.from.copy(MODEL.shoulder).sub(MODEL.chest)
      this.from.x *= side
      this.from.multiplyScalar(unit).applyQuaternion(this.spine).add(bones.chest.position)
      if (grips) this.to.copy(grips[i])
      else this.to.set(side * hand[0], hand[1], hand[2])
      this.pole.set(side * elbow[0], elbow[1], elbow[2])
      // 손목이 아니라 손바닥 가운데가 손잡이에 온다.
      this.limb(arm.upper, arm.lower, MODEL.upperArm * unit, MODEL.palm * unit, unit)
      arm.end.position.set(0, MODEL.knuckle * arm.lower.scale.y, 0).applyQuaternion(arm.lower.quaternion).add(arm.lower.position)
      arm.end.quaternion.multiplyQuaternions(arm.lower.quaternion, this.turn.setFromAxisAngle(Z, side * GRIP))
      const leg = bones.legs[i]
      this.from.set(side * MODEL.hip.x, 0, 0).multiplyScalar(unit).applyQuaternion(this.waist).add(this.hip)
      this.to.set(side * foot[0], foot[1], foot[2])
      this.pole.set(side * (knee[0] + Math.max(0, -side * motion.lean) * 1.4), knee[1], knee[2])
      this.limb(leg.upper, leg.lower, MODEL.thigh * unit, MODEL.shin * unit, unit)
      leg.end.position.copy(this.to)
      this.orient(leg.end, this.ay.set(side * 0.12, -0.2, 1).normalize(), this.pole.set(0, -1, 0))
    }
  }

  /** `from`에서 `to`까지 두 마디를 놓는다. 닿지 않으면 팔다리를 뻗은 채 목표 쪽을 향한다. `unit`을 주면 모자란 만큼 조금 늘린다. */
  private limb(upper: THREE.Object3D, lower: THREE.Object3D, a: number, b: number, unit = 0): void {
    if (unit) {
      const stretch = THREE.MathUtils.clamp(this.to.distanceTo(this.from) / ((a + b) * 0.99), 1, STRETCH)
      a *= stretch
      b *= stretch
      upper.scale.y = lower.scale.y = unit * stretch
    }
    const direction = this.ax.subVectors(this.to, this.from)
    const distance = Math.min(Math.max(direction.length(), 1e-4), (a + b) * 0.998)
    direction.normalize()
    this.to.copy(this.from).addScaledVector(direction, distance)
    const along = (a * a - b * b + distance * distance) / (2 * distance)
    const out = Math.sqrt(Math.max(0, a * a - along * along))
    this.pole.addScaledVector(direction, -this.pole.dot(direction)).normalize()
    this.joint.copy(this.from).addScaledVector(direction, along).addScaledVector(this.pole, out)
    upper.position.copy(this.from)
    this.orient(upper, this.ay.subVectors(this.joint, this.from).normalize(), this.pole)
    lower.position.copy(this.joint)
    this.orient(lower, this.ay.subVectors(this.to, this.joint).normalize(), this.pole)
  }

  /** 부품의 +Y를 `up`으로, +Z를 되도록 `front`로 돌린다. */
  private orient(mesh: THREE.Object3D, up: THREE.Vector3, front: THREE.Vector3): void {
    this.az.copy(front).addScaledVector(up, -front.dot(up))
    if (this.az.lengthSq() < 1e-6) this.az.copy(Math.abs(up.y) > 0.9 ? this.az.set(0, 0, 1) : Y).addScaledVector(up, -this.az.dot(up))
    this.az.normalize()
    mesh.quaternion.setFromRotationMatrix(this.basis.makeBasis(new THREE.Vector3().crossVectors(up, this.az), up, this.az))
  }
}

let plateGeometry: THREE.BufferGeometry | null = null
/** 등의 곡면을 따라 휜 번호판. */
function numberPlateGeometry(): THREE.BufferGeometry {
  if (plateGeometry) return plateGeometry
  const geometry = new THREE.PlaneGeometry(0.19, 0.17, 8, 4)
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i)
    const y = position.getY(i) + 0.285
    const wide = THREE.MathUtils.lerp(0.15, 0.185, THREE.MathUtils.smoothstep(y, 0.2, 0.37))
    const deep = THREE.MathUtils.lerp(0.115, 0.126, THREE.MathUtils.smoothstep(y, 0.2, 0.31))
    position.setXYZ(i, -x, y, 0.012 - deep * Math.sqrt(1 - (x / wide) ** 2) - 0.006)
  }
  geometry.computeVertexNormals()
  plateGeometry = geometry
  return geometry
}

let modelPlate: THREE.BufferGeometry | null = null
/** GLB 드라이버의 등에 맞춘 번호판. 가슴 뼈 기준이고 단위는 모델(키 1)이다. */
function modelPlateGeometry(): THREE.BufferGeometry {
  if (modelPlate) return modelPlate
  const geometry = new THREE.PlaneGeometry(0.12, 0.108, 6, 4)
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i)
    const y = position.getY(i) + 0.118
    const back = THREE.MathUtils.lerp(0.079, 0.095, THREE.MathUtils.smoothstep(y, 0.05, 0.14))
    position.setXYZ(i, -x, y, 0.01 - back - 0.004 + (x / 0.06) ** 2 * 0.004)
  }
  geometry.computeVertexNormals()
  modelPlate = geometry
  return geometry
}

const NUMBER_MATERIALS = new Map<number, THREE.Material>()
function numberMaterial(number: number): THREE.Material {
  const cached = NUMBER_MATERIALS.get(number)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f4f5f6'
  g.beginPath()
  g.roundRect(4, 4, 120, 120, 22)
  g.fill()
  g.fillStyle = '#14161b'
  g.font = 'italic 900 112px "Arial Black", Arial, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(String(number), 60, 70)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const material = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.6 })
  NUMBER_MATERIALS.set(number, material)
  return material
}

/** 여러 대가 나눠 쓰는 자원이라 차를 지울 때 해제하면 안 된다. */
export function isRiderResource(resource: unknown): boolean {
  if (resource === SUIT || resource === HELMET || resource === VISOR || resource === plateGeometry || resource === modelPlate || SHARED.has(resource)) return true
  for (const material of NUMBER_MATERIALS.values()) if (material === resource) return true
  for (const kit of KITS.values()) if (Object.values(kit).includes(resource as THREE.BufferGeometry)) return true
  return false
}
