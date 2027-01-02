import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { assetUrl } from '../engine/assets'
import { DEFAULT_DRIVER_ID, type DriverId } from './drivers'
import { Rider, isRiderResource } from './rider'
import { CAR_SCALE, VEHICLE_MODELS, driverFile, modelFiles, type PaintKey, type VehicleModelSpec } from './vehicleModels'
import type { VehicleId } from './vehicles'

export const SEAT_COLORS = { p1: '#ff6b4a', p2: '#38d6ff', p3: '#ffd84a', p4: '#b68cff' } as const

/** 가장자리로 갈수록 옅어지는 차체 아래 그림자. 단색 판이면 사각형이 그대로 보인다. */
function contactShadowTexture(): THREE.DataTexture {
  const size = 32
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const edge = (value: number) => Math.min(1, Math.max(0, (1 - Math.abs((value + 0.5) / size * 2 - 1)) / 0.55))
      const shade = Math.round((edge(x) * edge(y)) ** 1.3 * 255)
      pixels.set([shade, shade, shade, 255], (y * size + x) * 4)
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size)
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

function paint(color: string): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color, metalness: 0.85, roughness: 0.15, clearcoat: 0.92, clearcoatRoughness: 0.12 })
}

const DARK = new THREE.MeshStandardMaterial({ color: '#171a24', metalness: 0.3, roughness: 0.72 })
const TYRE = new THREE.MeshStandardMaterial({ color: '#0d0e12', roughness: 0.95 })
const RIM = new THREE.MeshStandardMaterial({ color: '#aebbd0', metalness: 0.9, roughness: 0.28 })
const SEAT = new THREE.MeshStandardMaterial({ color: '#252a34', roughness: 0.9 })
const HEAD = new THREE.MeshStandardMaterial({ color: '#fff8dd', emissive: '#fff1b8', emissiveIntensity: 2.4, toneMapped: false })
const TAIL = new THREE.MeshStandardMaterial({ color: '#ff3654', emissive: '#ff2244', emissiveIntensity: 2.6, toneMapped: false })
const SHADOW = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.55, depthWrite: false, alphaMap: contactShadowTexture() })
/** 배기구에서 끝으로 갈수록 식는 불꽃. 가장자리는 시선 각도로 흐린다. */
const FLAME_TIME = { value: 0 }
const FLAME_MATERIAL = new THREE.ShaderMaterial({
  uniforms: { uTime: FLAME_TIME },
  vertexShader: /* glsl */`
    varying float vAlong; varying float vFacing; varying vec3 vPlace;
    uniform float uTime;
    void main() {
      vAlong = -position.z;
      vec3 p = position;
      p.xy *= 1.0 + sin(uTime * 60.0 + position.z * 14.0) * 0.12 * vAlong;
      vPlace = p;
      vec4 view = modelViewMatrix * vec4(p, 1.0);
      vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: /* glsl */`
    varying float vAlong; varying float vFacing; varying vec3 vPlace;
    uniform float uTime;
    void main() {
      float flicker = 0.78 + 0.22 * sin(vPlace.z * 30.0 + uTime * 95.0) * sin(uTime * 41.0 + vPlace.x * 20.0);
      float body = pow(clamp(vFacing, 0.0, 1.0), 1.6) * pow(max(0.0, 1.0 - vAlong), 1.25) * smoothstep(0.0, 0.05, vAlong);
      vec3 color = mix(vec3(0.55, 0.85, 1.9), vec3(2.4, 0.62, 0.12), smoothstep(0.12, 0.55, vAlong));
      color += vec3(2.2) * smoothstep(0.35, 0.0, vAlong) * vFacing * vFacing;
      gl_FragColor = vec4(color * body * flicker * 1.7, 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
})
const FLAME_GEOMETRY = new THREE.LatheGeometry([[0.06, 0], [0.105, 0.1], [0.12, 0.22], [0.095, 0.45], [0.05, 0.75], [0.002, 1]].map(([x, y]) => new THREE.Vector2(x, y)), 16)
FLAME_GEOMETRY.rotateX(-Math.PI / 2)
FLAME_GEOMETRY.computeVertexNormals()

function box(w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  return mesh
}

type CollisionSpark = { age: number; life: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number }
const SPARK_POOL_SIZE = 12
const SPARK_GEOMETRY = new THREE.OctahedronGeometry(0.09, 0)
const SPARK_MATERIAL = new THREE.MeshBasicMaterial({ color: '#ffbd55', transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })

/** Bundled Go-Kart GLB is Y-up and faces local +Z; change this for another model convention. */
export const MODEL_YAW_OFFSET = 0
/** Flip either sign if the rendered chassis reacts opposite to the chosen model convention. */
export const PITCH_SIGN: 1 | -1 = 1
export const ROLL_SIGN: 1 | -1 = 1
const MAX_ACCEL_PITCH = 0.075
const MAX_BRAKE_PITCH = 0.095
const MAX_BODY_ROLL = 0.075
const SUSPENSION_OMEGA = 8
export type WheelPosition = 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight'
/** Fill an entry with an exact GLB node name when automatic wheel-name matching is insufficient. */
export const MANUAL_WHEEL_NODE_NAMES: Partial<Record<WheelPosition, string>> = {
  frontLeft: 'go-kart_wheel_front_l',
  frontRight: 'go-kart_wheel_front_r',
  rearLeft: 'go-kart_wheel_rear_l',
  rearRight: 'go-kart_wheel_rear_r',
}

type ExternalModelAsset = { vehicle: VehicleId; scene: THREE.Group; filename: string; references: number; disposed: boolean }
type ModelWheel = { node: THREE.Object3D; pivot: THREE.Group; rollPivot: THREE.Group; rollAxis: 'x' | 'y' | 'z'; radius: number; front: boolean }
type VehicleLightRole = 'brake' | 'head' | null
// 용량을 줄인 GLB(Meshopt 압축)도 읽는다.
const modelLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
let manifestPromise: Promise<unknown> | null = null
const driverPromises = new Map<DriverId, Promise<THREE.Group | null>>()
const DRIVER_PAINT: PaintKey = { from: 0.3, to: 0.55, keepWhite: 1 }
const externalModels = new Map<VehicleId, Promise<ExternalModelAsset | null>>()
const pendingExternalModelConsumers = new Map<VehicleId, number>()
const loggedWheelLists = new Set<string>()
const loggedLightLists = new Set<string>()

function vehicleLightRole(meshName: string, materialName: string): VehicleLightRole {
  const labels = `${meshName} ${materialName}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ')
  if (/\b(?:wheel|tire|tyre|rim|axle)\b/.test(labels)) return null
  const nonLampComponent = /\b(?:body|bodywork|chassis|bumper|seat|fender|suspension|frame)\b/.test(labels)
  const explicitBrake = /\b(?:brake(?:light)?|tail(?:light)?|stop(?:light)?)\b/.test(labels)
  const rearLamp = /\brear\b/.test(labels)
    && (!nonLampComponent || /\b(?:light|lamp|led|brake|stop)\b/.test(labels))
  if (explicitBrake || rearLamp) return 'brake'
  const frontLamp = /\bfront\b/.test(labels)
    && (!nonLampComponent || /\b(?:light|lamp|beam|led)\b/.test(labels))
  if (/\bhead(?:\s*(?:light|lamp))?\b|\bbeam\b/.test(labels) || frontLamp || /\blamp\b/.test(labels)) return 'head'
  return null
}

/** 원본 텍스처의 붉은 도장만 차체 색으로 바꾸고 클리어코트를 입힌다. 고무, 엔진, 유리는 그대로 둔다. `color`를 나중에 바꾸면 화면도 바뀐다. */
function liveryMaterial(source: THREE.MeshStandardMaterial, color: THREE.Color, key: PaintKey, gloss = true, coat = { value: 0 }): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    name: source.name, color: source.color, map: source.map, normalMap: source.normalMap, normalScale: source.normalScale,
    roughness: source.roughness, roughnessMap: source.roughnessMap, metalness: source.metalness, metalnessMap: source.metalnessMap,
    side: source.side, clearcoat: gloss ? 1 : 0, clearcoatRoughness: 0.07,
    emissive: source.emissive, emissiveMap: source.emissiveMap,
  })
  material.onBeforeCompile = shader => {
    shader.uniforms.uPaint = { value: color }
    shader.uniforms.uCoat = coat
    shader.uniforms.uPaintKey = { value: new THREE.Vector3(key.from, key.to, key.keepWhite) }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uPaint; uniform vec3 uPaintKey; uniform float uCoat;\nfloat paintMask;')
      .replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        {
          vec3 base = diffuseColor.rgb;
          float strength = max(base.r, 1e-3);
          paintMask = smoothstep(uPaintKey.x, uPaintKey.y, (base.r - base.b) / strength) * smoothstep(0.02, 0.09, base.r);
          float faded = min(base.g, base.b) / strength * uPaintKey.z;
          // 흰 도장이 햇빛에 하얗게 날아가지 않게 밝기의 상한을 둔다.
          base *= min(1.0, 0.62 / max(base.r, max(base.g, base.b)));
          // 전체 도색: 흰 차체가 고른 색이 되고, 원래 색이 있던 포인트는 흰색이 된다.
          float high = max(base.r, max(base.g, base.b));
          float low = min(base.r, min(base.g, base.b));
          float shell = uCoat * (1.0 - paintMask) * smoothstep(0.1, 0.24, high) * smoothstep(0.55, 0.75, low / max(high, 1e-3));
          vec3 point = mix(uPaint, vec3(0.75), uCoat);
          diffuseColor.rgb = mix(base, point * strength * (1.0 - faded) + vec3(strength) * faded, paintMask);
          diffuseColor.rgb = mix(diffuseColor.rgb, uPaint * min(1.0, high * 1.6), shell);
          paintMask = max(paintMask, shell);
        }`)
    // 네온 선처럼 빛나는 그림은 차체 색으로 빛난다. 검은색을 골라도 꺼져 보이지 않게 조금은 남긴다.
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= max(uPaint, vec3(0.08)) * 2.6;')
    // 천으로 된 옷은 도장처럼 반짝이면 안 된다.
    if (gloss) shader.fragmentShader = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.4), paintMask);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 0.12 + 0.88 * paintMask;')
  }
  material.customProgramCacheKey = () => (gloss ? 'livery-v3' : 'livery-cloth-v3')
  return material
}

function loadManifest(): Promise<unknown> {
  manifestPromise ??= fetch(assetUrl('models/manifest.json')).then(async response => {
    if (!response.ok) throw new Error(`model manifest request failed (${response.status})`)
    return response.json()
  })
  return manifestPromise
}

/** 여러 대가 같은 드라이버를 나눠 쓰므로 한 번 받으면 계속 둔다. */
function loadDriver(driver: DriverId): Promise<THREE.Group | null> {
  let model = driverPromises.get(driver)
  if (!model) {
    model = loadManifest()
      .then(async manifest => {
        const filename = driverFile(manifest, driver)
        return filename ? (await modelLoader.loadAsync(assetUrl(`models/${filename}`))).scene : null
      })
      .catch(error => {
        console.error(`[CarModel] ${driver} driver GLB load failed; keeping the built-in driver.`, error)
        return null
      })
    driverPromises.set(driver, model)
  }
  return model
}

/** 복제한 드라이버에 이 차의 색으로 물드는 재질을 입힌다. 옷은 천으로, 헬멧처럼 뼈에 매달린 부품은 도장으로 다룬다. */
function paintDriver(model: THREE.Object3D, color: THREE.Color): THREE.Material[] {
  const materials: THREE.Material[] = []
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return
    const material = liveryMaterial(object.material, color, DRIVER_PAINT, !(object instanceof THREE.SkinnedMesh))
    object.material = material
    materials.push(material)
  })
  return materials
}

function loadExternalModel(vehicle: VehicleId): Promise<ExternalModelAsset | null> {
  let model = externalModels.get(vehicle)
  if (!model) {
    model = loadManifest()
      .then(async manifest => {
        const filename = modelFiles(manifest)[vehicle]
        if (!filename) return null
        const gltf = await modelLoader.loadAsync(assetUrl(`models/${filename}`))
        return { vehicle, scene: gltf.scene, filename, references: 0, disposed: false }
      })
      .catch(error => {
        console.error(`[CarModel] ${vehicle} GLB load failed; keeping the built-in vehicle.`, error)
        return null
      })
    externalModels.set(vehicle, model)
  }
  return model
}

function disposeExternalAssetIfUnused(asset: ExternalModelAsset): void {
  if (asset.references > 0 || (pendingExternalModelConsumers.get(asset.vehicle) ?? 0) > 0 || asset.disposed) return
  asset.disposed = true
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  asset.scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    geometries.add(object.geometry)
    const list = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of list) {
      materials.add(material)
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
    }
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
  for (const texture of textures) texture.dispose()
  asset.scene.clear()
  externalModels.delete(asset.vehicle)
}

function isWheelName(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (/steer(?:ing)?/.test(normalized)) return false
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  return tokens.some(token => ['wheel', 'tire', 'tyre', 'rim', 'fl', 'fr', 'rl', 'rr'].includes(token))
    || /^(fl|fr|rl|rr)(?:wheel|tire|tyre|rim|$)/.test(normalized)
}

function wheelAxisName(index: number): 'x' | 'y' | 'z' {
  return index === 0 ? 'x' : index === 1 ? 'y' : 'z'
}

/**
 * One car body. Local +Z is forward, matching the physics yaw (`forward = (sin yaw, cos yaw)`).
 * The mesh never moves on its own: the gameplay root owns the world transform.
 */
export class CarView {
  readonly root = new THREE.Group()
  readonly effects = new THREE.Group()
  readonly vehicleId: VehicleId
  readonly vehicleRoot = new THREE.Group()
  private readonly bodyGroup = new THREE.Group()
  private readonly bodyParts = new THREE.Group()
  private readonly shell = new THREE.Group()
  private readonly alternate = new THREE.Group()
  private readonly spec: VehicleModelSpec
  private rider: Rider | null = null
  private riderMaterials: THREE.Material[] = []
  private readonly grips = [new THREE.Vector3(), new THREE.Vector3()] as [THREE.Vector3, THREE.Vector3]
  private readonly steeringTurn = new THREE.Quaternion()
  private readonly steeringAxis = new THREE.Vector3()
  private steeringNode: THREE.Object3D | null = null
  private readonly steeringRest = new THREE.Quaternion()
  private lean = 0
  private tuck = 0
  private readonly wheels: THREE.Mesh[] = []
  private readonly steered: THREE.Group[] = []
  private readonly modelWheels: ModelWheel[] = []
  private readonly externalObjects = new Set<THREE.Object3D>()
  private readonly externalMaterials = new Set<THREE.Material>()
  private readonly brakeMaterials = new Set<THREE.MeshStandardMaterial>()
  private readonly headlightMaterials = new Set<THREE.MeshStandardMaterial>()
  // 조명 수가 바뀌면 모든 셰이더를 다시 컴파일하느라 화면이 멈춘다. 모델을 기다리지 않고 처음부터 둔다.
  private readonly headRoadGlow = new THREE.PointLight(0xeef6ff, 0.9, 8, 2)
  private readonly brakeRoadGlow = new THREE.PointLight(0xff1a1a, 0.06, 8, 2)
  private readonly discoveredBrakeNames = new Set<string>()
  private readonly discoveredHeadlightNames = new Set<string>()
  private readonly sparks: CollisionSpark[] = []
  private readonly sparkMesh: THREE.InstancedMesh
  private readonly sparkPosition = new THREE.Vector3()
  private readonly sparkScale = new THREE.Vector3(1, 1, 1)
  private readonly sparkRotation = new THREE.Quaternion()
  private readonly sparkMatrix = new THREE.Matrix4()
  private readonly boostFlames: THREE.Mesh[] = []
  private fallbackBrakeMaterial!: THREE.MeshStandardMaterial
  private fallbackHeadlightMaterial!: THREE.MeshStandardMaterial
  private altSteering: THREE.Group | null = null
  private sparkIndex = 0
  private collisionRoll = 0
  private collisionRollVelocity = 0
  private collisionBrakeSeconds = 0
  private spin = 0
  private boostTime = 0
  private boostLevel = 0
  private modelSteering = 0
  private smoothSteer = 0
  private yawRate = 0
  private bodyPivotY = 0
  private readonly groundShadow: THREE.Mesh
  private bodyPitch = 0
  private bodyPitchVelocity = 0
  private bodyRoll = 0
  private bodyRollVelocity = 0
  private previousBodyYaw = 0
  private hasPreviousBodyYaw = false
  private suspensionTime = 0
  private paintHex: string
  /** 도장 셰이더들이 함께 참조하는 색. */
  private readonly paintColor: THREE.Color
  /** 1이면 흰 차체까지 칠한다. 기본색일 때는 0이라 포인트만 좌석 색이다. */
  private readonly coat = { value: 0 }
  private readonly tinted = new Set<THREE.MeshStandardMaterial>()
  private readonly accent: THREE.MeshStandardMaterial
  private nameText: string | null = null
  private nameTag: THREE.Sprite | null = null
  private readonly marker: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private previousForwardSpeed = 0
  private brakeEmissiveIntensity = 0.5
  private hasModelBrakeLights = false
  private hasModelHeadlights = false
  private retainedExternalAsset: ExternalModelAsset | null = null
  private disposed = false
  /** 차체와 드라이버 모델이 모두 붙으면 끝난다. 파일이 없으면 코드로 만든 차로 끝난다. */
  readonly ready: Promise<unknown>

  constructor(color: string, vehicleId: VehicleId = 'kart', number = 1, private driverId: DriverId = DEFAULT_DRIVER_ID) {
    // 오토바이와 사륜이 아니면 모델이 오기 전에 상자형 차체를 보여 준다.
    const boxy = vehicleId !== 'bike' && vehicleId !== 'atv'
    this.vehicleId = vehicleId
    this.spec = VEHICLE_MODELS[vehicleId]
    this.root.scale.setScalar(CAR_SCALE)
    this.paintHex = color
    this.paintColor = new THREE.Color(color)
    const body = paint(color)
    this.tinted.add(body)
    this.fallbackHeadlightMaterial = HEAD.clone()
    this.fallbackHeadlightMaterial.color.set('#eef6ff')
    this.fallbackHeadlightMaterial.emissive.set('#eef6ff')
    this.fallbackHeadlightMaterial.emissiveIntensity = 2.4
    this.fallbackHeadlightMaterial.toneMapped = false
    this.headlightMaterials.add(this.fallbackHeadlightMaterial)
    this.fallbackBrakeMaterial = TAIL.clone()
    this.fallbackBrakeMaterial.color.set('#ff1a1a')
    this.fallbackBrakeMaterial.emissive.set('#ff1a1a')
    this.fallbackBrakeMaterial.emissiveIntensity = 0.5
    this.fallbackBrakeMaterial.toneMapped = false
    this.brakeMaterials.add(this.fallbackBrakeMaterial)
    this.root.add(this.shell)
    this.root.add(this.alternate)
    this.root.add(this.vehicleRoot)
    this.bodyGroup.name = 'glb-body-suspension'
    this.bodyParts.name = 'glb-body-parts'
    this.vehicleRoot.add(this.bodyGroup)
    this.bodyGroup.add(this.bodyParts)
    this.vehicleRoot.visible = false
    for (let i = 0; i < SPARK_POOL_SIZE; i += 1) this.sparks.push({ age: 1, life: 0.28, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.08 })
    this.sparkMesh = new THREE.InstancedMesh(SPARK_GEOMETRY, SPARK_MATERIAL, SPARK_POOL_SIZE)
    this.sparkMesh.count = SPARK_POOL_SIZE
    this.sparkMesh.matrixAutoUpdate = false
    for (let i = 0; i < SPARK_POOL_SIZE; i += 1) this.sparkMesh.setMatrixAt(i, this.sparkMatrix.makeScale(0, 0, 0))
    this.sparkMesh.instanceMatrix.needsUpdate = true
    this.effects.add(this.sparkMesh)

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
    if (boxy) for (const x of [-0.56, 0.56]) this.addExhaust(this.shell, x, 0.34, -2.13)

    // Rear wing.
    this.shell.add(box(0.07, 0.32, 0.12, 0.62, 1.12, -1.96, DARK))
    this.shell.add(box(0.07, 0.32, 0.12, -0.62, 1.12, -1.96, DARK))
    this.shell.add(box(1.66, 0.07, 0.44, 0, 1.3, -2.0, body))

    this.shell.add(box(0.44, 0.11, 0.07, 0.58, 0.72, 2.09, this.fallbackHeadlightMaterial))
    this.shell.add(box(0.44, 0.11, 0.07, -0.58, 0.72, 2.09, this.fallbackHeadlightMaterial))
    this.shell.add(box(0.5, 0.1, 0.06, 0.55, 0.7, -2.09, this.fallbackBrakeMaterial))
    this.shell.add(box(0.5, 0.1, 0.06, -0.55, 0.7, -2.09, this.fallbackBrakeMaterial))

    // Side accent in the seat colour, so the two cars read apart at a distance.
    const accent = this.accent = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, toneMapped: false })
    this.tinted.add(accent)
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

    const { width, length } = this.spec
    this.placeRoadGlowLights(new THREE.Box3(new THREE.Vector3(-width / 2, 0, -length / 2), new THREE.Vector3(width / 2, 1.3, length / 2)))
    // 모델이 오기 전에는 차체 그룹이 숨겨져 있어 바깥에 둔다.
    this.root.add(this.headRoadGlow, this.brakeRoadGlow)

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(this.spec.width * 1.12, this.spec.length * 1.12), SHADOW)
    shadow.rotation.x = -Math.PI / 2
    shadow.position.y = 0.02
    this.root.add(shadow)
    this.groundShadow = shadow

    // 차체 색을 마음대로 고를 수 있어, 상대가 누구인지는 머리 위 표식의 좌석 색으로 구분한다.
    const marker = new THREE.ConeGeometry(0.2, 0.34, 4)
    marker.rotateX(Math.PI)
    this.marker = new THREE.Mesh(marker, new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }))
    this.marker.position.y = (this.spec.rider ? this.spec.rider.hip[1] + 1.4 : 1.3) + 0.55
    this.marker.visible = false
    this.root.add(this.marker)

    if (vehicleId === 'bike') {
      this.buildBike(body)
    }
    if (vehicleId === 'atv') {
      this.buildAtv(body)
    }
    this.shell.visible = boxy
    this.alternate.visible = !boxy
    let driver: Promise<void> | undefined
    if (this.spec.rider) {
      this.rider = new Rider(color, number, this.spec.rider)
      ;(boxy ? this.shell : this.alternate).add(this.rider.group)
      driver = this.attachDriver(this.rider)
    }
    this.ready = Promise.all([driver, this.attachExternalModel()])
  }

  private async attachDriver(rider: Rider): Promise<void> {
    const driver = this.driverId
    const scene = await loadDriver(driver)
    // 받는 사이에 차를 치웠거나 다른 드라이버로 바꿨으면 버린다.
    if (!scene || this.disposed || driver !== this.driverId) return
    const model = cloneSkinned(scene)
    const materials = paintDriver(model, this.paintColor)
    if (!rider.useModel(model)) {
      for (const material of materials) material.dispose()
      console.warn('[CarModel] driver GLB has no usable skeleton; keeping the built-in driver.')
      return
    }
    for (const material of this.riderMaterials) material.dispose()
    this.riderMaterials = materials
  }

  /** 드라이버만 바꾼다. 새 모델이 올 때까지는 앞의 드라이버가 그대로 앉아 있다. */
  setDriver(driver: DriverId): void {
    if (driver === this.driverId) return
    this.driverId = driver
    if (this.rider) void this.attachDriver(this.rider)
  }

  private async attachExternalModel(): Promise<void> {
    pendingExternalModelConsumers.set(this.vehicleId, (pendingExternalModelConsumers.get(this.vehicleId) ?? 0) + 1)
    const asset = await loadExternalModel(this.vehicleId)
    pendingExternalModelConsumers.set(this.vehicleId, pendingExternalModelConsumers.get(this.vehicleId)! - 1)
    if (!asset) return
    if (this.disposed || asset.disposed) {
      disposeExternalAssetIfUnused(asset)
      return
    }
    asset.references += 1
    this.retainedExternalAsset = asset

    let hasSkinnedMesh = false
    asset.scene.traverse(object => { if (object instanceof THREE.SkinnedMesh) hasSkinnedMesh = true })
    const model = hasSkinnedMesh ? cloneSkinned(asset.scene) as THREE.Group : asset.scene.clone(true)
    model.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry = object.geometry.clone()
    })
    const diagnostics = this.prepareModelMaterials(model)
    const fitted = this.normalizeModel(model)
    const modelBounds = new THREE.Box3().setFromObject(model)

    // 바퀴 추출은 기울지 않은 상태에서 해야 하므로 경사 회전도 함께 초기화한다.
    this.vehicleRoot.rotation.set(0, MODEL_YAW_OFFSET, 0)
    // Build neutral transforms while extracting wheels so an already-running sway never tilts them.
    this.bodyGroup.position.set(0, 0, 0)
    this.bodyGroup.rotation.set(0, 0, 0)
    this.bodyParts.position.set(0, 0, 0)
    this.bodyParts.add(model)
    this.vehicleRoot.updateWorldMatrix(true, true)
    model.traverse(object => this.externalObjects.add(object))
    this.collectModelWheels(model, asset.filename)
    // 조향 노드에 달린 앞바퀴는 그 노드와 함께 움직인다.
    for (const wheel of this.modelWheels) if (!(this.spec.steersWheel && wheel.front)) this.vehicleRoot.attach(wheel.pivot)
    this.steeringNode = this.spec.steering.node ? model.getObjectByName(this.spec.steering.node) ?? null : null
    if (this.steeringNode) this.steeringRest.copy(this.steeringNode.quaternion)
    const boundsSize = modelBounds.getSize(new THREE.Vector3())
    this.bodyPivotY = modelBounds.min.y + boundsSize.y * 0.5
    this.bodyGroup.position.set(0, this.bodyPivotY, 0)
    this.bodyParts.position.set(0, -this.bodyPivotY, 0)
    this.bodyGroup.rotation.x = this.bodyPitch
    this.bodyGroup.rotation.z = this.bodyRoll
    this.vehicleRoot.updateWorldMatrix(true, true)
    this.brakeMaterials.delete(this.fallbackBrakeMaterial)
    this.headlightMaterials.delete(this.fallbackHeadlightMaterial)
    if (!this.hasModelBrakeLights) this.addLamps('brake')
    if (!this.hasModelHeadlights) this.addLamps('head')
    this.placeRoadGlowLights(modelBounds)
    this.bodyParts.add(this.headRoadGlow, this.brakeRoadGlow)
    this.boostFlames.length = 0
    for (const [x, y, z] of this.spec.exhausts) this.addFlame(this.bodyParts, x, y, z)
    if (this.rider) this.bodyParts.add(this.rider.group)
    this.vehicleRoot.visible = true

    this.disposeFallbackGroup(this.shell)
    this.disposeFallbackGroup(this.alternate)
    this.wheels.length = 0
    this.steered.length = 0
    this.altSteering = null

    const lightLogKey = `${asset.filename}:${[...this.discoveredBrakeNames, ...this.discoveredHeadlightNames].join('|')}`
    if (!loggedLightLists.has(lightLogKey)) {
      loggedLightLists.add(lightLogKey)
      console.info(`[CarModel] Brake-light nodes in ${asset.filename}: ${[...this.discoveredBrakeNames].join(', ') || '(none; LED bars added)'}`)
      console.info(`[CarModel] Headlight nodes in ${asset.filename}: ${[...this.discoveredHeadlightNames].join(', ') || '(none; LED bars added)'}`)
    }
    console.info(`[CarModel] Loaded /models/${asset.filename}; ${diagnostics.meshes} meshes, ${diagnostics.triangles.toLocaleString()} triangles; scale ${fitted.scale.toFixed(3)}, floor offset ${fitted.floorOffset.toFixed(3)}.`, {
      maxTextureEdge: diagnostics.maxTextureEdge,
      wheelNodes: this.modelWheels.map(wheel => wheel.node.name),
    })
    if (diagnostics.triangles > 60000) console.warn(`[CarModel] Model is relatively dense (${diagnostics.triangles.toLocaleString()} triangles); consider simplifying it if frame rate drops.`)
    if (diagnostics.maxTextureEdge > 2048) console.warn(`[CarModel] Model texture edge reaches ${diagnostics.maxTextureEdge}px; consider reducing oversized textures if frame rate drops.`)
  }

  private normalizeModel(model: THREE.Group): { scale: number; floorOffset: number } {
    model.updateMatrixWorld(true)
    const sourceBounds = new THREE.Box3().setFromObject(model)
    const sourceSize = sourceBounds.getSize(new THREE.Vector3())
    const sourceLong = Math.max(sourceSize.x, sourceSize.z)
    const scale = sourceLong > 1e-6 ? this.spec.length / sourceLong : 1
    model.scale.multiplyScalar(scale)
    model.updateMatrixWorld(true)

    const scaledBounds = new THREE.Box3().setFromObject(model)
    const center = scaledBounds.getCenter(new THREE.Vector3())
    const floorOffset = scaledBounds.min.y
    model.position.x -= center.x
    model.position.y -= floorOffset
    model.position.z -= center.z
    model.updateMatrixWorld(true)
    return { scale, floorOffset }
  }

  private prepareModelMaterials(model: THREE.Group): { meshes: number; triangles: number; maxTextureEdge: number } {
    this.hasModelBrakeLights = false
    this.hasModelHeadlights = false
    this.discoveredBrakeNames.clear()
    this.discoveredHeadlightNames.clear()
    const meshes: THREE.Mesh[] = []
    let dominant: THREE.Mesh | null = null
    let dominantVolume = -1
    model.updateMatrixWorld(true)
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      meshes.push(object)
      const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3())
      const volume = size.x * size.y * size.z
      if (!isWheelName(object.name) && volume > dominantVolume) {
        dominant = object
        dominantVolume = volume
      }
    })

    const materialCache = new Map<string, THREE.Material>()
    let triangles = 0
    let maxTextureEdge = 0
    for (const mesh of meshes) {
      mesh.castShadow = true
      mesh.receiveShadow = true
      const geometry = mesh.geometry
      triangles += Math.floor((geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0) / 3)
      const originalMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      const styled = originalMaterials.map(source => {
        const labels = `${mesh.name} ${source.name}`.toLowerCase()
        const lightRole = vehicleLightRole(mesh.name, source.name)
        if (lightRole === 'brake') {
          this.hasModelBrakeLights = true
          this.discoveredBrakeNames.add(mesh.name || source.name || '(unnamed)')
        } else if (lightRole === 'head') {
          this.hasModelHeadlights = true
          this.discoveredHeadlightNames.add(mesh.name || source.name || '(unnamed)')
        }
        const glass = /glass|window|windshield|windscreen|visor/.test(labels)
        const wheel = /wheel|tire|tyre|rim|rubber/.test(labels)
        const body = /body|paint|chassis|bodywork|car.?shell/.test(labels) || (mesh === dominant && !glass && !wheel)
        const role = lightRole ?? (glass ? 'glass' : body ? 'body' : 'default')
        // 바퀴는 칠하지 않으므로 같은 원본 재질이라도 따로 둔다.
        const cacheKey = `${source.uuid}:${role}:${isWheelName(mesh.name)}`
        const cached = materialCache.get(cacheKey)
        if (cached) return cached

        let material: THREE.Material
        if (this.spec.paint && role !== 'brake' && role !== 'head' && role !== 'glass' && !isWheelName(mesh.name) && source instanceof THREE.MeshStandardMaterial) {
          material = liveryMaterial(source, this.paintColor, this.spec.paint, true, this.coat)
        } else if (role === 'brake' || role === 'head') {
          const cloned = source.clone()
          if (cloned instanceof THREE.MeshStandardMaterial) {
            material = cloned
          } else {
            const standard = new THREE.MeshStandardMaterial()
            const simple = cloned as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; opacity?: number; transparent?: boolean; side?: THREE.Side }
            if (simple.color) standard.color.copy(simple.color)
            if (simple.map) standard.map = simple.map
            if (simple.opacity !== undefined) standard.opacity = simple.opacity
            if (simple.transparent !== undefined) standard.transparent = simple.transparent
            if (simple.side !== undefined) standard.side = simple.side
            cloned.dispose()
            material = standard
          }
          const lightMaterial = material as THREE.MeshStandardMaterial
          const lightColor = role === 'brake' ? '#ff1a1a' : '#eef6ff'
          lightMaterial.color.set(lightColor)
          lightMaterial.emissive.set(lightColor)
          lightMaterial.emissiveIntensity = role === 'brake' ? 0.5 : 2.4
          lightMaterial.toneMapped = false
          if (role === 'brake') this.brakeMaterials.add(lightMaterial)
          else this.headlightMaterials.add(lightMaterial)
        } else if (role === 'body' || role === 'glass') {
          const physical = new THREE.MeshPhysicalMaterial()
          if (source instanceof THREE.MeshStandardMaterial) {
            const standard = source
            physical.name = standard.name
            physical.color.copy(standard.color)
            physical.map = standard.map
            physical.alphaMap = standard.alphaMap
            physical.aoMap = standard.aoMap
            physical.aoMapIntensity = standard.aoMapIntensity
            physical.bumpMap = standard.bumpMap
            physical.bumpScale = standard.bumpScale
            physical.normalMap = standard.normalMap
            if (standard.normalScale) physical.normalScale.copy(standard.normalScale)
            physical.displacementMap = standard.displacementMap
            physical.displacementScale = standard.displacementScale
            physical.displacementBias = standard.displacementBias
            physical.emissive.copy(standard.emissive)
            physical.emissiveMap = standard.emissiveMap
            physical.emissiveIntensity = standard.emissiveIntensity
            physical.lightMap = standard.lightMap
            physical.lightMapIntensity = standard.lightMapIntensity
            physical.metalness = standard.metalness
            physical.metalnessMap = standard.metalnessMap
            physical.roughness = standard.roughness
            physical.roughnessMap = standard.roughnessMap
            physical.envMap = standard.envMap
            physical.envMapIntensity = standard.envMapIntensity
            physical.flatShading = standard.flatShading
            physical.vertexColors = standard.vertexColors
            physical.opacity = standard.opacity
            physical.transparent = standard.transparent
            physical.side = standard.side
            physical.depthTest = standard.depthTest
            physical.depthWrite = standard.depthWrite
            physical.alphaTest = standard.alphaTest
            physical.blending = standard.blending
            physical.toneMapped = standard.toneMapped
            const physicalSource = standard as THREE.MeshPhysicalMaterial
            physical.clearcoatMap = physicalSource.clearcoatMap
            physical.clearcoatRoughnessMap = physicalSource.clearcoatRoughnessMap
            physical.clearcoatNormalMap = physicalSource.clearcoatNormalMap
            if (physicalSource.clearcoatNormalScale) physical.clearcoatNormalScale.copy(physicalSource.clearcoatNormalScale)
          } else {
            const simple = source as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; opacity?: number; transparent?: boolean; side?: THREE.Side }
            if (simple.color) physical.color.copy(simple.color)
            if (simple.map) physical.map = simple.map
            if (simple.opacity !== undefined) physical.opacity = simple.opacity
            if (simple.transparent !== undefined) physical.transparent = simple.transparent
            if (simple.side !== undefined) physical.side = simple.side
          }
          if (glass) {
            physical.transparent = true
            physical.opacity = Math.min(physical.opacity, 0.46)
            physical.depthWrite = false
            physical.metalness = 0.12
            physical.roughness = 0.16
            physical.clearcoat = 1
            physical.clearcoatRoughness = 0.08
            physical.transmission = 0.08
          } else {
            physical.color.copy(this.paintColor)
            this.tinted.add(physical)
            physical.metalness = 0.84
            physical.roughness = 0.16
            physical.clearcoat = 1
            physical.clearcoatRoughness = 0.08
          }
          material = physical
        } else {
          material = source.clone()
        }
        this.externalMaterials.add(material)
        materialCache.set(cacheKey, material)

        if (material instanceof THREE.MeshStandardMaterial) {
          if (material.map) material.map.colorSpace = THREE.SRGBColorSpace
          if (material.emissiveMap) material.emissiveMap.colorSpace = THREE.SRGBColorSpace
          for (const texture of [material.map, material.emissiveMap]) {
            const image = texture?.image as { width?: number; height?: number } | undefined
            maxTextureEdge = Math.max(maxTextureEdge, image?.width ?? 0, image?.height ?? 0)
          }
        }
        return material
      })
      mesh.material = Array.isArray(mesh.material) ? styled : styled[0]
    }
    return { meshes: meshes.length, triangles, maxTextureEdge }
  }

  private addLamps(role: 'brake' | 'head'): void {
    const [width, height] = this.spec.lampSize
    const geometry = new THREE.BoxGeometry(width, height, 0.05)
    const color = role === 'brake' ? '#ff1a1a' : '#eef6ff'
    const material = new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: role === 'brake' ? 0.5 : 2.4,
      metalness: 0.08, roughness: 0.22, toneMapped: false,
    })
    for (const [x, y, z] of role === 'brake' ? this.spec.taillights : this.spec.headlights) {
      const light = new THREE.Mesh(geometry, material)
      light.position.set(x, y, z)
      light.rotation.y = role === 'head' ? Math.sign(x) * (this.spec.lampSweep?.[0] ?? 0) : -Math.sign(x) * (this.spec.lampSweep?.[1] ?? 0)
      this.bodyParts.add(light)
    }
    if (role === 'brake') this.brakeMaterials.add(material)
    else this.headlightMaterials.add(material)
  }

  private placeRoadGlowLights(bounds: THREE.Box3): void {
    if (bounds.isEmpty()) return
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -MODEL_YAW_OFFSET)
    const halfLength = Math.abs(forward.x) * size.x / 2 + Math.abs(forward.z) * size.z / 2
    const y = bounds.min.y + size.y * 0.32
    const front = this.headRoadGlow
    // 바퀴 안에 두면 바퀴살이 하얗게 타므로 차체 바깥에 둔다.
    front.position.copy(center).addScaledVector(forward, halfLength + 0.45)
    front.position.y = y

    const rear = this.brakeRoadGlow
    rear.position.copy(center).addScaledVector(forward, -halfLength - 0.3)
    rear.position.y = y
  }

  private collectModelWheels(model: THREE.Group, filename: string): void {
    model.updateWorldMatrix(true, true)
    this.root.updateWorldMatrix(true, false)
    const candidates: THREE.Object3D[] = []
    model.traverse(object => { if (object !== model && isWheelName(object.name)) candidates.push(object) })
    const candidateSet = new Set(candidates)
    const topLevel = candidates.filter(object => {
      let parent = object.parent
      while (parent && parent !== model) {
        if (candidateSet.has(parent)) return false
        parent = parent.parent
      }
      return true
    })
    const overrides = (this.vehicleId === 'kart' ? Object.entries(MANUAL_WHEEL_NODE_NAMES) : []).filter((entry): entry is [WheelPosition, string] => Boolean(entry[1]))
    const namedWheels = new Map<string, THREE.Object3D>()
    model.traverse(object => namedWheels.set(object.name.toLowerCase(), object))
    const selected: Array<{ position?: WheelPosition; node: THREE.Object3D }> = []
    const selectedNodes = new Set<THREE.Object3D>()
    for (const [position, name] of overrides) {
      const node = namedWheels.get(name.toLowerCase())
      if (node && !selectedNodes.has(node)) {
        selected.push({ position, node })
        selectedNodes.add(node)
      }
    }
    for (const node of topLevel) {
      if (selected.length >= 4) break
      if (!selectedNodes.has(node)) {
        selected.push({ node })
        selectedNodes.add(node)
      }
    }

    const wheelNames: string[] = []
    for (const { position, node } of selected) {
      const parent = node.parent
      if (!parent) continue
      const bounds = new THREE.Box3().setFromObject(node)
      if (bounds.isEmpty()) continue
      const center = bounds.getCenter(new THREE.Vector3())
      const size = bounds.getSize(new THREE.Vector3())
      const dimensions = [size.x, size.y, size.z]
      const axleIndex = dimensions.indexOf(Math.min(...dimensions))
      const axisPoint = center.clone()
      if (axleIndex === 0) axisPoint.x += 1
      else if (axleIndex === 1) axisPoint.y += 1
      else axisPoint.z += 1
      const radius = Math.max(...dimensions.filter((_, index) => index !== axleIndex)) / 2
      const centerInCar = this.root.worldToLocal(center.clone())
      const front = position ? position.startsWith('front') : centerInCar.z > 0

      const pivot = new THREE.Group()
      parent.add(pivot)
      pivot.position.copy(parent.worldToLocal(center.clone()))
      pivot.updateWorldMatrix(true, false)
      const rollPivot = new THREE.Group()
      pivot.add(rollPivot)
      rollPivot.updateWorldMatrix(true, false)
      const localCenter = rollPivot.worldToLocal(center.clone())
      const localAxis = rollPivot.worldToLocal(axisPoint).sub(localCenter)
      const axisIndex = Math.abs(localAxis.x) >= Math.abs(localAxis.y) && Math.abs(localAxis.x) >= Math.abs(localAxis.z)
        ? 0
        : Math.abs(localAxis.y) >= Math.abs(localAxis.z) ? 1 : 2
      rollPivot.attach(node)
      this.modelWheels.push({ node, pivot, rollPivot, rollAxis: wheelAxisName(axisIndex), radius: Math.max(0.05, radius), front })
      wheelNames.push(position ? `${position}:${node.name}` : node.name)
      model.updateWorldMatrix(true, true)
    }

    const logKey = `${filename}:${wheelNames.join('|') || 'none'}`
    if (!loggedWheelLists.has(logKey)) {
      loggedWheelLists.add(logKey)
      if (wheelNames.length) console.info(`[CarModel] Wheel nodes in ${filename}: ${wheelNames.join(', ')}`)
      else console.warn(`[CarModel] No wheel nodes matched in ${filename}; check node names or set MANUAL_WHEEL_NODE_NAMES.`)
    }
    for (const [position, name] of overrides) {
      if (!namedWheels.has(name.toLowerCase())) console.warn(`[CarModel] Manual ${position} wheel node "${name}" was not found in ${filename}.`)
    }
  }

  private disposeFallbackGroup(group: THREE.Group): void {
    const sharedGeometries = new Set<THREE.BufferGeometry>([FLAME_GEOMETRY])
    const sharedMaterials = new Set<THREE.Material>([
      DARK, TYRE, RIM, SEAT, HEAD, TAIL, SHADOW, FLAME_MATERIAL,
    ])
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      if (!sharedGeometries.has(object.geometry) && !isRiderResource(object.geometry)) geometries.add(object.geometry)
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) if (!sharedMaterials.has(material) && !isRiderResource(material)) materials.add(material)
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    group.removeFromParent()
  }

  private addExhaust(parent: THREE.Group, x: number, y: number, z: number): void {
    const geometry = new THREE.CylinderGeometry(0.1, 0.1, 0.22, 12)
    geometry.rotateX(Math.PI / 2)
    const pipe = new THREE.Mesh(geometry, DARK)
    pipe.position.set(x, y - 0.04, z)
    pipe.castShadow = false
    parent.add(pipe)

    this.addFlame(parent, x, y, z - 0.1)
  }

  private addFlame(parent: THREE.Group, x: number, y: number, z: number): void {
    const flame = new THREE.Mesh(FLAME_GEOMETRY, FLAME_MATERIAL)
    flame.position.set(x, y, z)
    flame.visible = false
    flame.renderOrder = 4
    parent.add(flame)
    this.boostFlames.push(flame)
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
    this.alternate.add(box(0.34, 0.12, 0.18, 0, 0.82, 1.12, this.fallbackHeadlightMaterial))
    const rearLight = box(0.28, 0.1, 0.08, 0, 0.78, -1.2, this.fallbackBrakeMaterial)
    rearLight.castShadow = false
    this.alternate.add(rearLight)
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
    const frontLight = box(0.42, 0.14, 0.08, 0, 0.83, 0.86, this.fallbackHeadlightMaterial)
    const rearLight = box(0.42, 0.12, 0.08, 0, 0.81, -0.86, this.fallbackBrakeMaterial)
    frontLight.castShadow = false
    rearLight.castShadow = false
    this.alternate.add(frontLight, rearLight)
    for (const x of [-0.36, 0.36]) this.addExhaust(this.alternate, x, 0.44, -0.89)
  }

  /** 모델을 다시 만들지 않고 차체와 드라이버 옷의 색을 바꾼다. `custom`은 플레이어가 고른 색인지. */
  setColor(color: string, custom: boolean): void {
    this.coat.value = custom && this.spec.paintShell ? 1 : 0
    if (color === this.paintHex) return
    this.paintHex = color
    this.paintColor.set(color)
    for (const material of this.tinted) material.color.set(color)
    this.accent.emissive.set(color)
  }

  /** 머리 위 좌석 표식. null이면 숨긴다. */
  setMarker(color: string | null): void {
    this.marker.visible = color !== null
    if (color !== null) this.marker.material.color.set(color)
  }

  /** 머리 위 닉네임. null이면 숨긴다. */
  setName(name: string | null): void {
    if (name === this.nameText) return
    this.nameText = name
    this.disposeName()
    if (name === null) return
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    const font = '700 44px system-ui, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif'
    context.font = font
    canvas.width = Math.ceil(context.measureText(name).width) + 44
    canvas.height = 68
    context.font = font
    context.fillStyle = 'rgba(8, 15, 22, 0.74)'
    context.beginPath()
    context.roundRect(0, 0, canvas.width, canvas.height, 18)
    context.fill()
    context.fillStyle = '#ffffff'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(name, canvas.width / 2, canvas.height / 2 + 2)
    const map = new THREE.CanvasTexture(canvas)
    map.colorSpace = THREE.SRGBColorSpace
    this.nameTag = new THREE.Sprite(new THREE.SpriteMaterial({ map, toneMapped: false, fog: false, depthWrite: false }))
    this.nameTag.scale.set(0.62 * canvas.width / canvas.height, 0.62, 1)
    this.nameTag.position.y = this.marker.position.y + 0.62
    this.root.add(this.nameTag)
  }

  private disposeName(): void {
    if (!this.nameTag) return
    this.nameTag.removeFromParent()
    this.nameTag.material.map?.dispose()
    this.nameTag.material.dispose()
    this.nameTag = null
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible
    this.effects.visible = visible
  }

  applyCollisionReaction(severity: number, rollImpulse: number): void {
    const amount = Math.max(0, Math.min(1, severity))
    const roll = Math.max(-1, Math.min(1, rollImpulse))
    this.collisionRollVelocity = Math.max(-2.5, Math.min(2.5, this.collisionRollVelocity + roll + Math.sign(roll || 1) * amount * 0.2))
    this.collisionBrakeSeconds = Math.max(this.collisionBrakeSeconds, 0.12 + amount * 0.08)
  }

  /** Emits one deterministic, pooled spark burst at a server-authored world contact point. */
  spawnCollisionSparks(x: number, y: number, z: number, severity: number, seed: number): void {
    const amount = Math.max(0, Math.min(1, severity))
    if (amount < 0.035) return
    let state = seed || 1
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) | 0
      return (state >>> 0) / 4294967296
    }
    const count = Math.max(3, Math.ceil(SPARK_POOL_SIZE * amount))
    for (let i = 0; i < count; i += 1) {
      const spark = this.sparks[this.sparkIndex]
      this.sparkIndex = (this.sparkIndex + 1) % SPARK_POOL_SIZE
      const angle = random() * Math.PI * 2
      const speed = 2.2 + random() * (3.8 + amount * 5)
      spark.x = x + (random() - 0.5) * 0.18
      spark.y = y + random() * 0.18
      spark.z = z + (random() - 0.5) * 0.18
      spark.vx = Math.cos(angle) * speed
      spark.vz = Math.sin(angle) * speed
      spark.vy = 1.4 + random() * (2.8 + amount * 2)
      spark.age = 0
      spark.life = 0.18 + random() * 0.15
      spark.size = 0.055 + amount * 0.045
    }
  }

  /** Advances sparks independently of car visibility while reusing all render objects. */
  advanceEffects(seconds: number): void {
    const dt = Math.min(Math.max(Number.isFinite(seconds) ? seconds : 0, 0), 0.05)
    if (dt <= 0) return
    for (let i = 0; i < SPARK_POOL_SIZE; i += 1) {
      const spark = this.sparks[i]
      if (spark.age >= spark.life) {
        this.sparkMesh.setMatrixAt(i, this.sparkMatrix.makeScale(0, 0, 0))
        continue
      }
      spark.age += dt
      const life = Math.min(1, spark.age / spark.life)
      spark.x += spark.vx * dt
      spark.y += spark.vy * dt
      spark.z += spark.vz * dt
      spark.vy -= 7.5 * dt
      const scale = spark.size * (1 - life) * (0.7 + 0.3 * Math.sin(life * Math.PI))
      this.sparkPosition.set(spark.x, spark.y, spark.z)
      this.sparkScale.set(scale, scale * 1.7, scale)
      this.sparkMatrix.compose(this.sparkPosition, this.sparkRotation, this.sparkScale)
      this.sparkMesh.setMatrixAt(i, this.sparkMatrix)
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true
  }

  setEffectsScene(scene: THREE.Scene): void {
    if (this.effects.parent !== scene) scene.add(this.effects)
  }

  /** Places the car and animates wheels, steering and a little body roll. */
  update(x: number, z: number, yaw: number, vx: number, vz: number, steer: number, seconds: number, y = 0, grade = 0, boosting = false, brakeInput = false): void {
    this.root.position.set(x, y, z)
    this.root.rotation.y = yaw
    const speed = Math.hypot(vx, vz)
    const forwardSpeed = vx * Math.sin(yaw) + vz * Math.cos(yaw)
    const lateral = vx * Math.cos(yaw) - vz * Math.sin(yaw)
    const rawDelta = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
    const suspensionDt = Math.min(rawDelta, 0.05)
    const longitudinalAcceleration = rawDelta > 0 && rawDelta <= 0.05
      ? (forwardSpeed - this.previousForwardSpeed) / suspensionDt
      : 0
    this.spin = (this.spin + (speed * seconds) / (0.36 * CAR_SCALE)) % (Math.PI * 2)
    const impactDt = Math.min(rawDelta, 0.05)
    if (impactDt > 0) {
      const spring = -this.collisionRoll * 18 * 18 - this.collisionRollVelocity * 2 * 18
      this.collisionRollVelocity += spring * impactDt
      this.collisionRoll += this.collisionRollVelocity * impactDt
      this.collisionBrakeSeconds = Math.max(0, this.collisionBrakeSeconds - impactDt)
      this.collisionRoll = Math.max(-0.2, Math.min(0.2, this.collisionRoll))
    }
    for (const wheel of this.wheels) wheel.rotation.x = this.spin
    for (const holder of this.steered) holder.rotation.y = -steer * 0.42
    if (this.altSteering) this.altSteering.rotation.y = -steer * 0.3
    this.updateLights(seconds, brakeInput || this.collisionBrakeSeconds > 0, forwardSpeed)
    this.updateSuspension(suspensionDt, rawDelta, yaw, speed, steer, longitudinalAcceleration, brakeInput, boosting)
    if (this.modelWheels.length) {
      const steeringTarget = -Math.max(-1, Math.min(1, steer)) * 0.45
      this.modelSteering += (steeringTarget - this.modelSteering) * Math.min(1, seconds * 12)
      for (const wheel of this.modelWheels) {
        if (wheel.front && !this.spec.steersWheel) wheel.pivot.rotation.y = this.modelSteering
        wheel.rollPivot.rotation[wheel.rollAxis] += (forwardSpeed * seconds) / (wheel.radius * CAR_SCALE)
      }
    }
    // Lateral speed in the car's own frame tilts the body into the slide.
    this.shell.rotation.z += (Math.max(-0.17, Math.min(0.17, -lateral * 0.024)) - this.shell.rotation.z) * Math.min(1, seconds * 10)
    this.shell.rotation.z += this.collisionRoll
    this.shell.rotation.x += (-Math.atan(grade) - this.shell.rotation.x) * Math.min(1, seconds * 10)
    // GLB 차체와 바닥 그림자도 도로 경사를 따라간다.
    this.vehicleRoot.rotation.x += (-Math.atan(grade) - this.vehicleRoot.rotation.x) * Math.min(1, seconds * 10)
    this.groundShadow.rotation.x = -Math.PI / 2 - Math.atan(grade)
    const alternateLean = Math.max(-0.24, Math.min(0.24, -lateral * (this.vehicleId === 'bike' ? 0.035 : 0.018)))
    this.alternate.rotation.z += (alternateLean - this.alternate.rotation.z) * Math.min(1, seconds * 10)
    this.alternate.rotation.z += this.collisionRoll
    this.alternate.rotation.x += (-Math.atan(grade) - this.alternate.rotation.x) * Math.min(1, seconds * 10)
    this.updateLean(suspensionDt, speed, steer)
    this.updateRider(suspensionDt, steer, boosting)
    this.updateBoostFlames(seconds, boosting)
  }

  /** 바이크는 원심력에 맞춰 코너 안쪽으로 눕는다. */
  private updateLean(dt: number, speed: number, steer: number): void {
    const demand = Math.max(-1, Math.min(1, -this.yawRate * speed / 34 + steer * Math.min(1, speed / 25) * 0.18))
    this.lean += (demand - this.lean) * (1 - Math.exp(-dt * 7))
    if (this.spec.lean > 0) {
      this.vehicleRoot.rotation.z = this.lean * this.spec.lean + this.collisionRoll
      // 앉은 채 눕는 쪽이라 서스펜션 롤은 쓰지 않는다.
      this.bodyGroup.rotation.z = 0
    }
  }

  private updateRider(dt: number, steer: number, boosting: boolean): void {
    this.smoothSteer += (Math.max(-1, Math.min(1, steer)) - this.smoothSteer) * (1 - Math.exp(-dt * 12))
    this.tuck += ((boosting ? 1 : 0) - this.tuck) * (1 - Math.exp(-dt * 5))
    const { pivot, axis, ratio } = this.spec.steering
    this.steeringTurn.setFromAxisAngle(this.steeringAxis.set(axis[0], axis[1], axis[2]).normalize(), -this.smoothSteer * ratio)
    this.steeringNode?.quaternion.multiplyQuaternions(this.steeringTurn, this.steeringRest)
    if (!this.rider || !this.spec.rider) return
    for (let i = 0; i < 2; i += 1) {
      const [x, y, z] = this.spec.rider.hand
      this.grips[i].set((i === 0 ? x : -x) - pivot[0], y - pivot[1], z - pivot[2]).applyQuaternion(this.steeringTurn)
      this.grips[i].x += pivot[0]
      this.grips[i].y += pivot[1]
      this.grips[i].z += pivot[2]
    }
    // 제동하면 앞으로 쏠리고 가속하면 뒤로 젖혀진다.
    this.rider.pose({ steer: this.smoothSteer, lean: this.lean * (this.spec.lean > 0 ? 1 : 0.45), pitch: this.bodyPitch * 1.1, tuck: this.tuck }, this.grips)
  }

  private updateSuspension(dt: number, rawDelta: number, yaw: number, speed: number, steer: number, longitudinalAcceleration: number, brakeInput: boolean, boosting: boolean): void {
    let yawRate = 0
    if (this.hasPreviousBodyYaw && dt > 0 && rawDelta <= 0.05) {
      const yawDelta = Math.atan2(Math.sin(yaw - this.previousBodyYaw), Math.cos(yaw - this.previousBodyYaw))
      yawRate = Math.max(-3, Math.min(3, yawDelta / dt))
    }
    this.previousBodyYaw = yaw
    this.hasPreviousBodyYaw = true
    this.yawRate = yawRate
    const lateralAcceleration = speed * yawRate

    let rawPitchTarget = 0
    if (brakeInput) rawPitchTarget = MAX_BRAKE_PITCH
    else if (longitudinalAcceleration > 0.35) rawPitchTarget = -Math.min(MAX_ACCEL_PITCH, longitudinalAcceleration * 0.009)
    else if (longitudinalAcceleration < -0.35) rawPitchTarget = Math.min(MAX_BRAKE_PITCH, -longitudinalAcceleration * 0.01)
    const pitchTarget = PITCH_SIGN * rawPitchTarget

    const lateralDemand = Math.max(-1, Math.min(1, lateralAcceleration / 12))
    const steeringDemand = Math.max(-1, Math.min(1, steer)) * Math.min(1, speed / 10)
    const rollDemand = Math.max(-1, Math.min(1, lateralDemand * 0.78 + steeringDemand * 0.22))
    const rollTarget = ROLL_SIGN * rollDemand * MAX_BODY_ROLL

    this.suspensionTime += dt
    const pitchSpringAcceleration = (pitchTarget - this.bodyPitch) * SUSPENSION_OMEGA * SUSPENSION_OMEGA
      - 2 * SUSPENSION_OMEGA * this.bodyPitchVelocity
    const rollSpringAcceleration = (rollTarget - this.bodyRoll) * SUSPENSION_OMEGA * SUSPENSION_OMEGA
      - 2 * SUSPENSION_OMEGA * this.bodyRollVelocity
    this.bodyPitchVelocity += pitchSpringAcceleration * dt
    this.bodyRollVelocity += rollSpringAcceleration * dt
    this.bodyPitch += this.bodyPitchVelocity * dt
    this.bodyRoll += this.bodyRollVelocity * dt

    const pitchPositiveLimit = PITCH_SIGN > 0 ? MAX_BRAKE_PITCH : MAX_ACCEL_PITCH
    const pitchNegativeLimit = PITCH_SIGN > 0 ? MAX_ACCEL_PITCH : MAX_BRAKE_PITCH
    if (this.bodyPitch > pitchPositiveLimit) {
      this.bodyPitch = pitchPositiveLimit
      if (this.bodyPitchVelocity > 0) this.bodyPitchVelocity = 0
    } else if (this.bodyPitch < -pitchNegativeLimit) {
      this.bodyPitch = -pitchNegativeLimit
      if (this.bodyPitchVelocity < 0) this.bodyPitchVelocity = 0
    }
    if (this.bodyRoll > MAX_BODY_ROLL) {
      this.bodyRoll = MAX_BODY_ROLL
      if (this.bodyRollVelocity > 0) this.bodyRollVelocity = 0
    } else if (this.bodyRoll < -MAX_BODY_ROLL) {
      this.bodyRoll = -MAX_BODY_ROLL
      if (this.bodyRollVelocity < 0) this.bodyRollVelocity = 0
    }

    const speedFactor = Math.min(1, speed / 18)
    const bounceAmplitude = (0.014 + (boosting ? 0.004 : 0)) * speedFactor
    const bounce = Math.sin(this.suspensionTime * (boosting ? 39 : 31)) * bounceAmplitude
    const loadSink = Math.min(0.007, Math.abs(longitudinalAcceleration) * 0.00035)
      + Math.min(0.003, Math.abs(lateralAcceleration) * 0.00012)
      + speedFactor * 0.002
      + (boosting ? 0.002 : 0)
    this.bodyGroup.position.y = this.bodyPivotY + bounce - loadSink
    this.bodyGroup.rotation.x = this.bodyPitch
    this.bodyGroup.rotation.z = this.bodyRoll + this.collisionRoll
  }

  private updateLights(seconds: number, brakeInput: boolean, forwardSpeed: number): void {
    const deceleration = seconds > 0.001 ? (this.previousForwardSpeed - forwardSpeed) / seconds : 0
    if (brakeInput || forwardSpeed < -0.15 || deceleration > 9) {
      this.brakeEmissiveIntensity = 3.8
    } else {
      this.brakeEmissiveIntensity += (0.5 - this.brakeEmissiveIntensity) * (1 - Math.exp(-Math.max(0, seconds) * 8))
    }
    this.previousForwardSpeed = forwardSpeed
    for (const material of this.brakeMaterials) material.emissiveIntensity = this.brakeEmissiveIntensity
    for (const material of this.headlightMaterials) material.emissiveIntensity = 2.4
    if (this.brakeRoadGlow) {
      const brakeAmount = Math.max(0, Math.min(1, (this.brakeEmissiveIntensity - 0.5) / 3.3))
      this.brakeRoadGlow.intensity = 0.06 + brakeAmount * 0.84
    }
  }

  private updateBoostFlames(seconds: number, boosting: boolean): void {
    this.boostTime += seconds
    FLAME_TIME.value = this.boostTime
    this.boostLevel += ((boosting ? 1 : 0) - this.boostLevel) * (1 - Math.exp(-Math.max(0, seconds) * (boosting ? 14 : 9)))
    for (const flame of this.boostFlames) {
      flame.visible = this.boostLevel > 0.03
      flame.scale.set(0.9 + this.boostLevel * 0.5, 0.9 + this.boostLevel * 0.5, this.boostLevel * (1.75 + 0.25 * Math.sin(this.boostTime * 47)))
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.disposeName()
    const sharedGeometries = new Set<THREE.BufferGeometry>([FLAME_GEOMETRY, SPARK_GEOMETRY])
    const sharedMaterials = new Set<THREE.Material>([
      DARK, TYRE, RIM, SEAT, HEAD, TAIL, SHADOW, FLAME_MATERIAL, SPARK_MATERIAL,
    ])
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    for (const group of [this.root, this.effects]) group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      if (!sharedGeometries.has(object.geometry) && !isRiderResource(object.geometry)) geometries.add(object.geometry)
      if (this.externalObjects.has(object)) return
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) {
        if (!sharedMaterials.has(material) && !isRiderResource(material) && !this.externalMaterials.has(material)) materials.add(material)
      }
    })
    this.rider?.dispose()
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    for (const material of this.externalMaterials) material.dispose()
    this.externalObjects.clear()
    this.externalMaterials.clear()
    const externalAsset = this.retainedExternalAsset
    this.retainedExternalAsset = null
    if (externalAsset) {
      externalAsset.references = Math.max(0, externalAsset.references - 1)
      disposeExternalAssetIfUnused(externalAsset)
    }
    this.root.removeFromParent()
    this.effects.removeFromParent()
  }
}
