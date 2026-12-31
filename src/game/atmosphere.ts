import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

/** 코스별 하늘 설정. 거리 단위는 km다. */
export type SkyLook = {
  /** 해(밤에는 달)의 높이, 도. */
  elevation: number
  /** 에어로졸 농도. 클수록 해 주변이 뿌옇고 노을이 짙다. */
  haze: number
  gain: number
  tint: string
  /** 하늘을 덮는 구름의 비율과 진하기. */
  cover: number; density: number
  /** 구름 바닥 높이와 두께. */
  cloudBase: number; cloudDepth: number
  night?: boolean
}

const PLANET = 6360
const ATMOSPHERE = 6440
const RAYLEIGH = [0.0058, 0.0135, 0.0331]
const OZONE = [0.00065, 0.00188, 0.00009]
const LUT_SIZE = 64

/** `height`에서 `sine` 방향으로 대기를 빠져나가는 동안의 광학 깊이 [레일리, 미, 오존]. */
function opticalDepth(height: number, sine: number, steps = 8): [number, number, number] {
  const r = PLANET + height
  const root = r * r * (sine * sine - 1) + ATMOSPHERE * ATMOSPHERE
  const length = -r * sine + Math.sqrt(Math.max(0, root))
  const step = length / steps
  let rayleigh = 0
  let mie = 0
  let ozone = 0
  for (let i = 0; i < steps; i += 1) {
    const t = (i + 0.5) * step
    const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * t * sine) - PLANET)
    rayleigh += Math.exp(-h / 8) * step
    mie += Math.exp(-h / 1.2) * step
    ozone += Math.max(0, 1 - Math.abs(h - 25) / 15) * step
  }
  return [rayleigh, mie, ozone]
}

function transmittance(depth: readonly number[], haze: number): [number, number, number] {
  return [0, 1, 2].map(c => Math.exp(-(RAYLEIGH[c] * depth[0] + haze * 1.1 * depth[1] + OZONE[c] * depth[2]))) as [number, number, number]
}

/** 지표에서 본 해의 색. 가장 밝은 채널을 1로 맞춘다. */
export function sunlightColor(elevation: number, haze: number): [number, number, number] {
  const color = transmittance(opticalDepth(0.05, Math.sin((elevation * Math.PI) / 180), 24), haze)
  const peak = Math.max(...color)
  return color.map(value => value / peak) as [number, number, number]
}

/**
 * 지표에서 본 하늘의 단일 산란 적분. `azimuth`는 해와의 방위각 차이(라디안)다.
 * 위상 함수를 곱하기 전의 레일리와 미 산란을 따로 돌려준다.
 */
export function scatter(elevation: number, azimuth: number, sunElevation: number, haze: number): { rayleigh: number[]; mie: number[] } {
  const sine = Math.sin(elevation)
  const cosine = Math.cos(elevation)
  const sunSine = Math.sin(sunElevation)
  const sunCosine = Math.cos(sunElevation)
  const origin = PLANET + 0.05
  const length = -origin * sine + Math.sqrt(origin * origin * (sine * sine - 1) + ATMOSPHERE * ATMOSPHERE)
  const rayleigh = [0, 0, 0]
  const mie = [0, 0, 0]
  const depth = [0, 0, 0]
  const steps = 20
  let previous = 0
  for (let i = 0; i < steps; i += 1) {
    // 공기가 짙은 가까운 쪽을 촘촘히 적분한다.
    const next = length * ((i + 1) / steps) ** 2.2
    const step = next - previous
    const t = previous + step * 0.5
    previous = next
    const x = t * cosine * Math.cos(azimuth)
    const y = origin + t * sine
    const z = t * cosine * Math.sin(azimuth)
    const radius = Math.sqrt(x * x + y * y + z * z)
    const height = Math.max(0, radius - PLANET)
    const densityR = Math.exp(-height / 8)
    const densityM = Math.exp(-height / 1.2)
    depth[0] += densityR * step
    depth[1] += densityM * step
    depth[2] += Math.max(0, 1 - Math.abs(height - 25) / 15) * step
    const toSun = (x * sunCosine + y * sunSine) / radius
    const sun = opticalDepth(height, Math.max(-0.05, toSun))
    const light = transmittance([depth[0] + sun[0], depth[1] + sun[1], depth[2] + sun[2]], haze)
    for (let c = 0; c < 3; c += 1) {
      rayleigh[c] += light[c] * densityR * RAYLEIGH[c] * step
      mie[c] += light[c] * densityM * haze * step
    }
  }
  return { rayleigh, mie }
}

function tables(look: SkyLook): { rayleigh: THREE.DataTexture; mie: THREE.DataTexture; horizon: THREE.Color } {
  const sun = THREE.MathUtils.degToRad(look.elevation)
  const make = (fill: (offset: number, u: number, v: number, data: Uint16Array) => void) => {
    const data = new Uint16Array(LUT_SIZE * LUT_SIZE * 4)
    for (let y = 0; y < LUT_SIZE; y += 1) for (let x = 0; x < LUT_SIZE; x += 1) fill((y * LUT_SIZE + x) * 4, x / (LUT_SIZE - 1), y / (LUT_SIZE - 1), data)
    const texture = new THREE.DataTexture(data, LUT_SIZE, LUT_SIZE, THREE.RGBAFormat, THREE.HalfFloatType)
    texture.magFilter = texture.minFilter = THREE.LinearFilter
    texture.needsUpdate = true
    return texture
  }
  const mieData: number[][] = []
  const rayleigh = make((offset, u, v, data) => {
    const result = scatter(v * v * Math.PI * 0.5, u * Math.PI, sun, look.haze)
    mieData.push(result.mie)
    for (let c = 0; c < 3; c += 1) data[offset + c] = THREE.DataUtils.toHalfFloat(result.rayleigh[c])
    data[offset + 3] = THREE.DataUtils.toHalfFloat(1)
  })
  const mie = make((offset, _u, _v, data) => {
    const value = mieData[offset / 4]
    for (let c = 0; c < 3; c += 1) data[offset + c] = THREE.DataUtils.toHalfFloat(value[c])
    data[offset + 3] = THREE.DataUtils.toHalfFloat(1)
  })
  // 안개는 해를 옆에서 볼 때의 지평선 색을 쓴다. 해 쪽의 밝아짐은 안개 셰이더가 더한다.
  const side = scatter(0.03, Math.PI * 0.5, sun, look.haze)
  const tint = new THREE.Color(look.tint)
  const horizon = side.rayleigh.map((value, c) => (value * (0.0597 + 0.05) + side.mie[c] * (0.028 + 0.02)) * SUN_POWER * look.gain * [tint.r, tint.g, tint.b][c])
  return { rayleigh, mie, horizon: new THREE.Color().setRGB(horizon[0], horizon[1], horizon[2], THREE.LinearSRGBColorSpace) }
}

const SUN_POWER = 22

/** 사방으로 이어지는 3D 노이즈. R은 뭉게구름 모양, G는 가장자리를 깎는 잔무늬. */
function buildCloudNoise(): THREE.Data3DTexture {
  const size = 48
  const data = new Uint8Array(size * size * size * 2)
  const wrap = (value: number, period: number) => ((value % period) + period) % period
  const random = (x: number, y: number, z: number, salt: number) => {
    let h = Math.imul(x + 11, 374761393) ^ Math.imul(y + 23, 668265263) ^ Math.imul(z + 37, 2147483647) ^ Math.imul(salt + 5, 1274126177)
    h = Math.imul(h ^ (h >>> 13), 1103515245)
    h ^= h >>> 16
    return (h >>> 0) / 4294967295
  }
  const value = (x: number, y: number, z: number, period: number) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const iz = Math.floor(z)
    const s = (t: number) => t * t * (3 - 2 * t)
    const fx = s(x - ix)
    const fy = s(y - iy)
    const fz = s(z - iz)
    const at = (dx: number, dy: number, dz: number) => random(wrap(ix + dx, period), wrap(iy + dy, period), wrap(iz + dz, period), 1)
    const mix = (a: number, b: number, t: number) => a + (b - a) * t
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), fx), mix(at(0, 1, 0), at(1, 1, 0), fx), fy), mix(mix(at(0, 0, 1), at(1, 0, 1), fx), mix(at(0, 1, 1), at(1, 1, 1), fx), fy), fz)
  }
  // 칸마다 점 하나를 미리 뽑아 두면 27칸 비교가 배열 읽기로 끝난다.
  const cellular = (period: number) => {
    const points = new Float32Array(period ** 3 * 3)
    for (let i = 0; i < period ** 3; i += 1) for (let c = 0; c < 3; c += 1) points[i * 3 + c] = random(i, c, period, 2)
    return (x: number, y: number, z: number) => {
      const ix = Math.floor(x)
      const iy = Math.floor(y)
      const iz = Math.floor(z)
      let best = 9
      for (let dz = -1; dz <= 1; dz += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const index = ((wrap(iz + dz, period) * period + wrap(iy + dy, period)) * period + wrap(ix + dx, period)) * 3
        const ox = ix + dx + points[index] - x
        const oy = iy + dy + points[index + 1] - y
        const oz = iz + dz + points[index + 2] - z
        best = Math.min(best, ox * ox + oy * oy + oz * oz)
      }
      return 1 - Math.min(1, Math.sqrt(best))
    }
  }
  const worley = [cellular(4), cellular(8), cellular(14)]
  let offset = 0
  for (let z = 0; z < size; z += 1) for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const u = x / size
    const v = y / size
    const w = z / size
    const smooth = value(u * 4, v * 4, w * 4, 4) * 0.55 + value(u * 8, v * 8, w * 8, 8) * 0.3 + value(u * 16, v * 16, w * 16, 16) * 0.15
    const a = worley[0](u * 4, v * 4, w * 4)
    const b = worley[1](u * 8, v * 8, w * 8)
    const c = worley[2](u * 14, v * 14, w * 14)
    const billow = a * 0.6 + b * 0.27 + c * 0.13
    data[offset] = Math.round(Math.max(0, Math.min(1, smooth * 0.45 + billow * 0.75 - 0.1)) * 255)
    data[offset + 1] = Math.round((b * 0.6 + c * 0.4) * 255)
    offset += 2
  }
  const texture = new THREE.Data3DTexture(data, size, size, size)
  texture.format = THREE.RGFormat
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

let cloudNoise: THREE.Data3DTexture | undefined

const SKY_GLSL = /* glsl */`
uniform sampler2D uRayleigh; uniform sampler2D uMie; uniform vec3 uSun; uniform vec3 uSkyTint; uniform float uNight;
float skyHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float mieLobe(float c, float g) { float g2 = g * g; return 0.0796 * (1.0 - g2) / pow(max(1e-3, 1.0 + g2 - 2.0 * g * c), 1.5); }
/** 레일리와 미 산란에 위상 함수를 곱한 하늘색. */
vec3 skyRadiance(vec3 d) {
  float up = max(d.y, 0.0);
  vec2 flat2 = normalize(d.xz + vec2(1e-5));
  float u = acos(clamp(dot(flat2, normalize(uSun.xz)), -1.0, 1.0)) / 3.14159265;
  float v = sqrt(asin(min(up, 1.0)) / 1.5707963);
  vec2 at = (vec2(u, v) * 63.0 + 0.5) / 64.0;
  float c = dot(d, uSun);
  vec3 rayleigh = texture2D(uRayleigh, at).rgb * (0.0597 * (1.0 + c * c) + 0.05);
  vec3 mie = texture2D(uMie, at).rgb * (mieLobe(c, 0.76) * 0.85 + 0.02);
  return (rayleigh + mie) * ${SUN_POWER.toFixed(1)} * uSkyTint;
}
vec3 starlight(vec3 d) {
  vec3 p = d * 190.0; vec3 cell = floor(p);
  float pick = skyHash(cell);
  if (pick < 0.985) return vec3(0.0);
  vec3 centre = cell + 0.5 + (vec3(skyHash(cell + 3.1), skyHash(cell + 7.7), skyHash(cell + 11.3)) - 0.5) * 0.6;
  float spark = smoothstep(0.32, 0.02, length(p - centre)) * (pick - 0.985) * 66.0;
  return mix(vec3(1.0, 0.82, 0.66), vec3(0.7, 0.84, 1.0), skyHash(cell + 1.7)) * spark * spark * 0.9 * smoothstep(0.02, 0.3, d.y);
}
`

const CLOUD_FRAGMENT = /* glsl */`
precision highp sampler3D;
varying vec2 vUv;
uniform sampler3D uNoise3; uniform vec4 uCloud; uniform vec2 uLayer; uniform vec3 uSunlight; uniform vec2 uWind;
${SKY_GLSL}
const float R = ${PLANET.toFixed(1)};
/** 지표에서 높이 h 껍질까지의 거리. 뺄셈 오차가 커지지 않는 형태로 푼다. */
float shell(float s, float h) { float k = 2.0 * R * h + h * h; return k / (R * s + sqrt(R * R * s * s + k)); }
float densityAt(vec3 p, float h, bool fine) {
  float weather = textureLod(uNoise3, vec3(p.x * 0.031 + uWind.x * 0.2, 0.37, p.z * 0.031 + uWind.y * 0.2), 0.0).r;
  float cover = clamp(uCloud.x + (weather - 0.48) * 1.9, 0.02, 0.95);
  float shape = textureLod(uNoise3, vec3(p.x * 0.17 + uWind.x, h * uLayer.y * 0.2, p.z * 0.17 + uWind.y), 0.0).r;
  shape = clamp((shape - 0.32) * 2.8, 0.0, 1.0);
  float profile = smoothstep(0.0, 0.1, h) * smoothstep(1.0, 0.3 + cover * 0.4, h);
  float d = clamp((shape - (1.0 - cover) - (1.0 - profile) * 0.7) / 0.26 + 0.12, 0.0, 1.0);
  if (fine && d > 0.0) {
    float detail = textureLod(uNoise3, vec3(p.x * 0.93, h * uLayer.y * 0.9, p.z * 0.93) + uWind.xyx * 1.6, 0.0).g;
    d = clamp(d - (1.0 - detail) * 0.85 * (1.0 - d * 0.8), 0.0, 1.0);
  }
  return d;
}
void main() {
  float azimuth = (vUv.x - 0.5) * 6.2831853;
  float elevation = vUv.y * vUv.y * 1.5707963;
  vec3 dir = vec3(cos(azimuth) * cos(elevation), sin(elevation), sin(azimuth) * cos(elevation));
  float s = max(dir.y, 0.004);
  float from = shell(s, uLayer.x);
  float to = min(shell(s, uLayer.x + uLayer.y), from + 22.0);
  float stride = (to - from) / float(STEPS);
  float jitter = skyHash(vec3(gl_FragCoord.xy, 1.0));
  float c = dot(dir, uSun);
  float phase = mix(mieLobe(c, 0.72), mieLobe(c, -0.18), 0.45) + 0.03;
  phase = phase / (1.0 + phase * 1.6);
  vec3 above = skyRadiance(vec3(0.0, 1.0, 0.0)); vec3 around = skyRadiance(normalize(vec3(-uSun.x, 0.12, -uSun.z)));
  // 구름 안에서는 하늘빛이 여러 번 섞여 푸른 기가 옅어진다.
  above = mix(vec3(dot(above, vec3(0.33))), above, 0.55); around = mix(vec3(dot(around, vec3(0.33))), around, 0.7);
  vec3 light = vec3(0.0); float through = 1.0;
  for (int i = 0; i < STEPS; i++) {
    float t = from + (float(i) + jitter) * stride;
    vec3 p = dir * t;
    float h = (t * s + t * t * (1.0 - s * s) / (2.0 * R) - uLayer.x) / uLayer.y;
    float d = densityAt(p, h, true);
    if (d <= 0.002) continue;
    float shade = 0.0;
    for (int k = 0; k < 5; k++) {
      float reach = 0.08 + float(k * k) * 0.075;
      vec3 q = p + uSun * reach;
      shade += densityAt(q, h + uSun.y * reach / uLayer.y, k < 2) * (0.08 + float(k) * 0.12);
    }
    float sigma = d * uCloud.y;
    // 여러 번 산란한 빛을 흉내 내 두꺼운 구름 속도 완전히 검어지지 않게 한다.
    float od = shade * uCloud.y * 0.7;
    float beer = exp(-od) + 0.5 * exp(-od * 0.2) + 0.28 * exp(-od * 0.05);
    float powder = 1.0 - 0.6 * exp(-sigma * 1.4);
    vec3 source = uSunlight * beer * powder * phase * uCloud.w + mix(around, above, clamp(h, 0.0, 1.0)) * (0.7 + 0.6 * h);
    float absorbed = exp(-sigma * stride);
    light += through * source * (1.0 - absorbed);
    through *= absorbed;
    if (through < 0.015) break;
  }
  // 먼 구름은 대기에 묻힌다.
  float haze = exp(-from / uCloud.z);
  gl_FragColor = vec4(light * haze, 1.0 - (1.0 - through) * haze);
}`

const DOME_FUNCTIONS = /* glsl */`
uniform sampler2D uCloudsA; uniform sampler2D uCloudsB; uniform float uBlend; uniform vec3 uSunlight;
vec3 fullSky(vec3 d, float disc) {
  vec3 color = skyRadiance(d);
  if (uNight > 0.5) color += starlight(d);
  float c = dot(d, uSun);
  float size = mix(0.99993, 0.99982, uNight);
  color += uSunlight * disc * (smoothstep(size - 0.00006, size, c) + 0.02 * smoothstep(0.996, 1.0, c));
  float azimuth = atan(d.z, d.x) / 6.2831853 + 0.5;
  vec2 at = vec2(azimuth, sqrt(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963));
  vec4 cloud = mix(textureLod(uCloudsA, at, 0.0), textureLod(uCloudsB, at, 0.0), uBlend);
  float visible = smoothstep(0.0, 0.035, d.y);
  return color * mix(1.0, cloud.a, visible) + cloud.rgb * visible;
}
`

/**
 * 대기 산란으로 계산한 하늘과 레이마칭 구름.
 * 산란은 해가 고정이라 한 번만 표로 만들고, 구름은 파노라마 한 장을 여러 프레임에 나눠 그려 프레임당 비용을 일정하게 둔다.
 */
export class Atmosphere {
  readonly dome: THREE.Mesh
  /** 지평선 색. 안개 색으로 쓴다. */
  readonly horizon: THREE.Color
  /** 구름까지 반영한 반사 환경맵이 준비되면 한 번 호출된다. */
  onEnvironment?: (texture: THREE.Texture) => void
  private readonly uniforms: Record<string, THREE.IUniform>
  private readonly lookups: THREE.Texture[]
  private readonly quad = new FullScreenQuad()
  private cloudMaterial?: THREE.ShaderMaterial
  private targets: THREE.WebGLRenderTarget[] = []
  private environment?: THREE.WebGLRenderTarget
  private slice = 0
  private cycles = 0
  private slices = 48
  private animated = true

  constructor(private readonly look: SkyLook, sunDirection: THREE.Vector3, private readonly renderer: THREE.WebGLRenderer | undefined, ground: THREE.Color) {
    const { rayleigh, mie, horizon } = tables(look)
    this.horizon = horizon
    this.lookups = [rayleigh, mie]
    const tint = new THREE.Color(look.tint).multiplyScalar(look.gain)
    const sunlight = new THREE.Color().setRGB(...sunlightColor(look.elevation, look.haze), THREE.LinearSRGBColorSpace)
    if (look.night) sunlight.multiply(new THREE.Color('#b9ccff')).multiplyScalar(look.gain * 1.1)
    const clear = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
    clear.needsUpdate = true
    this.lookups.push(clear)
    this.uniforms = {
      uRayleigh: { value: rayleigh }, uMie: { value: mie }, uSun: { value: sunDirection.clone().normalize() }, uSkyTint: { value: tint }, uNight: { value: look.night ? 1 : 0 },
      uCloudsA: { value: clear }, uCloudsB: { value: clear }, uBlend: { value: 0 }, uSunlight: { value: sunlight }, uDisc: { value: look.night ? 14 : 16 },
      uGround: { value: ground },
    }
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        varying vec3 vDirection;
        void main() {
          vDirection = position;
          vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position = clip.xyww;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vDirection; uniform float uDisc;
        ${SKY_GLSL}
        ${DOME_FUNCTIONS}
        void main() {
          gl_FragColor = vec4(fullSky(normalize(vDirection), uDisc), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }))
    this.dome.frustumCulled = false
    // 불투명 물체 뒤에 그려 가려진 하늘 픽셀을 계산하지 않는다.
    this.dome.renderOrder = 3
  }

  /** `detail` 0~2. 낮으면 구름을 한 번만 그리고 움직이지 않는다. */
  setDetail(detail: 0 | 1 | 2): void {
    if (!this.renderer) return
    this.disposeClouds()
    const [width, height, steps] = ([[768, 224, 26], [1280, 352, 34], [2048, 576, 48]] as const)[detail]
    this.animated = detail > 0
    this.slice = 0
    this.cycles = 0
    this.slices = detail === 2 ? 48 : 64
    cloudNoise ??= buildCloudNoise()
    this.targets = [0, 1, 2].map(() => {
      const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false })
      target.texture.wrapS = THREE.RepeatWrapping
      target.scissorTest = true
      return target
    })
    this.cloudMaterial = new THREE.ShaderMaterial({
      defines: { STEPS: steps },
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...this.uniforms,
        uNoise3: { value: cloudNoise },
        uCloud: { value: new THREE.Vector4(this.look.cover, this.look.density, 60, this.look.night ? 150 : 17) },
        uLayer: { value: new THREE.Vector2(this.look.cloudBase, this.look.cloudDepth) },
        uWind: { value: new THREE.Vector2() },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: CLOUD_FRAGMENT,
    })
  }

  /** 프레임마다 구름 파노라마를 한 조각씩 그린다. 한 바퀴가 끝나면 이전 장면에서 새 장면으로 서서히 바꾼다. */
  update(): void {
    const { renderer, cloudMaterial } = this
    if (!renderer || !cloudMaterial || (!this.animated && this.cycles > 1)) return
    const target = this.targets[this.cycles % 3]
    if (this.slice === 0) {
      const seconds = performance.now() / 1000
      cloudMaterial.uniforms.uWind.value.set(seconds * 0.0011, seconds * 0.0005)
    }
    if (this.cycles < 2 || this.animated) {
      const x0 = Math.floor((target.width * this.slice) / this.slices)
      const x1 = Math.floor((target.width * (this.slice + 1)) / this.slices)
      target.scissor.set(x0, 0, x1 - x0, target.height)
      this.draw(cloudMaterial, target)
    }
    this.slice += 1
    this.uniforms.uBlend.value = this.cycles > 0 ? this.slice / this.slices : 0
    if (this.slice < this.slices) return
    this.uniforms.uCloudsA.value = this.uniforms.uCloudsB.value
    this.uniforms.uCloudsB.value = target.texture
    this.uniforms.uBlend.value = 0
    this.slice = 0
    this.cycles += 1
    if (this.cycles === 1) {
      this.buildEnvironment(renderer)
      if (this.animated) this.slices *= 4
    }
  }

  private draw(material: THREE.Material, target: THREE.WebGLRenderTarget): void {
    const renderer = this.renderer!
    const previous = renderer.getRenderTarget()
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    renderer.setRenderTarget(target)
    this.quad.material = material
    this.quad.render(renderer)
    renderer.setRenderTarget(previous)
    renderer.autoClear = autoClear
  }

  private buildEnvironment(renderer: THREE.WebGLRenderer): void {
    const source = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, depthBuffer: false })
    source.texture.mapping = THREE.EquirectangularReflectionMapping
    const material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { ...this.uniforms, uBlend: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform vec3 uGround;
        ${SKY_GLSL}
        ${DOME_FUNCTIONS}
        void main() {
          float azimuth = (vUv.x - 0.5) * 6.2831853; float elevation = (vUv.y - 0.5) * 3.14159265;
          vec3 d = vec3(cos(azimuth) * cos(elevation), sin(elevation), sin(azimuth) * cos(elevation));
          vec3 sky = fullSky(normalize(vec3(d.x, max(d.y, 0.0), d.z)), 0.0);
          vec3 bounce = uGround * (skyRadiance(vec3(0.0, 1.0, 0.0)) + uSunlight * uSun.y * 0.5);
          gl_FragColor = vec4(min(mix(bounce, sky, smoothstep(-0.03, 0.02, d.y)), vec3(12.0)), 1.0);
        }`,
    })
    this.draw(material, source)
    const generator = new THREE.PMREMGenerator(renderer)
    const next = generator.fromEquirectangular(source.texture)
    generator.dispose()
    source.dispose()
    material.dispose()
    this.environment?.dispose()
    this.environment = next
    this.onEnvironment?.(next.texture)
  }

  private disposeClouds(): void {
    const clear = this.lookups[2]
    this.uniforms.uCloudsA.value = this.uniforms.uCloudsB.value = clear
    this.uniforms.uBlend.value = 0
    for (const target of this.targets) target.dispose()
    this.targets = []
    this.cloudMaterial?.dispose()
    this.cloudMaterial = undefined
  }

  dispose(): void {
    this.disposeClouds()
    for (const texture of this.lookups) texture.dispose()
    this.environment?.dispose()
    this.quad.dispose()
  }
}

/** 하늘 이미지의 해 방위. 안개 셰이더는 유니폼을 더 받을 수 없어 방위를 상수로 쓴다. */
export const SUN_AZIMUTH = 0.5718

/**
 * three의 기본 안개를 대기 원근으로 바꾼다. 파란빛이 먼저 섞이고, 해 쪽은 밝고 따뜻하며, 높은 곳일수록 옅다.
 * 모든 재질이 공유하는 셰이더 조각이라 첫 재질을 컴파일하기 전에 한 번만 바꾸면 된다.
 */
THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n  varying vec3 vFogView;\n#endif'
THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n  vFogView = mvPosition.xyz;\n#endif'
THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n  uniform vec3 fogColor;\n  varying vec3 vFogView;\n  uniform float fogNear;\n  uniform float fogFar;\n  uniform float fogDensity;\n#endif'
THREE.ShaderChunk.fog_fragment = /* glsl */`#ifdef USE_FOG
  float fogReach = length(vFogView);
  vec3 fogWay = (vec4(vFogView / max(fogReach, 1e-3), 0.0) * viewMatrix).xyz;
  float fogHeight = max(0.0, cameraPosition.y + fogWay.y * fogReach * 0.5);
  float fogOptical = fogDensity * fogReach * exp(-fogHeight * 0.0045);
  vec3 fogAmount = 1.0 - exp(-fogOptical * fogOptical * vec3(0.82, 1.0, 1.28));
  float fogSun = max(0.0, dot(fogWay, normalize(vec3(${Math.cos(SUN_AZIMUTH).toFixed(4)}, 0.22, ${Math.sin(SUN_AZIMUTH).toFixed(4)}))));
  vec3 fogLight = fogColor * (1.0 + vec3(0.75, 0.5, 0.25) * pow(fogSun, 7.0));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogLight, fogAmount);
#endif`
