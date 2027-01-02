import * as THREE from 'three'
import type { Track, TrackNearest } from './track'
import { CAR_SCALE, type VehicleModelSpec } from './vehicleModels'

/** 코스마다 다른 흙먼지. `spray`는 포장도로에서도 날리는 양으로, 눈길에서만 쓴다. */
export type DustLook = { color: string; amount: number; spray: number }

/** 한 프레임 동안의 차 한 대. 바퀴가 만드는 흔적에 필요한 값만 담는다. */
export type EffectCar = {
  key: string
  spec: VehicleModelSpec
  x: number
  y: number
  z: number
  yaw: number
  vx: number
  vz: number
  /** 0~1. 드리프트로 미끄러지는 정도. */
  drift: number
  brake: number
  throttle: number
  surface: TrackNearest
}

type WheelTrail = { x: number; y: number; z: number; ready: boolean; marking: boolean; left: THREE.Vector3; right: THREE.Vector3; strength: number; smoke: number; dust: number }
type Puff = { age: number; life: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; grow: number; spin: number; angle: number; alpha: number; r: number; g: number; b: number }

/** 스키드 마크가 남아 있는 시간(초). */
export const SKID_SECONDS = 26
const STEP_LENGTH = 0.45

/** 미끄러짐과 제동으로 정하는 스키드 마크의 진하기(0~1). */
export function skidStrength(lateral: number, forward: number, drift: number, brake: number): number {
  const speed = Math.hypot(lateral, forward)
  if (speed < 4) return 0
  const slip = Math.min(1, Math.max(0, (Math.abs(lateral) - 1.8) / 6))
  const lock = Math.max(0, brake - 0.55) / 0.45 * Math.min(1, Math.max(0, (Math.abs(forward) - 14) / 22))
  return Math.min(1, Math.max(slip, drift * 0.9, lock * 0.75))
}

/** 바퀴 중심이 포장도로 가장자리를 넘은 거리(m). 음수면 도로 위다. */
export function offRoad(surface: Pick<TrackNearest, 'lateral' | 'halfWidth'>, wheelOffset: number): number {
  return Math.abs(surface.lateral + wheelOffset) - surface.halfWidth
}

function puffTexture(): THREE.DataTexture {
  const size = 64
  const pixels = new Uint8Array(size * size * 4)
  const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s) }
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const fx = (x - ix) ** 2 * (3 - 2 * (x - ix))
    const fy = (y - iy) ** 2 * (3 - 2 * (y - iy))
    return (hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx) * (1 - fy) + (hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx) * fy
  }
  const cloud = (x: number, y: number) => noise(x * 5, y * 5) * 0.55 + noise(x * 11 + 7, y * 11) * 0.3 + noise(x * 23, y * 23 + 3) * 0.15
  for (let j = 0; j < size; j += 1) for (let i = 0; i < size; i += 1) {
    const x = (i + 0.5) / size
    const y = (j + 0.5) / size
    const radius = Math.hypot(x - 0.5, y - 0.5) * 2
    const n = cloud(x, y)
    const alpha = Math.max(0, Math.min(1, (1 - radius) * 1.9 + (n - 0.62) * 1.5)) * Math.max(0, Math.min(1, (1 - radius) * 6))
    pixels.set([Math.round(150 + n * 105), 0, 0, Math.round(alpha * 255)], (j * size + i) * 4)
  }
  const texture = new THREE.DataTexture(pixels, size, size)
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/**
 * 노면에 남는 스키드 마크와 타이어 연기, 흙먼지, 속도선. 모든 차가 하나씩의 버퍼를 나눠 써서 그리기 호출은 세 번이다.
 */
export class TrackEffects {
  readonly group = new THREE.Group()
  private readonly trails = new Map<string, WheelTrail[]>()
  private readonly skidCount: number
  private skidNext = 0
  private readonly skid: THREE.Mesh
  private readonly skidPosition: THREE.BufferAttribute
  private readonly skidInfo: THREE.BufferAttribute
  private readonly skidMaterial: THREE.ShaderMaterial
  private readonly puffs: Puff[] = []
  private puffNext = 0
  private readonly smoke: THREE.InstancedMesh
  private readonly puffPlace: THREE.InstancedBufferAttribute
  private readonly puffColor: THREE.InstancedBufferAttribute
  private readonly puffAngle: THREE.InstancedBufferAttribute
  private readonly lines: THREE.InstancedMesh
  private readonly linePlace: THREE.InstancedBufferAttribute
  private readonly lineMaterial: THREE.ShaderMaterial
  private lineLevel = 0
  private time = 0
  private readonly dust = new THREE.Color('#9a8a6a')
  private dustLook: DustLook = { color: '#9a8a6a', amount: 1, spray: 0 }
  private readonly light = new THREE.Color(1, 1, 1)
  private track: Track | null = null
  private readonly side = new THREE.Vector3()

  /** `budget`은 화질별 입자 예산(낮음 14, 보통 이상 28). */
  constructor(budget: number) {
    this.skidCount = budget >= 28 ? 2400 : 900
    this.skidPosition = new THREE.BufferAttribute(new Float32Array(this.skidCount * 12), 3).setUsage(THREE.DynamicDrawUsage)
    // x: 진하기, y: 생긴 시각, z: 폭 방향 위치.
    this.skidInfo = new THREE.BufferAttribute(new Float32Array(this.skidCount * 12), 3).setUsage(THREE.DynamicDrawUsage)
    const index = new Uint32Array(this.skidCount * 6)
    for (let i = 0; i < this.skidCount; i += 1) index.set([0, 1, 2, 2, 1, 3].map(corner => i * 4 + corner), i * 6)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', this.skidPosition)
    geometry.setAttribute('info', this.skidInfo)
    geometry.setIndex(new THREE.BufferAttribute(index, 1))
    this.skidMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: /* glsl */`
        attribute vec3 info; varying vec3 vInfo; varying vec2 vPlace;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vInfo = info; vPlace = position.xz;
          vec3 transformed = position;
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vec4 mvPosition = viewMatrix * worldPosition;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vInfo; varying vec2 vPlace; uniform float uTime;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float age = clamp((uTime - vInfo.y) / ${SKID_SECONDS.toFixed(1)}, 0.0, 1.0);
          float edge = smoothstep(1.0, 0.72, abs(vInfo.z));
          // 트레드 홈과 노면 굵기 때문에 고르지 않게 묻는다.
          float tread = 0.78 + 0.22 * smoothstep(-0.2, 0.5, cos(vInfo.z * 11.0));
          float grain = 0.72 + 0.28 * fract(sin(dot(floor(vPlace * 26.0), vec2(12.9898, 78.233))) * 43758.5453);
          float alpha = vInfo.x * edge * tread * grain * (1.0 - age * age) * 0.72;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(vec3(0.008, 0.008, 0.009), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -16,
    })
    this.skid = new THREE.Mesh(geometry, this.skidMaterial)
    this.skid.frustumCulled = false
    this.skid.renderOrder = 4
    this.group.add(this.skid)

    const count = budget >= 28 ? 260 : 90
    for (let i = 0; i < count; i += 1) this.puffs.push({ age: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, spin: 0, angle: 0, alpha: 0, r: 1, g: 1, b: 1 })
    const instanced = (size: number, length: number) => new THREE.InstancedBufferAttribute(new Float32Array(length * size), size).setUsage(THREE.DynamicDrawUsage)
    const quad = new THREE.PlaneGeometry(1, 1)
    this.puffPlace = instanced(4, count)
    this.puffColor = instanced(4, count)
    this.puffAngle = instanced(1, count)
    quad.setAttribute('place', this.puffPlace)
    quad.setAttribute('tone', this.puffColor)
    quad.setAttribute('angle', this.puffAngle)
    this.smoke = new THREE.InstancedMesh(quad, new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tPuff: { value: null } }]),
      vertexShader: /* glsl */`
        attribute vec4 place; attribute vec4 tone; attribute float angle;
        varying vec2 vUv; varying vec4 vTone; varying float vTop;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vec4 worldPosition = vec4(place.xyz, 1.0);
          vec4 mvPosition = viewMatrix * worldPosition;
          float c = cos(angle); float s = sin(angle);
          vec2 corner = mat2(c, s, -s, c) * position.xy;
          vTop = corner.y;
          mvPosition.xy += corner * place.w;
          vTone = tone;
          // 카메라 바로 앞에서는 화면을 가리지 않게 걷어 낸다.
          vTone.a *= smoothstep(2.2, 5.5, -mvPosition.z);
          vec3 transformed = place.xyz;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying vec4 vTone; varying float vTop; uniform sampler2D tPuff;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          vec4 puff = texture2D(tPuff, vUv);
          float alpha = puff.a * vTone.a;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(vTone.rgb * puff.r * (0.86 + vTop * 0.5), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, fog: true,
    }), count)
    ;(this.smoke.material as THREE.ShaderMaterial).uniforms.tPuff.value = puffTexture()
    this.smoke.frustumCulled = false
    this.smoke.renderOrder = 6
    this.group.add(this.smoke)

    const lineCount = budget >= 28 ? 70 : 30
    const line = new THREE.PlaneGeometry(1, 1)
    this.linePlace = instanced(4, lineCount)
    line.setAttribute('place', this.linePlace)
    this.lineMaterial = new THREE.ShaderMaterial({
      uniforms: { uAlong: { value: new THREE.Vector3(0, 0, 1) }, uLevel: { value: 0 }, uLength: { value: 3 } },
      vertexShader: /* glsl */`
        attribute vec4 place; uniform vec3 uAlong; uniform float uLength; varying vec2 vUv; varying float vFade;
        void main() {
          vUv = uv;
          vec3 centre = place.xyz;
          vec3 across = normalize(cross(uAlong, cameraPosition - centre));
          vec4 view = viewMatrix * vec4(centre + uAlong * position.y * uLength + across * position.x * 0.022, 1.0);
          vFade = place.w * smoothstep(1.0, 4.0, -view.z);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying float vFade; uniform float uLevel;
        void main() {
          float shape = smoothstep(0.0, 0.7, vUv.y) * smoothstep(1.0, 0.85, vUv.y) * max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0));
          gl_FragColor = vec4(vec3(0.75, 0.88, 1.0) * shape * vFade * uLevel * 0.6, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    })
    this.lines = new THREE.InstancedMesh(line, this.lineMaterial, lineCount)
    this.lines.frustumCulled = false
    this.lines.renderOrder = 7
    this.lines.visible = false
    this.group.add(this.lines)
  }

  /** 코스가 바뀌면 남은 흔적을 지우고 먼지 색과 조명을 새로 맞춘다. */
  setWorld(scene: THREE.Scene, track: Track, dust: DustLook): void {
    scene.add(this.group)
    this.track = track
    this.dustLook = dust
    this.dust.set(dust.color)
    this.light.setRGB(0.05, 0.05, 0.05)
    // 연기는 조명을 받지 않는 재질이라, 장면의 해와 하늘빛을 미리 더해 밝기를 맞춘다.
    scene.traverse(object => {
      if (object instanceof THREE.HemisphereLight) this.add(object.color, object.intensity / Math.PI)
      else if (object instanceof THREE.DirectionalLight) this.add(object.color, object.intensity / Math.PI * 0.65)
    })
    this.light.r = Math.min(1.1, this.light.r)
    this.light.g = Math.min(1.1, this.light.g)
    this.light.b = Math.min(1.1, this.light.b)
    this.clear()
  }

  private add(color: THREE.Color, amount: number): void {
    this.light.r += color.r * amount
    this.light.g += color.g * amount
    this.light.b += color.b * amount
  }

  clear(): void {
    this.trails.clear()
    this.skidInfo.array.fill(0)
    this.skidInfo.needsUpdate = true
    for (const puff of this.puffs) puff.age = puff.life
    this.lineLevel = 0
  }

  /** `focus`는 속도선을 보여 줄 내 차. 움직임 줄이기 설정이면 null로 넘긴다. */
  update(seconds: number, cars: readonly EffectCar[], focus: { vx: number; vz: number; level: number } | null, camera: THREE.Camera): void {
    const dt = Math.min(Math.max(Number.isFinite(seconds) ? seconds : 0, 0), 0.05)
    this.time += dt
    this.skidMaterial.uniforms.uTime.value = this.time
    if (dt > 0 && this.track) for (const car of cars) this.trackWheels(car, dt)
    for (const [key, wheels] of this.trails) if (!cars.some(car => car.key === key)) for (const wheel of wheels) wheel.ready = wheel.marking = false
    this.advancePuffs(dt)
    this.advanceLines(dt, focus, camera)
  }

  private trackWheels(car: EffectCar, dt: number): void {
    const { spec, surface } = car
    const sin = Math.sin(car.yaw)
    const cos = Math.cos(car.yaw)
    const forward = car.vx * sin + car.vz * cos
    const lateral = car.vx * cos - car.vz * sin
    const speed = Math.hypot(car.vx, car.vz)
    const strength = skidStrength(lateral, forward, car.drift, car.brake)
    // 출발할 때 헛도는 뒷바퀴.
    const launch = car.throttle > 0.5 && forward > 0.5 && forward < 9 ? 0.7 * (1 - forward / 9) + 0.2 : 0
    const sides = spec.rear.track > 0 ? [1, -1] : [0]
    let wheels = this.trails.get(car.key)
    if (!wheels || wheels.length !== sides.length) {
      wheels = sides.map(() => ({ x: 0, y: 0, z: 0, ready: false, marking: false, left: new THREE.Vector3(), right: new THREE.Vector3(), strength: 0, smoke: 0, dust: 0 }))
      this.trails.set(car.key, wheels)
    }
    // 차의 +X가 트랙의 오른쪽 축과 이루는 관계로 바퀴의 좌우 위치를 구한다.
    const rx = surface.tz
    const rz = -surface.tx
    sides.forEach((side, i) => {
      const wheel = wheels[i]
      const ox = (cos * spec.rear.track * side + sin * spec.rear.z) * CAR_SCALE
      const oz = (-sin * spec.rear.track * side + cos * spec.rear.z) * CAR_SCALE
      const x = car.x + ox
      const z = car.z + oz
      const y = car.y + (ox * surface.tx + oz * surface.tz) * surface.grade
      const outside = offRoad(surface, ox * rx + oz * rz)
      const moved = wheel.ready ? Math.hypot(x - wheel.x, z - wheel.z) : 0
      if (!wheel.ready || moved > 6) {
        Object.assign(wheel, { x, y, z, ready: true, marking: false })
        return
      }
      const mark = outside < -0.1 ? Math.max(strength, launch) : 0
      if (mark > 0.06) {
        if (moved >= STEP_LENGTH || !wheel.marking) this.mark(wheel, x, y, z, car, spec.rear.tyre * CAR_SCALE, mark, moved)
      } else wheel.marking = false

      const smoking = outside < 0 ? Math.max(0, strength - 0.25) / 0.75 + launch * 0.8 : 0
      wheel.smoke += dt * smoking * (sides.length === 1 ? 46 : 30)
      while (wheel.smoke >= 1) {
        wheel.smoke -= 1
        this.puff(wheel, x, y, z, car, 0.94, 0.94, 0.96, 0.2 + smoking * 0.2, 0.5, 2.5, 0.7 + Math.random() * 0.6)
      }
      const loose = outside > -0.15 ? Math.min(1, 0.4 + strength) * this.dustLook.amount : this.dustLook.spray * (0.35 + strength)
      wheel.dust += dt * loose * Math.min(1, speed / 26) * (sides.length === 1 ? 50 : 40)
      while (wheel.dust >= 1) {
        wheel.dust -= 1
        this.puff(wheel, x, y, z, car, this.dust.r, this.dust.g, this.dust.b, outside > -0.15 ? 0.5 : 0.22, 0.42, 2.9, 0.65 + Math.random() * 0.7)
      }
      if (moved >= STEP_LENGTH || mark <= 0.06) Object.assign(wheel, { x, y, z })
    })
  }

  private mark(wheel: WheelTrail, x: number, y: number, z: number, car: EffectCar, tyre: number, strength: number, moved: number): void {
    // 옆으로 미끄러질수록 접지면이 비스듬히 끌려 자국이 넓어진다.
    const travel = moved > 0.02 ? this.side.set((z - wheel.z) / moved, 0, -(x - wheel.x) / moved) : this.side.set(Math.cos(car.yaw), 0, -Math.sin(car.yaw))
    const slip = Math.abs(travel.x * Math.sin(car.yaw) + travel.z * Math.cos(car.yaw))
    const half = tyre * (0.42 + slip * 0.35)
    const height = y + 0.045
    const leftX = x - travel.x * half
    const leftZ = z - travel.z * half
    const rightX = x + travel.x * half
    const rightZ = z + travel.z * half
    if (wheel.marking) {
      const at = this.skidNext
      this.skidNext = (at + 1) % this.skidCount
      const position = this.skidPosition.array
      const info = this.skidInfo.array
      position.set([wheel.left.x, wheel.left.y, wheel.left.z, wheel.right.x, wheel.right.y, wheel.right.z, leftX, height, leftZ, rightX, height, rightZ], at * 12)
      info.set([wheel.strength, this.time, -1, wheel.strength, this.time, 1, strength, this.time, -1, strength, this.time, 1], at * 12)
      for (const attribute of [this.skidPosition, this.skidInfo]) {
        attribute.addUpdateRange(at * 12, 12)
        attribute.needsUpdate = true
      }
    }
    wheel.left.set(leftX, height, leftZ)
    wheel.right.set(rightX, height, rightZ)
    // 첫 칸은 옅게 시작해 자국이 뚝 끊겨 보이지 않는다.
    wheel.strength = wheel.marking ? strength : 0
    wheel.marking = true
    Object.assign(wheel, { x, y, z })
  }

  private puff(wheel: WheelTrail, x: number, y: number, z: number, car: EffectCar, r: number, g: number, b: number, alpha: number, size: number, grow: number, life: number): void {
    const puff = this.puffs[this.puffNext]
    this.puffNext = (this.puffNext + 1) % this.puffs.length
    // 한 프레임에 여러 개가 나와도 지나온 길을 따라 고르게 흩어진다.
    const t = Math.random()
    puff.x = wheel.x + (x - wheel.x) * t + (Math.random() - 0.5) * 0.25
    puff.y = wheel.y + (y - wheel.y) * t + 0.16
    puff.z = wheel.z + (z - wheel.z) * t + (Math.random() - 0.5) * 0.25
    puff.vx = car.vx * 0.14 + (Math.random() - 0.5) * 1.6
    puff.vz = car.vz * 0.14 + (Math.random() - 0.5) * 1.6
    puff.vy = 0.5 + Math.random() * 0.9
    puff.age = 0
    puff.life = life
    puff.size = size * CAR_SCALE * (0.8 + Math.random() * 0.4)
    puff.grow = grow * CAR_SCALE * (0.75 + Math.random() * 0.5)
    puff.angle = Math.random() * Math.PI * 2
    puff.spin = (Math.random() - 0.5) * 1.6
    puff.alpha = alpha
    puff.r = r * this.light.r
    puff.g = g * this.light.g
    puff.b = b * this.light.b
  }

  private advancePuffs(dt: number): void {
    const place = this.puffPlace.array
    const tone = this.puffColor.array
    let alive = 0
    for (const puff of this.puffs) {
      if (puff.age >= puff.life) continue
      puff.age += dt
      const life = puff.age / puff.life
      if (life >= 1) continue
      const drag = Math.exp(-dt * 1.7)
      puff.vx *= drag
      puff.vz *= drag
      puff.x += puff.vx * dt
      puff.y += puff.vy * dt
      puff.z += puff.vz * dt
      puff.angle += puff.spin * dt
      const size = puff.size + puff.grow * Math.sqrt(life)
      place.set([puff.x, puff.y + size * 0.22, puff.z, size], alive * 4)
      tone.set([puff.r, puff.g, puff.b, puff.alpha * Math.min(1, life * 9) * (1 - life) ** 1.4], alive * 4)
      this.puffAngle.array[alive] = puff.angle
      alive += 1
    }
    this.smoke.count = alive
    this.smoke.visible = alive > 0
    if (!alive) return
    for (const attribute of [this.puffPlace, this.puffColor, this.puffAngle]) attribute.needsUpdate = true
  }

  /** 카메라 둘레를 스쳐 지나가는 가는 빛줄기. 부스터나 최고 속도에서만 보인다. */
  private advanceLines(dt: number, focus: { vx: number; vz: number; level: number } | null, camera: THREE.Camera): void {
    this.lineLevel += ((focus?.level ?? 0) - this.lineLevel) * (1 - Math.exp(-dt * 6))
    this.lines.visible = this.lineLevel > 0.02
    if (!this.lines.visible || !focus) return
    const speed = Math.hypot(focus.vx, focus.vz)
    if (speed < 1) return
    const along = this.lineMaterial.uniforms.uAlong.value as THREE.Vector3
    along.set(focus.vx / speed, 0, focus.vz / speed)
    this.lineMaterial.uniforms.uLevel.value = this.lineLevel
    this.lineMaterial.uniforms.uLength.value = 1.4 + speed * 0.05
    const place = this.linePlace.array
    const eye = camera.position
    for (let i = 0; i < this.lines.count; i += 1) {
      const at = i * 4
      const ahead = (place[at] - eye.x) * along.x + (place[at + 2] - eye.z) * along.z
      if (place[at + 3] > 0 && ahead > 0 && ahead < 62) continue
      const angle = Math.random() * Math.PI
      const radius = 5.5 + Math.random() * 6
      const depth = place[at + 3] > 0 ? 34 + Math.random() * 26 : 4 + Math.random() * 56
      const across = Math.cos(angle) * radius
      place[at] = eye.x + along.x * depth + along.z * across
      // 차와 도로를 가리지 않게 위쪽 반원에 둔다.
      place[at + 1] = eye.y - 0.6 + Math.abs(Math.sin(angle)) * radius
      place[at + 2] = eye.z + along.z * depth - along.x * across
      place[at + 3] = 0.35 + Math.random() * 0.65
    }
    this.linePlace.needsUpdate = true
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const mesh of [this.skid, this.smoke, this.lines]) mesh.geometry.dispose()
    ;((this.smoke.material as THREE.ShaderMaterial).uniforms.tPuff.value as THREE.Texture).dispose()
    this.skidMaterial.dispose()
    ;(this.smoke.material as THREE.ShaderMaterial).dispose()
    this.lineMaterial.dispose()
    this.smoke.dispose()
    this.lines.dispose()
  }
}
