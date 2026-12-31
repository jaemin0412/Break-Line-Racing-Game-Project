import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { assetUrl } from '../engine/assets'
import type { VehicleId } from './vehicles'

export const SEAT_COLORS = { p1: '#ff6b4a', p2: '#38d6ff', p3: '#ffd84a', p4: '#b68cff' } as const

const PAINT: Record<string, THREE.MeshPhysicalMaterial> = {}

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
  if (!PAINT[color]) PAINT[color] = new THREE.MeshPhysicalMaterial({
    color, metalness: 0.85, roughness: 0.15, clearcoat: 0.92, clearcoatRoughness: 0.12,
  })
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
const SHADOW = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.55, depthWrite: false, alphaMap: contactShadowTexture() })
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

type DriftPuff = { age: number; life: number; x: number; y: number; z: number; vx: number; vz: number; vy: number }
const PUFF_POOL_SIZE = 28
const PUFF_GEOMETRY = new THREE.SphereGeometry(0.24, 7, 5)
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
const MAX_BODY_ROLL = 0.105
const SUSPENSION_OMEGA = 8
export type WheelPosition = 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight'
/** Fill an entry with an exact GLB node name when automatic wheel-name matching is insufficient. */
export const MANUAL_WHEEL_NODE_NAMES: Partial<Record<WheelPosition, string>> = {
  frontLeft: 'go-kart_wheel_front_l',
  frontRight: 'go-kart_wheel_front_r',
  rearLeft: 'go-kart_wheel_rear_l',
  rearRight: 'go-kart_wheel_rear_r',
}

type ExternalModelAsset = { scene: THREE.Group; filename: string; references: number; disposed: boolean }
type ModelWheel = { node: THREE.Object3D; pivot: THREE.Group; rollPivot: THREE.Group; rollAxis: 'x' | 'y' | 'z'; radius: number; front: boolean }
type VehicleLightRole = 'brake' | 'head' | null
const modelLoader = new GLTFLoader()
let externalModelPromise: Promise<ExternalModelAsset | null> | null = null
let cachedExternalAsset: ExternalModelAsset | null = null
let pendingExternalModelConsumers = 0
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

function loadExternalModel(): Promise<ExternalModelAsset | null> {
  if (!externalModelPromise) {
    externalModelPromise = Promise.resolve()
      .then(() => fetch(assetUrl('models/manifest.json')))
      .then(response => {
        if (!response.ok) throw new Error(`model manifest request failed (${response.status})`)
        return response.json() as Promise<{ playerVehicle?: unknown }>
      })
      .then(async manifest => {
        const filename = manifest.playerVehicle
        if (typeof filename !== 'string' || !/^[a-z0-9][a-z0-9._-]*\.glb$/i.test(filename)) {
          console.warn('[CarModel] No playerVehicle GLB is configured in public/models/manifest.json; keeping the built-in vehicle.')
          return null
        }
        const gltf = await modelLoader.loadAsync(assetUrl(`models/${filename}`))
        const asset = { scene: gltf.scene, filename, references: 0, disposed: false }
        cachedExternalAsset = asset
        return asset
      })
      .catch(error => {
        console.error('[CarModel] GLB load failed; keeping the built-in vehicle.', error)
        return null
      })
  }
  return externalModelPromise
}

function disposeExternalAssetIfUnused(asset: ExternalModelAsset): void {
  if (asset.references > 0 || pendingExternalModelConsumers > 0 || asset.disposed) return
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
  if (cachedExternalAsset === asset) {
    cachedExternalAsset = null
    externalModelPromise = null
  }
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
  private readonly rider = new THREE.Group()
  private readonly wheels: THREE.Mesh[] = []
  private readonly steered: THREE.Group[] = []
  private readonly modelWheels: ModelWheel[] = []
  private readonly externalObjects = new Set<THREE.Object3D>()
  private readonly externalMaterials = new Set<THREE.Material>()
  private readonly brakeMaterials = new Set<THREE.MeshStandardMaterial>()
  private readonly headlightMaterials = new Set<THREE.MeshStandardMaterial>()
  private brakeRoadGlow: THREE.PointLight | null = null
  private readonly discoveredBrakeNames = new Set<string>()
  private readonly discoveredHeadlightNames = new Set<string>()
  private readonly puffs: DriftPuff[] = []
  private readonly puffMesh: THREE.InstancedMesh
  private readonly sparks: CollisionSpark[] = []
  private readonly sparkMesh: THREE.InstancedMesh
  private readonly puffOpacity: Float32Array
  private readonly puffOpacityAttribute: THREE.InstancedBufferAttribute
  private readonly puffMatrix = new THREE.Matrix4()
  private readonly puffPosition = new THREE.Vector3()
  private readonly puffScale = new THREE.Vector3(1, 1, 1)
  private readonly puffRotation = new THREE.Quaternion()
  private readonly sparkPosition = new THREE.Vector3()
  private readonly sparkScale = new THREE.Vector3(1, 1, 1)
  private readonly sparkRotation = new THREE.Quaternion()
  private readonly sparkMatrix = new THREE.Matrix4()
  private particleLimit = PUFF_POOL_SIZE
  private readonly boostFlames: THREE.Mesh[] = []
  private fallbackBrakeMaterial!: THREE.MeshStandardMaterial
  private fallbackHeadlightMaterial!: THREE.MeshStandardMaterial
  private altSteering: THREE.Group | null = null
  private puffClock = 0
  private puffIndex = 0
  private sparkIndex = 0
  private collisionRoll = 0
  private collisionRollVelocity = 0
  private collisionBrakeSeconds = 0
  private spin = 0
  private boostTime = 0
  private modelSteering = 0
  private bodyPivotY = 0
  private readonly groundShadow: THREE.Mesh
  private bodyPitch = 0
  private bodyPitchVelocity = 0
  private bodyRoll = 0
  private bodyRollVelocity = 0
  private previousBodyYaw = 0
  private hasPreviousBodyYaw = false
  private suspensionTime = 0
  private seatColor = '#ffffff'
  private previousForwardSpeed = 0
  private brakeEmissiveIntensity = 0.5
  private hasModelBrakeLights = false
  private hasModelHeadlights = false
  private retainedExternalAsset: ExternalModelAsset | null = null
  private disposed = false

  constructor(color: string, vehicleId: VehicleId = 'kart', particleLimit = PUFF_POOL_SIZE) {
    this.vehicleId = vehicleId
    this.seatColor = color
    const body = paint(color)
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
    for (let i = 0; i < PUFF_POOL_SIZE; i += 1) {
      this.puffs.push({ age: 1, life: 0.55, x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0 })
    }
    const puffGeometry = PUFF_GEOMETRY.clone()
    this.puffOpacity = new Float32Array(PUFF_POOL_SIZE)
    this.puffOpacityAttribute = new THREE.InstancedBufferAttribute(this.puffOpacity, 1).setUsage(THREE.DynamicDrawUsage)
    puffGeometry.setAttribute('instanceOpacity', this.puffOpacityAttribute)
    const puffMaterial = new THREE.MeshBasicMaterial({ color: '#f7f2e6', transparent: true, opacity: 0.52, depthWrite: false })
    puffMaterial.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float instanceOpacity;\nvarying float vInstanceOpacity;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInstanceOpacity = instanceOpacity;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vInstanceOpacity;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vInstanceOpacity;')
    }
    puffMaterial.customProgramCacheKey = () => 'drift-puff-instance-opacity-v1'
    this.puffMesh = new THREE.InstancedMesh(puffGeometry, puffMaterial, PUFF_POOL_SIZE)
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.puffMesh.matrixAutoUpdate = false
    const hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0)
    for (let i = 0; i < PUFF_POOL_SIZE; i += 1) this.puffMesh.setMatrixAt(i, hiddenMatrix)
    this.puffMesh.instanceMatrix.needsUpdate = true
    this.effects.add(this.puffMesh)
    this.setParticleLimit(particleLimit)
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
    if (vehicleId === 'kart') {
      this.shell.add(this.rider)
      this.buildRider(this.rider, 'kart', body)
    }

    for (const x of [-0.56, 0.56]) this.addExhaust(this.shell, x, 0.34, -2.13)

    // Rear wing.
    this.shell.add(box(0.07, 0.32, 0.12, 0.62, 1.12, -1.96, DARK))
    this.shell.add(box(0.07, 0.32, 0.12, -0.62, 1.12, -1.96, DARK))
    this.shell.add(box(1.66, 0.07, 0.44, 0, 1.3, -2.0, body))

    this.shell.add(box(0.44, 0.11, 0.07, 0.58, 0.72, 2.09, this.fallbackHeadlightMaterial))
    this.shell.add(box(0.44, 0.11, 0.07, -0.58, 0.72, 2.09, this.fallbackHeadlightMaterial))
    this.shell.add(box(0.5, 0.1, 0.06, 0.55, 0.7, -2.09, this.fallbackBrakeMaterial))
    this.shell.add(box(0.5, 0.1, 0.06, -0.55, 0.7, -2.09, this.fallbackBrakeMaterial))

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
    this.groundShadow = shadow

    if (vehicleId === 'bike') {
      this.buildBike(body)
      this.alternate.add(this.rider)
      this.buildRider(this.rider, 'bike', body)
    }
    if (vehicleId === 'atv') {
      this.buildAtv(body)
      this.alternate.add(this.rider)
      this.buildRider(this.rider, 'atv', body)
    }
    this.shell.visible = vehicleId === 'kart'
    this.alternate.visible = vehicleId !== 'kart'
    void this.attachExternalModel()
  }

  private async attachExternalModel(): Promise<void> {
    if (this.vehicleId !== 'kart') return
    pendingExternalModelConsumers += 1
    const asset = await loadExternalModel()
    pendingExternalModelConsumers = Math.max(0, pendingExternalModelConsumers - 1)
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
    for (const wheel of this.modelWheels) this.vehicleRoot.attach(wheel.pivot)
    const boundsSize = modelBounds.getSize(new THREE.Vector3())
    this.bodyPivotY = modelBounds.min.y + boundsSize.y * 0.5
    this.bodyGroup.position.set(0, this.bodyPivotY, 0)
    this.bodyParts.position.set(0, -this.bodyPivotY, 0)
    this.bodyGroup.rotation.x = this.bodyPitch
    this.bodyGroup.rotation.z = this.bodyRoll
    this.vehicleRoot.updateWorldMatrix(true, true)
    this.brakeMaterials.delete(this.fallbackBrakeMaterial)
    this.headlightMaterials.delete(this.fallbackHeadlightMaterial)
    if (!this.hasModelBrakeLights) this.addDummyLightBars(modelBounds, 'brake')
    if (!this.hasModelHeadlights) this.addDummyLightBars(modelBounds, 'head')
    this.addRoadGlowLights(modelBounds)
    this.moveSelectedBoostFlames()
    if (this.rider.parent !== this.vehicleRoot) this.vehicleRoot.attach(this.rider)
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
    if (diagnostics.triangles > 50000) console.warn(`[CarModel] Model is relatively dense (${diagnostics.triangles.toLocaleString()} triangles); consider simplifying it if frame rate drops.`)
    if (diagnostics.maxTextureEdge > 2048) console.warn(`[CarModel] Model texture edge reaches ${diagnostics.maxTextureEdge}px; consider reducing oversized textures if frame rate drops.`)
  }

  private normalizeModel(model: THREE.Group): { scale: number; floorOffset: number } {
    model.updateMatrixWorld(true)
    const sourceBounds = new THREE.Box3().setFromObject(model)
    const sourceSize = sourceBounds.getSize(new THREE.Vector3())
    const targetGroup = this.vehicleId === 'kart' ? this.shell : this.alternate
    targetGroup.updateMatrixWorld(true)
    const targetSize = new THREE.Box3().setFromObject(targetGroup).getSize(new THREE.Vector3())
    const sourceLong = Math.max(sourceSize.x, sourceSize.z)
    const sourceShort = Math.min(sourceSize.x, sourceSize.z)
    const targetLong = Math.max(targetSize.x, targetSize.z)
    const targetShort = Math.min(targetSize.x, targetSize.z)
    const ratios = [
      sourceLong > 1e-6 ? targetLong / sourceLong : 1,
      sourceShort > 1e-6 ? targetShort / sourceShort : 1,
      sourceSize.y > 1e-6 ? targetSize.y / sourceSize.y : 1,
    ].filter(value => Number.isFinite(value) && value > 0)
    const scale = Math.min(...ratios)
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
        const cacheKey = `${source.uuid}:${role}`
        const cached = materialCache.get(cacheKey)
        if (cached) return cached

        let material: THREE.Material
        if (role === 'brake' || role === 'head') {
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
            physical.color.set(this.seatColor)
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

  private addDummyLightBars(bounds: THREE.Box3, role: 'brake' | 'head'): void {
    if (bounds.isEmpty()) return
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -MODEL_YAW_OFFSET)
    const side = new THREE.Vector3(forward.z, 0, -forward.x)
    const halfLength = Math.abs(forward.x) * size.x / 2 + Math.abs(forward.z) * size.z / 2
    const halfWidth = Math.abs(side.x) * size.x / 2 + Math.abs(side.z) * size.z / 2
    const barWidth = Math.max(0.12, Math.min(0.42, halfWidth * 0.26))
    const barHeight = Math.max(0.045, size.y * 0.035)
    const barDepth = Math.max(0.04, Math.max(size.x, size.z) * 0.014)
    const geometry = new THREE.BoxGeometry(barWidth, barHeight, barDepth)
    const color = role === 'brake' ? '#ff1a1a' : '#eef6ff'
    const material = new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: role === 'brake' ? 0.5 : 2.4,
      metalness: 0.08, roughness: 0.22, toneMapped: false,
    })
    const angle = Math.atan2(-side.z, side.x)
    const forwardSign = role === 'head' ? 1 : -1
    const y = bounds.min.y + size.y * (role === 'head' ? 0.4 : 0.32)
    for (const sideSign of [-1, 1]) {
      const light = new THREE.Mesh(geometry, material)
      light.position.copy(center)
        .addScaledVector(forward, forwardSign * Math.max(0, halfLength - barDepth * 0.45))
        .addScaledVector(side, sideSign * halfWidth * 0.62)
      light.position.y = y
      light.rotation.y = angle
      light.castShadow = false
      light.receiveShadow = false
      this.bodyParts.add(light)
    }
    if (role === 'brake') this.brakeMaterials.add(material)
    else this.headlightMaterials.add(material)
  }

  private addRoadGlowLights(bounds: THREE.Box3): void {
    if (bounds.isEmpty()) return
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -MODEL_YAW_OFFSET)
    const halfLength = Math.abs(forward.x) * size.x / 2 + Math.abs(forward.z) * size.z / 2
    const y = bounds.min.y + size.y * 0.32
    const front = new THREE.PointLight(0xeef6ff, 0.9, 8, 2)
    front.castShadow = false
    front.position.copy(center).addScaledVector(forward, halfLength * 0.82)
    front.position.y = y
    this.bodyParts.add(front)

    const rear = new THREE.PointLight(0xff1a1a, 0.06, 8, 2)
    rear.castShadow = false
    rear.position.copy(center).addScaledVector(forward, -halfLength * 0.82)
    rear.position.y = y
    this.bodyParts.add(rear)
    this.brakeRoadGlow = rear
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
    const overrides = Object.entries(MANUAL_WHEEL_NODE_NAMES).filter((entry): entry is [WheelPosition, string] => Boolean(entry[1]))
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

  private moveSelectedBoostFlames(): void {
    const range = this.vehicleId === 'kart' ? [0, 4] : this.vehicleId === 'bike' ? [4, 6] : [6, 10]
    const selected = this.boostFlames.slice(range[0], range[1])
    const keep = new Set(selected)
    this.root.updateWorldMatrix(true, true)
    this.vehicleRoot.updateWorldMatrix(true, true)
    for (const flame of this.boostFlames) {
      if (keep.has(flame)) this.vehicleRoot.attach(flame)
      else flame.removeFromParent()
    }
    this.boostFlames.splice(0, this.boostFlames.length, ...selected)
  }

  private disposeFallbackGroup(group: THREE.Group): void {
    const sharedGeometries = new Set([PUFF_GEOMETRY, BOOST_OUTER_GEOMETRY, BOOST_CORE_GEOMETRY])
    const sharedMaterials = new Set<THREE.Material>([
      ...Object.values(PAINT), DARK, TYRE, RIM, SEAT, HELMET, VISOR, HEAD, TAIL, SHADOW, BOOST_OUTER_MATERIAL, BOOST_CORE_MATERIAL,
    ])
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      if (!sharedGeometries.has(object.geometry)) geometries.add(object.geometry)
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) if (!sharedMaterials.has(material)) materials.add(material)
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

  setParticleLimit(limit: number): void {
    this.particleLimit = Math.max(1, Math.min(PUFF_POOL_SIZE, Math.floor(limit)))
    this.puffIndex %= this.particleLimit
    this.puffMesh.count = this.particleLimit
    for (let i = this.particleLimit; i < PUFF_POOL_SIZE; i += 1) {
      this.puffs[i].age = this.puffs[i].life
      this.puffOpacity[i] = 0
      this.puffMesh.setMatrixAt(i, this.puffMatrix.makeScale(0, 0, 0))
    }
    this.puffMesh.instanceMatrix.needsUpdate = true
    this.puffOpacityAttribute.needsUpdate = true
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
  update(x: number, z: number, yaw: number, vx: number, vz: number, steer: number, seconds: number, drift = 0, y = 0, grade = 0, boosting = false, brakeInput = false): void {
    this.root.position.set(x, y, z)
    this.root.rotation.y = yaw
    const speed = Math.hypot(vx, vz)
    const forwardSpeed = vx * Math.sin(yaw) + vz * Math.cos(yaw)
    const lateral = vx * Math.cos(yaw) - vz * Math.sin(yaw)
    const slide = Math.max(Math.min(1, Math.max(0, drift)), Math.min(1, Math.max(0, (Math.abs(lateral) - 2.2) / 5)))
    const rawDelta = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
    const suspensionDt = Math.min(rawDelta, 0.05)
    const longitudinalAcceleration = rawDelta > 0 && rawDelta <= 0.05
      ? (forwardSpeed - this.previousForwardSpeed) / suspensionDt
      : 0
    this.spin = (this.spin + (speed * seconds) / 0.36) % (Math.PI * 2)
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
        if (wheel.front) wheel.pivot.rotation.y = this.modelSteering
        wheel.rollPivot.rotation[wheel.rollAxis] += (forwardSpeed * seconds) / wheel.radius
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
    this.updatePuffs(x, z, y, yaw, vx, vz, lateral, slide, seconds)
    this.updateBoostFlames(seconds, boosting)
  }

  private updateSuspension(dt: number, rawDelta: number, yaw: number, speed: number, steer: number, longitudinalAcceleration: number, brakeInput: boolean, boosting: boolean): void {
    let yawRate = 0
    if (this.hasPreviousBodyYaw && dt > 0 && rawDelta <= 0.05) {
      const yawDelta = Math.atan2(Math.sin(yaw - this.previousBodyYaw), Math.cos(yaw - this.previousBodyYaw))
      yawRate = Math.max(-3, Math.min(3, yawDelta / dt))
    }
    this.previousBodyYaw = yaw
    this.hasPreviousBodyYaw = true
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
    for (let i = 0; i < this.particleLimit; i += 1) {
      const puff = this.puffs[i]
      if (puff.age >= puff.life) {
        this.puffOpacity[i] = 0
        this.puffMesh.setMatrixAt(i, this.puffMatrix.makeScale(0, 0, 0))
        continue
      }
      puff.age += seconds
      const life = Math.min(1, puff.age / puff.life)
      puff.x += puff.vx * seconds
      puff.y += puff.vy * seconds
      puff.z += puff.vz * seconds
      puff.vy += 0.5 * seconds
      if (life >= 1) {
        this.puffOpacity[i] = 0
        this.puffMesh.setMatrixAt(i, this.puffMatrix.makeScale(0, 0, 0))
      } else {
        this.puffOpacity[i] = 1 - life
        this.puffPosition.set(puff.x, puff.y, puff.z)
        this.puffScale.setScalar(0.22 + life * 1.05)
        this.puffMatrix.compose(this.puffPosition, this.puffRotation, this.puffScale)
        this.puffMesh.setMatrixAt(i, this.puffMatrix)
      }
    }
    this.puffMesh.instanceMatrix.needsUpdate = true
    this.puffOpacityAttribute.needsUpdate = true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const sharedGeometries = new Set([PUFF_GEOMETRY, BOOST_OUTER_GEOMETRY, BOOST_CORE_GEOMETRY, SPARK_GEOMETRY])
    const sharedMaterials = new Set<THREE.Material>([
      ...Object.values(PAINT), DARK, TYRE, RIM, SEAT, HELMET, VISOR, HEAD, TAIL, SHADOW, BOOST_OUTER_MATERIAL, BOOST_CORE_MATERIAL, SPARK_MATERIAL,
    ])
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    for (const group of [this.root, this.effects]) group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      if (!sharedGeometries.has(object.geometry)) geometries.add(object.geometry)
      if (this.externalObjects.has(object)) return
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) {
        if (!sharedMaterials.has(material) && !this.externalMaterials.has(material)) materials.add(material)
      }
    })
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

  private emitPuff(x: number, z: number, y: number, yaw: number, vx: number, vz: number, lateral: number, wheelSide: number): void {
    const puff = this.puffs[this.puffIndex]
    this.puffIndex = (this.puffIndex + 1) % this.particleLimit
    if (puff.age < puff.life * 0.6) return
    const lx = wheelSide * 0.9
    const lz = -1.58
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    puff.x = x + cos * lx + sin * lz
    puff.y = y + 0.28
    puff.z = z - sin * lx + cos * lz
    puff.age = 0
    puff.life = 0.48 + Math.random() * 0.18
    const slip = Math.sign(lateral) || wheelSide
    puff.vx = -vx * 0.1 + cos * slip * 1.1 + (Math.random() - 0.5) * 0.5
    puff.vz = -vz * 0.1 - sin * slip * 1.1 + (Math.random() - 0.5) * 0.5
    puff.vy = 0.8 + Math.random() * 0.55
  }
}
