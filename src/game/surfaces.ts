import * as THREE from 'three'
import { assetUrl } from '../engine/assets'

/** public/textures 의 표면 이미지와 그 평균색(sRGB). 평균으로 나눠 쓰면 코스 색을 그대로 유지할 수 있다. */
const SURFACES = {
  asphalt: '#454646', sand: '#82725b', rock: '#836950', redground: '#654a34', cliff: '#7c5331', snow: '#c9c9cb',
  concrete: '#5a5a53', grass: '#4f3d15', drygrass: '#ac9379',
} as const
export type SurfaceName = keyof typeof SURFACES

/** 이미지를 받는 동안 쓰는 1픽셀 텍스처. 받지 못해도 평균색으로 계속 그린다. */
function placeholder(color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const g = canvas.getContext('2d')!
  g.fillStyle = color
  g.fillRect(0, 0, 1, 1)
  return canvas
}

/** `target` 색이 되도록 표면 평균색을 상쇄하는 곱셈 색. 1을 넘을 수 있다. */
export function tintTo(target: string, surface: SurfaceName): THREE.Color {
  const color = new THREE.Color(target)
  const mean = new THREE.Color(SURFACES[surface])
  return color.setRGB(color.r / mean.r, color.g / mean.g, color.b / mean.b, THREE.LinearSRGBColorSpace)
}

/** 한 월드가 쓰는 이미지 텍스처를 모아 두고 월드와 함께 해제한다. */
export class SurfaceLibrary {
  private readonly textures = new Map<string, THREE.Texture>()
  private disposed = false

  constructor(private anisotropy: number) {}

  /** 비스듬히 보이는 노면의 선명도. 낮은 품질에서는 읽는 횟수를 줄인다. */
  setAnisotropy(value: number): void {
    if (value === this.anisotropy) return
    this.anisotropy = value
    for (const texture of this.textures.values()) {
      texture.anisotropy = value
      texture.needsUpdate = true
    }
  }

  load(file: string, color: string, srgb: boolean): THREE.Texture {
    const cached = this.textures.get(file)
    if (cached) return cached
    const texture: THREE.Texture<HTMLCanvasElement | HTMLImageElement> = new THREE.Texture(placeholder(color))
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.anisotropy = this.anisotropy
    texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    texture.needsUpdate = true
    this.textures.set(file, texture)
    const image = new Image()
    // `#` 뒤는 같은 이미지를 다른 반복 간격으로 쓸 때 붙이는 구분 이름이다.
    image.src = assetUrl(`textures/${file.split('#')[0]}.webp`)
    image.decode().then(() => {
      if (this.disposed) return
      // 1픽셀로 잡은 GPU 저장소는 크기를 바꿀 수 없어 먼저 비운다.
      texture.dispose()
      texture.image = image
      texture.needsUpdate = true
    }).catch(error => console.warn(`[World] 텍스처를 불러오지 못해 단색으로 표시합니다: ${file}`, error))
    return texture
  }

  color(name: SurfaceName): THREE.Texture {
    return this.load(`${name}-color`, SURFACES[name], true)
  }

  normal(name: SurfaceName): THREE.Texture {
    return this.load(`${name}-normal`, '#8080ff', false)
  }

  /** R 가려짐, G 거칠기, B 높이를 한 장에 담은 표면 정보. */
  surface(name: SurfaceName): THREE.Texture {
    return this.load(`${name}-surface`, '#ffe080', false)
  }

  dispose(): void {
    this.disposed = true
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
  }
}

/** 셰이더가 노이즈를 매번 계산하지 않고 한 번만 읽도록 만든 256x256 난수표. 모든 월드가 함께 쓴다. */
const NOISE_TABLE = (() => {
  const size = 256
  const values = new Uint8Array(size * size)
  let state = 1234567
  for (let i = 0; i < values.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    values[i] = state >>> 24
  }
  const texture = new THREE.DataTexture(values, size, size, THREE.RedFormat)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
})()

const NOISE_GLSL = /* glsl */`
uniform sampler2D uNoise;
float srfHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float srfNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  return textureLod(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0, 0.0).r;
}
vec3 srfTriplanar(sampler2D tex, vec3 p, vec3 n, vec3 dx, vec3 dy) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
  // 분기 안에서도 밉맵이 정확하도록 기울기를 밖에서 받고, 비중이 거의 없는 면은 읽지 않는다.
  vec3 sum = vec3(0.0);
  if (w.x > 0.04) sum += textureGrad(tex, p.zy, dx.zy, dy.zy).rgb * w.x;
  if (w.y > 0.04) sum += textureGrad(tex, p.xz, dx.xz, dy.xz).rgb * w.y;
  if (w.z > 0.04) sum += textureGrad(tex, p.xy, dx.xy, dy.xy).rgb * w.z;
  return sum;
}
`

/** 텍스처의 노멀을 월드 축에 바로 더한다. 접선 벡터 없이도 어느 방향 면에나 쓸 수 있다. */
const RELIEF_GLSL = /* glsl */`
vec3 srfWorldNormal; float srfAo; float srfRough;
vec3 srfPlanarNormal(sampler2D tex, vec2 uv, vec3 n, float strength) {
  vec2 t = (texture2D(tex, uv).xy * 2.0 - 1.0) * strength;
  return normalize(vec3(n.x + t.x, n.y, n.z + t.y));
}
vec3 srfTriplanarNormal(sampler2D tex, vec3 p, vec3 n, vec3 dx, vec3 dy, float strength) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
  vec3 sum = n;
  if (w.x > 0.04) { vec2 t = (textureGrad(tex, p.zy, dx.zy, dy.zy).xy * 2.0 - 1.0) * strength * w.x; sum += vec3(0.0, t.y, t.x); }
  if (w.y > 0.04) { vec2 t = (textureGrad(tex, p.xz, dx.xz, dy.xz).xy * 2.0 - 1.0) * strength * w.y; sum += vec3(t.x, 0.0, t.y); }
  if (w.z > 0.04) { vec2 t = (textureGrad(tex, p.xy, dx.xy, dy.xy).xy * 2.0 - 1.0) * strength * w.z; sum += vec3(t.x, t.y, 0.0); }
  return normalize(sum);
}
`
const RELIEF_PARTS = {
  normal: 'normal = normalize((viewMatrix * vec4(srfWorldNormal, 0.0)).xyz);',
  roughness: 'roughnessFactor = srfRough;',
  occlusion: 'reflectedLight.indirectDiffuse *= srfAo; reflectedLight.indirectSpecular *= srfAo; reflectedLight.directDiffuse *= mix(1.0, srfAo, 0.45);',
}

type Uniforms = Record<string, THREE.IUniform>

/** 표준 재질에 월드 좌표 varying과 색 코드를 끼워 넣는다. */
function extend(material: THREE.MeshStandardMaterial, key: string, uniforms: Uniforms, parts: { vertexHead?: string; vertex?: string; head: string; color: string; roughness?: string; emissive?: string; normal?: string; occlusion?: string }): void {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { uNoise: { value: NOISE_TABLE } })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSrfPos;\nvarying vec3 vSrfNormal;\n${parts.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        {
          mat4 srfMatrix = modelMatrix;
          #ifdef USE_INSTANCING
            srfMatrix = modelMatrix * instanceMatrix;
          #endif
          vSrfPos = (srfMatrix * vec4(position, 1.0)).xyz;
          mat3 srfBasis = mat3(srfMatrix);
          vec3 srfScale = vec3(dot(srfBasis[0], srfBasis[0]), dot(srfBasis[1], srfBasis[1]), dot(srfBasis[2], srfBasis[2]));
          vSrfNormal = normalize(srfBasis * (normal / max(srfScale, vec3(1e-6))));
          ${parts.vertex ?? ''}
        }`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSrfPos;\nvarying vec3 vSrfNormal;\n${NOISE_GLSL}\n${parts.head}`)
      .replace('#include <map_fragment>', parts.color)
    if (parts.roughness) shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${parts.roughness}`)
    if (parts.emissive) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${parts.emissive}`)
    if (parts.normal) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', parts.normal)
    if (parts.occlusion) shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', parts.occlusion)
  }
  material.customProgramCacheKey = () => key
}

export type GroundLook = {
  base: SurfaceName; baseColor: string; baseScale: number
  second: SurfaceName; secondColor: string; secondScale: number; secondAmount: number
  rock: SurfaceName; rockColor: string; rockScale: number
  /** 이 기울기(0 평지, 1 수직)부터 바위가 드러난다. */
  rockSlope: number
  strata: number
}

/** 기울기와 노이즈로 흙, 풀, 바위를 섞는 지면 재질. */
export function groundMaterial(library: SurfaceLibrary, look: GroundLook): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: library.color(look.base), roughness: 0.96, metalness: 0 })
  extend(material, 'ground', {
    uSecond: { value: library.color(look.second) }, uRock: { value: library.color(look.rock) },
    uBaseTint: { value: tintTo(look.baseColor, look.base) }, uSecondTint: { value: tintTo(look.secondColor, look.second) }, uRockTint: { value: tintTo(look.rockColor, look.rock) },
    uScales: { value: new THREE.Vector3(1 / look.baseScale, 1 / look.secondScale, 1 / look.rockScale) },
    uMix: { value: new THREE.Vector3(look.secondAmount, look.rockSlope, look.strata) },
    uBaseNormal: { value: library.normal(look.base) }, uBaseSurface: { value: library.surface(look.base) },
    uRockNormal: { value: library.normal(look.rock) }, uRockSurface: { value: library.surface(look.rock) },
    uBaseMean: { value: new THREE.Color(SURFACES[look.base]) },
  }, {
    vertexHead: 'attribute float clearance;\nvarying float vClearance;',
    vertex: 'vClearance = clearance;',
    ...RELIEF_PARTS,
    head: RELIEF_GLSL + 'uniform sampler2D uSecond; uniform sampler2D uRock; uniform sampler2D uBaseNormal; uniform sampler2D uBaseSurface; uniform sampler2D uRockNormal; uniform sampler2D uRockSurface; uniform vec3 uBaseTint; uniform vec3 uSecondTint; uniform vec3 uRockTint; uniform vec3 uScales; uniform vec3 uMix; uniform vec3 uBaseMean; varying float vClearance;',
    color: /* glsl */`
      vec2 gp = vSrfPos.xz;
      float broad = srfNoise(gp * 0.021) * 0.6 + srfNoise(gp * 0.083) * 0.4;
      vec3 near = texture2D(map, gp * uScales.x).rgb;
      // 다른 배율과 각도로 한 번 더 곱해 반복 무늬를 감춘다.
      vec3 wide = texture2D(map, mat2(0.8, -0.6, 0.6, 0.8) * gp * uScales.x * 0.173).rgb / uBaseMean;
      vec3 soil = near * mix(vec3(1.0), wide, 0.55) * uBaseTint * (0.82 + broad * 0.36);
      float fine = srfNoise(gp * 0.6);
      vec3 cover = texture2D(uSecond, gp * uScales.y).rgb * uSecondTint * (0.75 + fine * 0.5);
      float coverMask = smoothstep(1.0 - uMix.x, 1.18 - uMix.x, broad + fine * 0.16) * smoothstep(4.0, 9.0, vClearance);
      vec3 soilSurface = texture2D(uBaseSurface, gp * uScales.x).rgb;
      // 낮은 틈부터 풀과 눈이 덮이도록 흙의 높이로 경계를 가른다.
      coverMask = clamp((coverMask - 0.5) * 2.2 + 0.5 + (0.5 - soilSurface.b) * 0.9 * step(0.02, coverMask), 0.0, 1.0);
      vec3 srfN = normalize(vSrfNormal);
      vec3 surface = mix(soil, cover, coverMask);
      srfAo = mix(soilSurface.r, 1.0, coverMask * 0.5);
      srfRough = mix(soilSurface.g, 0.95, coverMask);
      srfWorldNormal = srfPlanarNormal(uBaseNormal, gp * uScales.x, srfN, 0.9 * (1.0 - coverMask * 0.6));
      float steep = smoothstep(uMix.y, uMix.y + 0.14, 1.0 - srfN.y + (broad - 0.5) * 0.2);
      vec3 stoneDx = dFdx(vSrfPos) * uScales.z; vec3 stoneDy = dFdy(vSrfPos) * uScales.z;
      // 바위가 드러나는 비탈에서만 세 방향 텍스처를 읽는다.
      if (steep > 0.01) {
        vec3 stone = srfTriplanar(uRock, vSrfPos * uScales.z, srfN, stoneDx, stoneDy) * uRockTint;
        stone *= mix(1.0, 0.72 + 0.5 * srfNoise(vec2(vSrfPos.y * 0.55, 3.0) + gp * 0.006), uMix.z);
        vec3 stoneSurface = srfTriplanar(uRockSurface, vSrfPos * uScales.z, srfN, stoneDx, stoneDy);
        steep = clamp((steep - 0.5) * 1.8 + 0.5 + (stoneSurface.b - 0.5) * 0.8, 0.0, 1.0) * smoothstep(0.01, 0.2, steep);
        surface = mix(surface, stone, steep);
        srfAo = mix(srfAo, stoneSurface.r, steep);
        srfRough = mix(srfRough, stoneSurface.g, steep);
        srfWorldNormal = normalize(mix(srfWorldNormal, srfTriplanarNormal(uRockNormal, vSrfPos * uScales.z, srfN, stoneDx, stoneDy, 1.1), steep));
      }
      diffuseColor.rgb *= surface;
    `,
  })
  return material
}

/** 회전과 크기가 제각각인 바위에 이음매 없이 입히는 재질. `snow`만큼 윗면에 눈이 쌓인다. */
export function rockMaterial(library: SurfaceLibrary, rock: SurfaceName, color: string, scale: number, strata: number, snow = 0): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0 })
  extend(material, 'rock', {
    uRock: { value: library.color(rock) }, uRockTint: { value: tintTo(color, rock) }, uRockMix: { value: new THREE.Vector3(1 / scale, strata, snow) },
    uRockNormal: { value: library.normal(rock) }, uRockSurface: { value: library.surface(rock) },
  }, {
    ...RELIEF_PARTS,
    head: RELIEF_GLSL + 'uniform sampler2D uRock; uniform sampler2D uRockNormal; uniform sampler2D uRockSurface; uniform vec3 uRockTint; uniform vec3 uRockMix;',
    color: /* glsl */`
      vec3 srfN = normalize(vSrfNormal);
      vec3 stoneDx = dFdx(vSrfPos) * uRockMix.x; vec3 stoneDy = dFdy(vSrfPos) * uRockMix.x;
      vec3 stone = srfTriplanar(uRock, vSrfPos * uRockMix.x, srfN, stoneDx, stoneDy) * uRockTint;
      vec3 stoneSurface = srfTriplanar(uRockSurface, vSrfPos * uRockMix.x, srfN, stoneDx, stoneDy);
      stone *= mix(1.0, 0.7 + 0.55 * srfNoise(vec2(vSrfPos.y * 0.7, 3.0) + vSrfPos.xz * 0.01), uRockMix.y);
      stone *= 0.85 + srfNoise(vSrfPos.xz * 0.4 + vSrfPos.y) * 0.3;
      float cap = uRockMix.z * smoothstep(0.42, 0.66, srfN.y + (srfNoise(vSrfPos.xz * 0.6) - 0.5) * 0.3);
      diffuseColor.rgb *= mix(stone, vec3(0.8, 0.86, 0.92), cap);
      srfAo = mix(stoneSurface.r, 1.0, cap);
      srfRough = mix(stoneSurface.g, 0.85, cap);
      srfWorldNormal = normalize(mix(srfTriplanarNormal(uRockNormal, vSrfPos * uRockMix.x, srfN, stoneDx, stoneDy, 1.2), srfN, cap * 0.8));
    `,
  })
  return material
}

/** 아스팔트에 타이어 자국, 중앙 점선, 얼룩을 더한다. `uv`는 도로 폭 0~1, 진행 방향 24m당 1. */
export function roadMaterial(library: SurfaceLibrary, width: number, color: string, wetness: number, dashes = true): THREE.MeshStandardMaterial {
  const map = library.color('asphalt')
  const normalMap = library.normal('asphalt')
  const roughnessMap = library.load('asphalt-rough', '#c8c8c8', false)
  for (const texture of [map, normalMap, roughnessMap]) texture.repeat.set(width / 5, 24 / 5)
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap, roughness: 1, metalness: 0, color: tintTo(color, 'asphalt') })
  material.normalScale.set(0.8, 0.8)
  extend(material, 'road', { uRoad: { value: new THREE.Vector3(width, wetness, dashes ? 1 : 0) } }, {
    vertexHead: 'varying vec2 vRoadUv;',
    vertex: 'vRoadUv = uv;',
    head: 'uniform vec3 uRoad; varying vec2 vRoadUv; float roadWet;',
    color: /* glsl */`#include <map_fragment>
      {
        vec2 rp = vec2((vRoadUv.x - 0.5) * uRoad.x, vRoadUv.y * 24.0);
        float patchy = srfNoise(vSrfPos.xz * 0.11) * 0.6 + srfNoise(vSrfPos.xz * 0.47) * 0.4;
        diffuseColor.rgb *= 0.78 + patchy * 0.44;
        // 주행 라인을 따라 쌓인 고무 자국.
        float wander = (srfNoise(vec2(rp.y * 0.018, 7.0)) - 0.5) * uRoad.x * 0.24;
        float lane = min(abs(rp.x - wander - 0.85), abs(rp.x - wander + 0.85));
        float rubber = smoothstep(0.75, 0.1, lane) * (0.35 + 0.65 * srfNoise(vec2(rp.x * 5.0, rp.y * 0.09)));
        diffuseColor.rgb *= 1.0 - rubber * 0.4;
        // 길게 이어지는 포장 이음선.
        float seam = smoothstep(0.05, 0.015, abs(abs(rp.x) - uRoad.x * 0.25)) * 0.35;
        diffuseColor.rgb *= 1.0 - seam;
        float dash = uRoad.z * smoothstep(0.1, 0.075, abs(rp.x)) * step(fract(rp.y / 9.0), 0.36) * (0.5 + 0.4 * srfNoise(rp * 6.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62), dash);
        float dusty = smoothstep(uRoad.x * 0.5 - 1.3, uRoad.x * 0.5, abs(rp.x)) * srfNoise(vSrfPos.xz * 0.8);
        diffuseColor.rgb *= 1.0 + dusty * 0.35;
        roadWet = uRoad.y * smoothstep(0.42, 0.72, srfNoise(vSrfPos.xz * 0.13 + 9.0) * 0.7 + patchy * 0.3 + rubber * 0.12);
        diffuseColor.rgb *= 1.0 - roadWet * 0.45;
      }`,
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.09, roadWet);',
  })
  return material
}

/** 인스턴스마다 크기가 달라도 창문 크기가 일정한 건물 외벽. */
export function facadeMaterial(options: { lit: number; glow: number; industrial?: boolean; round?: boolean; shop?: boolean }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 })
  extend(material, options.round ? 'facade-round' : 'facade', { uFacade: { value: new THREE.Vector3(options.lit, options.glow, options.industrial ? 1 : options.shop ? 2 : 0) } }, {
    vertexHead: 'varying vec3 vFacade; varying float vFacadeSeed;',
    vertex: /* glsl */`
      vec3 facadeSize = sqrt(srfScale);
      vec3 facadePoint = position * facadeSize;
      vFacade = vec3(abs(normal.x) > 0.5 ? facadePoint.z : facadePoint.x, facadePoint.y + facadeSize.y * 0.5, normal.y);
      ${options.round ? 'vFacade.x = atan(position.z, position.x) * facadeSize.x * 0.5;' : ''}
      vFacadeSeed = fract(srfMatrix[3].x * 0.137 + srfMatrix[3].z * 0.071 + ${options.round ? '0.0' : 'abs(normal.x) * 0.31'});
    `,
    head: 'uniform vec3 uFacade; varying vec3 vFacade; varying float vFacadeSeed; vec3 facadeGlow; float facadeGlass;',
    color: /* glsl */`
      facadeGlow = vec3(0.0); facadeGlass = 0.0;
      float wallSide = step(abs(vFacade.z), 0.5);
      vec2 fw = max(fwidth(vFacade.xy), vec2(1e-4));
      diffuseColor.rgb *= 0.82 + srfNoise(vFacade.xy * vec2(0.5, 0.12) + vFacadeSeed * 40.0) * 0.32;
      if (uFacade.z > 1.5) {
        // 1층 상점: 밝은 쇼윈도 위에 가게마다 색이 다른 간판 띠가 붙는다.
        float shop = floor(vFacade.x / 5.4);
        float bay = fract(vFacade.x / 5.4);
        float pick = srfHash(vec2(shop, floor(vFacadeSeed * 83.0)));
        float level = vFacade.y - 6.0;
        float pane = wallSide * smoothstep(0.05, 0.07, bay) * smoothstep(0.95, 0.93, bay) * smoothstep(0.35, 0.45, level) * smoothstep(3.3, 3.2, level);
        float mullion = smoothstep(0.02, 0.035, abs(fract(bay * 3.0) - 0.5));
        float sign = wallSide * smoothstep(0.06, 0.08, bay) * smoothstep(0.94, 0.92, bay) * smoothstep(3.65, 3.72, level) * smoothstep(4.65, 4.58, level);
        vec3 tint = pick < 0.25 ? vec3(0.1, 0.75, 1.0) : pick < 0.5 ? vec3(1.0, 0.16, 0.62) : pick < 0.72 ? vec3(1.0, 0.55, 0.12) : vec3(0.25, 1.0, 0.62);
        float stroke = step(0.34, srfHash(floor(vec2(vFacade.x * 3.4, level * 5.0)) + pick * 50.0)) * step(3.84, level) * step(level, 4.44) * smoothstep(0.18, 0.2, bay) * smoothstep(0.82, 0.8, bay);
        float open = step(0.2, srfHash(vec2(shop + 7.0, pick * 31.0)));
        float shelf = 0.45 + 0.55 * srfNoise(vec2(vFacade.x * 2.2, level * 3.1) + pick * 70.0);
        vec3 room = mix(vec3(1.0, 0.8, 0.55), vec3(0.75, 0.9, 1.0), step(0.5, fract(pick * 7.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.04, 0.06), max(pane, sign));
        facadeGlow = (room * pane * mullion * shelf * open * 0.75 + tint * sign * (0.16 + stroke * 1.25)) * uFacade.y;
        facadeGlass = pane;
      } else if (uFacade.z > 0.5) {
        float ribs = mix(sin(vFacade.x * 16.0) * 0.5 + 0.5, 0.5, smoothstep(0.08, 0.3, fw.x));
        diffuseColor.rgb *= mix(1.0, 0.72 + ribs * 0.42, wallSide);
        vec2 bay = vec2(mod(vFacade.x + 100.0, 9.0) - 4.5, vFacade.y - 4.0);
        float door = wallSide * smoothstep(2.1, 1.95, abs(bay.x)) * step(0.0, bay.y) * smoothstep(4.6, 4.45, bay.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.07) * (0.7 + 0.6 * step(0.5, fract(bay.y * 2.0))), door);
        float strip = wallSide * smoothstep(0.55, 0.45, abs(vFacade.y - 11.0)) * step(0.12, fract(vFacade.x / 3.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.16, 0.2), strip);
        facadeGlass = strip;
      } else {
        vec2 module = vec2(1.7 + floor(vFacadeSeed * 3.0) * 0.5, 3.1);
        vec2 cell = floor(vFacade.xy / module);
        vec2 f = fract(vFacade.xy / module);
        vec2 aa = min(fw / module, vec2(0.5));
        vec2 inside = smoothstep(vec2(0.12, 0.2) - aa, vec2(0.12, 0.2) + aa, f) * smoothstep(vec2(0.88, 0.86) + aa, vec2(0.88, 0.86) - aa, f);
        float glass = wallSide * inside.x * inside.y;
        float pick = srfHash(cell + floor(vFacadeSeed * 91.0));
        float floorLit = srfHash(vec2(cell.y, floor(vFacadeSeed * 57.0)));
        float on = step(1.0 - uFacade.x, pick * 0.7 + floorLit * 0.3);
        vec3 lamp = mix(vec3(1.0, 0.72, 0.4), vec3(0.62, 0.82, 1.0), step(0.62, srfHash(cell.yx + 3.7)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.05, 0.07), glass);
        // 가까이서는 반쯤 내린 블라인드와 창틀, 층 사이 띠가 보인다. 멀면 평균값으로 흐려진다.
        float near = 1.0 - smoothstep(0.1, 0.35, max(fw.x, fw.y));
        float blind = mix(1.0, step(f.y, 1.0 - 0.55 * srfHash(cell + 23.0)) * 0.6 + 0.4, near);
        float frame = mix(1.0, 0.4 + 0.6 * smoothstep(0.015, 0.035, abs(f.x - 0.5)), near);
        float ledge = wallSide * smoothstep(0.1, 0.06, f.y) * near;
        diffuseColor.rgb *= 1.0 + ledge * 0.5;
        facadeGlow = lamp * glass * on * blind * frame * (0.35 + 0.65 * srfHash(cell + 11.0)) * uFacade.y;
        facadeGlass = glass;
      }
    `,
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.14, facadeGlass); ',
    emissive: 'totalEmissiveRadiance += facadeGlow;',
  })
  return material
}

/** 물결 단면의 강철 가드레일. 가까이서는 먼지와 긁힘이 보인다. */
export function railMaterial(library: SurfaceLibrary, color: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.75, side: THREE.DoubleSide })
  extend(material, 'rail', { uGrime: { value: library.color('concrete') } }, {
    head: 'uniform sampler2D uGrime; float railGrime;',
    color: /* glsl */`
      vec2 along = vec2(vSrfPos.x + vSrfPos.z, vSrfPos.y);
      railGrime = clamp(srfNoise(along * vec2(0.6, 3.0)) * 0.7 + texture2D(uGrime, along * 0.22).r * 2.2 - 0.35, 0.0, 1.0);
      diffuseColor.rgb *= 0.72 + railGrime * 0.4;
    `,
    roughness: 'roughnessFactor = mix(0.34, 0.72, railGrime);',
  })
  return material
}
