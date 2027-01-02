import * as THREE from 'three'
import { animateNeonCity, neonCity } from './neonCity'
import { CornerMap } from './cornerPreview'
import { MAIN_JUMP_DROP, MAIN_JUMP_RAMP, GUARDRAIL_OFFSET, type Track, type TrackSample, type TrackShortcut } from './track'
import { createContainerPaintTexture, createContainerSurfaceMaps } from './containerTexture'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import text from '../i18n/ko.json'
import type { ColorGrade } from '../engine/renderer'
import { Atmosphere, SUN_AZIMUTH, sunlightColor, type SkyLook } from './atmosphere'
import { SEA_LEVEL, Terrain, fbm, type TerrainStyle } from './terrain'
import type { DustLook } from './trackEffects'
import { SurfaceLibrary, facadeMaterial, groundMaterial, railMaterial as steelRail, roadMaterial, rockMaterial, tintTo, type GroundLook } from './surfaces'
import { boulderGeometry, butteGeometry, grandstands, grassTuft, instances, oakGeometry, palmGeometry, pineGeometry, placed, scatter, sceneryScale, seededRandom, slopeAt, type Spot } from './scenery'

type TrackPalette = {
  skyTop: string; skyMid: string; skyLow: string; fog: string
  ground: string; speckle: string; hemiSky: string; hemiGround: string; sun: string; sunIntensity: number
}

const TRACK_PALETTES: Record<string, TrackPalette> = {
  'sunset-coast': { skyTop: '#183b63', skyMid: '#f17b62', skyLow: '#ffd394', fog: '#db8b78', ground: '#c8a66e', speckle: '#ead29a', hemiSky: '#c3c8ea', hemiGround: '#72594b', sun: '#ffe0a2', sunIntensity: 2.3 },
  'neon-jetty': { skyTop: '#050817', skyMid: '#142b59', skyLow: '#573a86', fog: '#18254a', ground: '#19283d', speckle: '#38506c', hemiSky: '#91a9ff', hemiGround: '#111a30', sun: '#9bb4ff', sunIntensity: 1.45 },
  'harbor-tech-loop': { skyTop: '#0c2132', skyMid: '#6f9bab', skyLow: '#ffd1a0', fog: '#a3afb1', ground: '#53645f', speckle: '#788681', hemiSky: '#d9efff', hemiGround: '#36423f', sun: '#ffe2b8', sunIntensity: 2.35 },
  'canyon-switchback': { skyTop: '#3c3441', skyMid: '#d88b58', skyLow: '#f3c17e', fog: '#bf7751', ground: '#9a603f', speckle: '#cf9160', hemiSky: '#ffd3a0', hemiGround: '#593c31', sun: '#ffe0a5', sunIntensity: 2.5 },
  'glacier-crown': { skyTop: '#173958', skyMid: '#8ebfd4', skyLow: '#e6f5f7', fog: '#a9d1df', ground: '#b7d5d9', speckle: '#e8f7f5', hemiSky: '#d9f4ff', hemiGround: '#667f91', sun: '#f0fbff', sunIntensity: 2.0 },
  'forest-hollow': { skyTop: '#1f5f9c', skyMid: '#7fb8dc', skyLow: '#e4f0dc', fog: '#b4cdbd', ground: '#5d7a3c', speckle: '#86a052', hemiSky: '#d8efff', hemiGround: '#3d4a2a', sun: '#fff0c8', sunIntensity: 2.5 },
  'volcano-caldera': { skyTop: '#170d12', skyMid: '#5d2a22', skyLow: '#e0693a', fog: '#4d2a26', ground: '#2e2826', speckle: '#4b3a33', hemiSky: '#e0957a', hemiGround: '#3a1a10', sun: '#ffb483', sunIntensity: 2.0 },
}

function paletteFor(trackId: string): TrackPalette {
  return TRACK_PALETTES[trackId] ?? TRACK_PALETTES['harbor-tech-loop']
}

/** 바다를 해 쪽에 둬 물에 햇빛이 비친다. */
const SUN_SIDE = { x: Math.cos(SUN_AZIMUTH), z: Math.sin(SUN_AZIMUTH) }

type TrackLook = {
  sky: SkyLook
  /** 그림자가 지나치게 길어지지 않도록 조명만 해보다 높게 둘 때 쓴다. */
  sunElevation?: number
  fogDensity: number; environment: number; hemisphere: number
  road: string; wetness: number
  terrain: TerrainStyle
  ground: GroundLook
  grade: ColorGrade
  /** 바퀴가 날리는 먼지. 네온 부두는 물보라, 빙하는 눈가루다. */
  dust: DustLook
  /** 가드레일과 그 위의 띠, 갓길, 가로등의 색. 없으면 기본색이다. */
  rail?: string; railGlow?: string; runoff?: string; lamp?: string
  /** 바다 대신 용암이 흐른다. */
  lava?: boolean
}

const TRACK_LOOKS: Record<string, TrackLook> = {
  'sunset-coast': {
    sunElevation: 11, sky: { elevation: 4.5, haze: 0.006, gain: 0.36, tint: '#ffe6ee', cover: 0.46, density: 5, cloudBase: 2.2, cloudDepth: 1.6 },
    fogDensity: 0.0017, environment: 0.75, hemisphere: 1.1, road: '#4a4a4d', wetness: 0,
    terrain: { hills: 13, mountains: 85, terrace: 0, erosion: 0.9, sea: SUN_SIDE },
    ground: { base: 'sand', baseColor: '#c2a274', baseScale: 5, second: 'drygrass', secondColor: '#867d4c', secondScale: 9, secondAmount: 0.5, rock: 'rock', rockColor: '#a07a5c', rockScale: 14, rockSlope: 0.2, strata: 0.3 },
    grade: { shadows: [0.98, 0.98, 1.05], highlights: [1.02, 1.0, 0.97], saturation: 0.98, contrast: 1.06, vignette: 0.24 },
    dust: { color: '#b89a70', amount: 1, spray: 0 },
  },
  'neon-jetty': {
    sky: { elevation: 32, haze: 0.006, gain: 0.06, tint: '#d9d4ff', cover: 0.42, density: 5, cloudBase: 2, cloudDepth: 1.4, night: true },
    fogDensity: 0.0021, environment: 1.6, hemisphere: 0.9, road: '#33363d', wetness: 0.85,
    terrain: { hills: 1.5, mountains: 5, terrace: 0, erosion: 0, sea: SUN_SIDE },
    ground: { base: 'concrete', baseColor: '#4d5056', baseScale: 7, second: 'asphalt', secondColor: '#33363c', secondScale: 6, secondAmount: 0.5, rock: 'concrete', rockColor: '#4a505c', rockScale: 9, rockSlope: 0.4, strata: 0 },
    grade: { shadows: [0.98, 1.0, 1.06], highlights: [1.03, 0.98, 1.05], saturation: 1.04, contrast: 1.08, vignette: 0.32 },
    dust: { color: '#8b93a6', amount: 0.3, spray: 0.35 },
  },
  'harbor-tech-loop': {
    sky: { elevation: 46, haze: 0.003, gain: 0.24, tint: '#ffffff', cover: 0.41, density: 7, cloudBase: 1.4, cloudDepth: 2 },
    fogDensity: 0.0014, environment: 0.8, hemisphere: 0.35, road: '#45484c', wetness: 0.12,
    terrain: { hills: 2.5, mountains: 26, terrace: 0, erosion: 0.5, sea: SUN_SIDE },
    ground: { base: 'concrete', baseColor: '#7f7f78', baseScale: 8, second: 'grass', secondColor: '#66703f', secondScale: 6, secondAmount: 0.6, rock: 'rock', rockColor: '#7d776c', rockScale: 12, rockSlope: 0.25, strata: 0 },
    grade: { shadows: [0.96, 1.0, 1.04], highlights: [1.03, 1.01, 0.96], saturation: 1.08, contrast: 1.06, vignette: 0.2 },
    dust: { color: '#a39d8c', amount: 0.55, spray: 0 },
  },
  'canyon-switchback': {
    sky: { elevation: 24, haze: 0.007, gain: 0.25, tint: '#fff3e4', cover: 0.36, density: 6, cloudBase: 2.2, cloudDepth: 1.8 },
    fogDensity: 0.0014, environment: 0.7, hemisphere: 0.35, road: '#4b4541', wetness: 0,
    terrain: { hills: 26, mountains: 120, terrace: 0.7, erosion: 1 },
    ground: { base: 'redground', baseColor: '#b0704a', baseScale: 6, second: 'drygrass', secondColor: '#b39064', secondScale: 7, secondAmount: 0.42, rock: 'cliff', rockColor: '#b06a42', rockScale: 22, rockSlope: 0.16, strata: 0.9 },
    grade: { shadows: [1.0, 0.98, 1.03], highlights: [1.05, 1.0, 0.93], saturation: 1.08, contrast: 1.08, vignette: 0.24 },
    dust: { color: '#b8713f', amount: 1.2, spray: 0.12 },
  },
  'glacier-crown': {
    sky: { elevation: 22, haze: 0.003, gain: 0.23, tint: '#f6faff', cover: 0.42, density: 6, cloudBase: 1.8, cloudDepth: 1.6 },
    fogDensity: 0.0016, environment: 0.7, hemisphere: 0.3, road: '#454a51', wetness: 0.1,
    terrain: { hills: 20, mountains: 150, terrace: 0, erosion: 1.1 },
    ground: { base: 'snow', baseColor: '#dfe7ee', baseScale: 7, second: 'snow', secondColor: '#cfdbe6', secondScale: 17, secondAmount: 0.5, rock: 'rock', rockColor: '#6d7378', rockScale: 18, rockSlope: 0.24, strata: 0.5 },
    grade: { shadows: [0.94, 0.99, 1.08], highlights: [1.03, 1.0, 0.97], saturation: 1.05, contrast: 1.07, vignette: 0.2 },
    dust: { color: '#f2f7fc', amount: 1.6, spray: 0.5 },
  },
  'forest-hollow': {
    sky: { elevation: 42, haze: 0.003, gain: 0.25, tint: '#f8fff4', cover: 0.4, density: 6, cloudBase: 1.6, cloudDepth: 2 },
    fogDensity: 0.0019, environment: 0.75, hemisphere: 0.5, road: '#7d654b', wetness: 0,
    terrain: { hills: 15, mountains: 70, terrace: 0, erosion: 0.7 },
    ground: { base: 'grass', baseColor: '#5f8238', baseScale: 6, second: 'drygrass', secondColor: '#7f8a45', secondScale: 9, secondAmount: 0.35, rock: 'rock', rockColor: '#80796a', rockScale: 14, rockSlope: 0.3, strata: 0.1 },
    grade: { shadows: [0.96, 1.01, 0.99], highlights: [1.03, 1.02, 0.95], saturation: 1.14, contrast: 1.06, vignette: 0.22 },
    dust: { color: '#a98a63', amount: 1.3, spray: 0 },
    rail: '#8b5c39', railGlow: '#ffd873', runoff: '#6f8a42', lamp: '#ffe2a0',
  },
  'volcano-caldera': {
    sunElevation: 20, sky: { elevation: 7, haze: 0.008, gain: 0.085, tint: '#ff9c8c', cover: 0.6, density: 7, cloudBase: 1.6, cloudDepth: 2.2 },
    fogDensity: 0.0014, environment: 0.8, hemisphere: 1.0, road: '#36353a', wetness: 0,
    terrain: { hills: 16, mountains: 62, terrace: 0.1, erosion: 1.1, sea: SUN_SIDE },
    ground: { base: 'rock', baseColor: '#37322f', baseScale: 8, second: 'rock', secondColor: '#4b3a34', secondScale: 15, secondAmount: 0.45, rock: 'cliff', rockColor: '#2f2a29', rockScale: 20, rockSlope: 0.2, strata: 0.4 },
    grade: { shadows: [1.0, 0.97, 1.02], highlights: [1.06, 0.99, 0.92], saturation: 1.1, contrast: 1.1, vignette: 0.3 },
    dust: { color: '#5b504b', amount: 1.3, spray: 0.1 },
    rail: '#7c7f86', railGlow: '#ff7a2f', runoff: '#4b403b', lamp: '#ffa25a', lava: true,
  },
}

const PMREM_ENVIRONMENTS = new WeakMap<THREE.WebGLRenderer, Map<string, THREE.WebGLRenderTarget>>()
const FALLBACK_ENVIRONMENTS = new Map<string, THREE.CanvasTexture>()

function fallbackReflectionEnvironment(trackId: string, palette: TrackPalette): THREE.CanvasTexture {
  const cached = FALLBACK_ENVIRONMENTS.get(trackId)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const g = canvas.getContext('2d')!
  const gradient = g.createLinearGradient(0, 0, 0, canvas.height)
  gradient.addColorStop(0, palette.skyTop)
  gradient.addColorStop(0.38, palette.skyMid)
  gradient.addColorStop(0.52, palette.skyLow)
  gradient.addColorStop(0.58, palette.ground)
  gradient.addColorStop(1, palette.hemiGround)
  g.fillStyle = gradient
  g.fillRect(0, 0, canvas.width, canvas.height)
  // Wide, soft light cards provide readable clearcoat highlights without a heavy HDR asset.
  for (const [x, width] of [[70, 34], [205, 72], [380, 40], [472, 20]]) {
    const panel = g.createLinearGradient(x, 52, x, 180)
    panel.addColorStop(0, 'rgba(255,255,255,0)')
    panel.addColorStop(0.45, 'rgba(255,255,255,0.7)')
    panel.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = panel
    g.fillRect(x - width / 2, 52, width, 128)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  FALLBACK_ENVIRONMENTS.set(trackId, texture)
  return texture
}

/** A small procedural radiance map with values above 1 for the sun and soft light cards. */
function hdrEnvironmentSource(palette: TrackPalette): THREE.DataTexture {
  const width = 512
  const height = 256
  const pixels = new Float32Array(width * height * 4)
  const top = new THREE.Color(palette.skyTop)
  const mid = new THREE.Color(palette.skyMid)
  const horizon = new THREE.Color(palette.skyLow)
  const ground = new THREE.Color(palette.ground)
  const lower = new THREE.Color(palette.hemiGround)
  const sun = new THREE.Color(palette.sun)
  const white = new THREE.Color('#ffffff')
  const base = new THREE.Color()
  const panels = [
    { u: 0.13, v: 0.38, w: 0.045, h: 0.16, power: 2.5 },
    { u: 0.39, v: 0.34, w: 0.072, h: 0.19, power: 3.1 },
    { u: 0.71, v: 0.4, w: 0.05, h: 0.16, power: 2.7 },
    { u: 0.92, v: 0.36, w: 0.035, h: 0.2, power: 2.2 },
  ]
  const smooth = (value: number) => {
    const t = THREE.MathUtils.clamp(value, 0, 1)
    return t * t * (3 - 2 * t)
  }

  for (let y = 0; y < height; y += 1) {
    // DataTexture row zero is the bottom edge; vertical is measured from the sky down.
    const vertical = 1 - y / (height - 1)
    if (vertical < 0.4) base.copy(top).lerp(mid, smooth(vertical / 0.4))
    else if (vertical < 0.53) base.copy(mid).lerp(horizon, smooth((vertical - 0.4) / 0.13))
    else if (vertical < 0.6) base.copy(horizon).lerp(ground, smooth((vertical - 0.53) / 0.07))
    else base.copy(ground).lerp(lower, smooth((vertical - 0.6) / 0.4))

    for (let x = 0; x < width; x += 1) {
      const u = x / (width - 1)
      const sunDx = Math.min(Math.abs(u - 0.68), 1 - Math.abs(u - 0.68))
      const sunGlow = Math.exp(-((sunDx / 0.018) ** 2 + ((vertical - 0.31) / 0.045) ** 2) * 2) * 12
      let r = base.r + sun.r * sunGlow
      let g = base.g + sun.g * sunGlow
      let b = base.b + sun.b * sunGlow

      for (const panel of panels) {
        const dx = Math.min(Math.abs(u - panel.u), 1 - Math.abs(u - panel.u)) / panel.w
        const dy = (vertical - panel.v) / panel.h
        const radiance = Math.exp(-(dx * dx + dy * dy) * 2) * panel.power
        r += white.r * radiance
        g += white.g * radiance
        b += white.b * radiance
      }

      const offset = (y * width + x) * 4
      pixels[offset] = r
      pixels[offset + 1] = g
      pixels[offset + 2] = b
      pixels[offset + 3] = 1
    }
  }

  // WebGL2에는 RGB Float 업로드 경로가 없어 RGB로 만들면 환경맵이 검게 나온다. 반드시 RGBA를 쓴다.
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}

function reflectionEnvironment(trackId: string, palette: TrackPalette, renderer?: THREE.WebGLRenderer): THREE.Texture {
  if (!renderer) return fallbackReflectionEnvironment(trackId, palette)

  let environments = PMREM_ENVIRONMENTS.get(renderer)
  if (!environments) {
    environments = new Map()
    PMREM_ENVIRONMENTS.set(renderer, environments)
  }
  const cached = environments.get(trackId)
  if (cached) return cached.texture

  const source = hdrEnvironmentSource(palette)
  let generator: THREE.PMREMGenerator | undefined
  try {
    generator = new THREE.PMREMGenerator(renderer)
    generator.compileEquirectangularShader()
    const target = generator.fromEquirectangular(source)
    environments.set(trackId, target)
    return target.texture
  } catch (error) {
    console.warn(`[World] PMREM environment unavailable for ${trackId}; using the lightweight reflection map.`, error)
    return fallbackReflectionEnvironment(trackId, palette)
  } finally {
    source.dispose()
    generator?.dispose()
  }
}

/** 이어 붙여도 경계가 없는 물결 노멀맵. */
/** 굳은 껍질과 갈라진 틈. 가장 가까운 두 점까지의 거리 차이가 작은 곳이 틈이다. 이어 붙여도 이음매가 없다. */
function lavaTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const image = g.createImageData(size, size)
  const random = seededRandom(19)
  const cells = Array.from({ length: 34 }, () => [random() * size, random() * size, random()])
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let [first, second, tone] = [Infinity, Infinity, 0]
      for (const [cx, cy, shade] of cells) {
        const dx = Math.min(Math.abs(x - cx), size - Math.abs(x - cx))
        const dy = Math.min(Math.abs(y - cy), size - Math.abs(y - cy))
        const d = Math.hypot(dx, dy)
        if (d < first) { second = first; first = d; tone = shade } else if (d < second) second = d
      }
      const heat = Math.exp(-(second - first) / (5 + tone * 7))
      const offset = (y * size + x) * 4
      image.data[offset] = 30 + tone * 46 + heat * 225
      image.data[offset + 1] = 12 + tone * 8 + heat * heat * 150
      image.data[offset + 2] = 10 + heat ** 4 * 60
      image.data[offset + 3] = 255
    }
  }
  g.putImageData(image, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function waveNormalTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const image = g.createImageData(size, size)
  const random = seededRandom(5)
  const waves = Array.from({ length: 26 }, () => {
    const kx = Math.round((random() - 0.5) * 22)
    const ky = Math.round((random() - 0.5) * 22)
    return { kx, ky, phase: random() * 6.28, amplitude: 1 / (3 + Math.hypot(kx, ky)) }
  })
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let dx = 0
      let dy = 0
      for (const wave of waves) {
        const slope = Math.cos(((x * wave.kx + y * wave.ky) / size) * Math.PI * 2 + wave.phase) * wave.amplitude
        dx += slope * wave.kx
        dy += slope * wave.ky
      }
      const offset = (y * size + x) * 4
      image.data[offset] = 128 + dx * 17
      image.data[offset + 1] = 128 + dy * 17
      image.data[offset + 2] = 235
      image.data[offset + 3] = 255
    }
  }
  g.putImageData(image, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = 8
  return texture
}

function checkerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const g = canvas.getContext('2d')!
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      g.fillStyle = (x + y) % 2 ? '#12131c' : '#f2f4f8'
      g.fillRect(x * 16, y * 16, 16, 16)
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function bannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 192
  const g = canvas.getContext('2d')!
  g.fillStyle = '#0d1120'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.strokeStyle = '#38d6ff'
  g.lineWidth = 8
  g.strokeRect(10, 10, canvas.width - 20, canvas.height - 20)
  g.fillStyle = '#f4f7ff'
  g.font = 'bold 92px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('BRAKELINE', canvas.width / 2, 84)
  g.fillStyle = '#ff6b4a'
  g.font = 'bold 30px system-ui, sans-serif'
  g.fillText('START  /  FINISH', canvas.width / 2, 152)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function shortcutTexture(name: string, jump: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 160
  const g = canvas.getContext('2d')!
  g.fillStyle = '#071421'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.strokeStyle = '#38d6ff'
  g.lineWidth = 12
  g.strokeRect(8, 8, canvas.width - 16, canvas.height - 16)
  g.fillStyle = '#f4fbff'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = 'bold 76px system-ui, sans-serif'
  g.fillText(name, canvas.width / 2, canvas.height / 2 - (jump ? 26 : 0))
  if (jump) {
    g.fillStyle = '#ff8a3c'
    g.font = 'bold 42px system-ui, sans-serif'
    g.fillText(text['sign.jump'], canvas.width / 2, canvas.height / 2 + 42)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

type Lateral = number | readonly number[]
const lateralAt = (value: Lateral, index: number): number => (typeof value === 'number' ? value : value[index])

type StripOptions = {
  /** Lateral offsets from the centreline for the two edges, in metres. */
  from: Lateral
  to: Lateral
  /** Height of each edge. */
  yFrom?: number
  yTo?: number
  /** Metres of track per texture repeat. */
  uvLength?: number
  /** Optional per-sample colour, used for the alternating kerbs. */
  color?: (sample: TrackSample, index: number) => THREE.Color
  /** Alternate open path samples, used by offline shortcuts. */
  samples?: readonly TrackSample[]
  closed?: boolean
  /** Arc-length intervals where rails/edge details must be open for route joins. */
  omitRanges?: readonly [number, number][]
}

/** Builds a ribbon that follows the track: road, kerb, line or wall. */
function strip(track: Track, options: StripOptions): THREE.BufferGeometry {
  const { from, to, yFrom = 0.02, yTo = 0.02, uvLength = 8, color, closed = true, omitRanges = [] } = options
  const samples = options.samples ?? track.samples
  const positions: number[] = []
  const uvs: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const segmentCount = closed ? samples.length : samples.length - 1
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    const left = lateralAt(from, i)
    const right = lateralAt(to, i)
    positions.push(sample.x + sample.rx * left, sample.y + yFrom, sample.z + sample.rz * left)
    positions.push(sample.x + sample.rx * right, sample.y + yTo, sample.z + sample.rz * right)
    uvs.push(0, sample.s / uvLength, 1, sample.s / uvLength)
    if (color) {
      const value = color(sample, i)
      colors.push(value.r, value.g, value.b, value.r, value.g, value.b)
    }
    if (i >= segmentCount || omitRanges.some(([start, end]) => sample.s >= start && sample.s <= end)) continue
    const next = (i + 1) % samples.length
    // 다른 도로에 가려 폭이 0이 된 구간은 그리지 않는다.
    if (typeof from !== 'number' && Math.abs(lateralAt(to, i) - from[i]) + Math.abs(lateralAt(to, next) - from[next]) < 0.04) continue
    const a0 = i * 2
    const b0 = i * 2 + 1
    const a1 = next * 2
    const b1 = next * 2 + 1
    // 오른쪽 띠는 안팎 순서가 반대라 그대로 두면 아래를 향해 보이지 않는다.
    if (lateralAt(from, i) - lateralAt(to, i) > 0.2) indices.push(a0, b0, a1, b0, b1, a1)
    else indices.push(a0, a1, b0, b0, a1, b1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  if (color) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** 물결 단면 강판과 기둥으로 된 가드레일. 충돌선은 `offset` 그대로이고 강판만 도로 쪽으로 튀어나온다. */
function guardRail(track: Track, offset: Lateral, side: number, path: Pick<StripOptions, 'samples' | 'closed' | 'omitRanges'>, steel: THREE.Material, post: THREE.Material): THREE.Mesh[] {
  const profile: [number, number][] = [[0.02, 0.36], [0.1, 0.43], [0.1, 0.52], [0.02, 0.62], [0.02, 0.68], [0.1, 0.78], [0.1, 0.87], [0.02, 0.94]]
  const shifted = (by: number): Lateral => (typeof offset === 'number' ? offset + by : offset.map(value => value + by))
  const beam = mergeGeometries(profile.slice(1).map(([inset, height], index) => strip(track, {
    ...path, from: shifted(-side * profile[index][0]), to: shifted(-side * inset), yFrom: profile[index][1], yTo: height, uvLength: 6,
  })))
  const beamMesh = new THREE.Mesh(beam, steel)
  beamMesh.castShadow = beamMesh.receiveShadow = true
  const posts: THREE.Matrix4[] = []
  const samples = path.samples ?? track.samples
  for (let i = 0; i < samples.length; i += 4) {
    const sample = samples[i]
    if (path.omitRanges?.some(([start, end]) => sample.s >= start && sample.s <= end)) continue
    const lateral = lateralAt(offset, i) + side * 0.08
    posts.push(placed(sample.x + sample.rx * lateral, sample.y + 0.2, sample.z + sample.rz * lateral, Math.atan2(sample.tx, sample.tz), 0.12, 1.4, 0.16))
  }
  return [beamMesh, instances(new THREE.BoxGeometry(1, 1, 1), post, posts, true)]
}

/**
 * 급커브 안쪽에서는 도로 옆 띠가 같은 코스의 다른 구간 위로 접힌다. 그런 곳은 그 도로 안에 들어가므로
 * 빼야 벽이 길을 막지 않는다. 충돌 판정은 가장 가까운 중심선 기준이라 뺀 자리에는 원래 벽이 없다.
 */
function foldedRanges(track: Track, lateral: number): [number, number][] {
  const reach = Math.max(0, Math.abs(lateral) - 0.15) ** 2
  const ranges: [number, number][] = []
  for (const sample of track.samples) {
    const x = sample.x + sample.rx * lateral
    const z = sample.z + sample.rz * lateral
    if (track.samples.some(other => (x - other.x) ** 2 + (z - other.z) ** 2 < reach && Math.abs(other.y - sample.y) < 3)) ranges.push([sample.s, sample.s])
  }
  return ranges
}

function projectPath(samples: readonly TrackSample[], closed: boolean, length: number, x: number, z: number) {
  let bestDistance = Infinity
  let bestLateral = 0
  let bestY = 0
  let bestS = 0
  const count = closed ? samples.length : samples.length - 1
  for (let i = 0; i < count; i += 1) {
    const a = samples[i]
    const next = (i + 1) % samples.length
    const b = samples[next]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const squared = dx * dx + dz * dz
    const t = squared > 1e-10 ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / squared, 0, 1) : 0
    const px = a.x + dx * t
    const pz = a.z + dz * t
    const ox = x - px
    const oz = z - pz
    const distance = Math.hypot(ox, oz)
    if (distance >= bestDistance) continue
    const span = Math.hypot(dx, dz) || 1
    const arc = closed && next === 0 ? length - a.s : b.s - a.s
    bestDistance = distance
    bestLateral = ox * (dz / span) - oz * (dx / span)
    bestY = a.y + (b.y - a.y) * t
    bestS = a.s + arc * t
  }
  return { distance: bestDistance, lateral: bestLateral, y: bestY, s: bestS }
}

/** `outside`가 준 거리가 `margin`보다 작은 곳, 즉 띠가 다른 도로 안으로 들어가는 구간. */
function coveredRanges(samples: readonly TrackSample[], lateral: Lateral, margin: number, outside: (x: number, z: number, y: number) => number): [number, number][] {
  const covered = samples.map((sample, i) => {
    const at = lateralAt(lateral, i)
    return outside(sample.x + sample.rx * at, sample.z + sample.rz * at, sample.y) < margin
  })
  // 구간의 양 끝이 모두 가려질 때만 빼야 두 벽이 만나는 자리에 틈이 생기지 않는다.
  return samples.flatMap((sample, i): [number, number][] => (covered[i] && covered[(i + 1) % samples.length] ? [[sample.s, sample.s]] : []))
}

/** 띠의 `to` 쪽을 다른 도로의 가장자리(`margin`)에서 잘라 낸 가로 위치. */
function trimmed(samples: readonly TrackSample[], from: Lateral, to: Lateral, margin: number, outside: (x: number, z: number, y: number) => number): number[] {
  return samples.map((sample, i) => {
    const start = lateralAt(from, i)
    const end = lateralAt(to, i)
    const clear = (t: number) => {
      const at = start + (end - start) * t
      return outside(sample.x + sample.rx * at, sample.z + sample.rz * at, sample.y) >= margin
    }
    const steps = Math.max(4, Math.ceil(Math.abs(end - start) / 0.6))
    for (let k = 0; k <= steps; k += 1) {
      if (clear(k / steps)) continue
      if (k === 0) return start
      let low = (k - 1) / steps
      let high = k / steps
      for (let n = 0; n < 6; n += 1) {
        const middle = (low + high) / 2
        if (clear(middle)) low = middle
        else high = middle
      }
      return start + (end - start) * low
    }
    return end
  })
}

/** 지름길 포장. 본선과 겹치는 부분은 잘라 내고, 맞닿는 가장자리의 높이는 본선 노면에 맞춘다. */
function branchRoad(track: Track, samples: readonly TrackSample[], from: readonly number[], to: readonly number[], width: number, y: number, omitRanges: readonly [number, number][] = []): THREE.BufferGeometry {
  const columns = 8
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  samples.forEach((sample, i) => {
    for (let c = 0; c <= columns; c += 1) {
      const lateral = from[i] + ((to[i] - from[i]) * c) / columns
      const x = sample.x + sample.rx * lateral
      const z = sample.z + sample.rz * lateral
      positions.push(x, track.shortcutSurface(x, z, sample.y) + y, z)
      uvs.push(lateral / width + 0.5, sample.s / 24)
      if (i === samples.length - 1 || c === columns || omitRanges.some(([start, end]) => sample.s >= start && sample.s <= end) || Math.abs(to[i] - from[i]) + Math.abs(to[i + 1] - from[i + 1]) < 0.04) continue
      const a = i * (columns + 1) + c
      const b = a + columns + 1
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** 땅에서 솟은 길의 옆면. `solid`인 곳만 막는다. */
function rampSides(library: SurfaceLibrary, samples: readonly TrackSample[], reach: number, solid: (from: TrackSample, to: TrackSample) => boolean): THREE.Mesh {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (const side of [-1, 1]) for (let i = 0; i < samples.length - 1; i += 1) {
    const pair = [samples[i], samples[i + 1]]
    if (!solid(pair[0], pair[1])) continue
    const start = positions.length / 3
    for (const sample of pair) for (const y of [sample.y + 0.02, foot(sample)]) {
      positions.push(sample.x + sample.rx * side * reach, y, sample.z + sample.rz * side * reach)
      uvs.push(sample.s / 6, y / 6)
    }
    indices.push(start, start + 2, start + 1, start + 1, start + 2, start + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const concrete = new THREE.MeshStandardMaterial({ map: library.load('concrete-color#kerb', '#5a5a53', true), color: '#8d949b', roughness: 0.9, side: THREE.DoubleSide })
  const sides = new THREE.Mesh(geometry, concrete)
  sides.castShadow = sides.receiveShadow = true
  return sides
}

/** 솟은 길의 옆면과 앞면이 닿는 땅속 높이. */
const foot = (sample: TrackSample) => sample.y - (sample.lift ?? 0) - 1.2

/** 본선 점프대. 옆면을 막고, 떠오르는 끝에 경고 무늬를 칠한다. */
function mainJumpRamp(library: SurfaceLibrary, track: Track, lipS: number): THREE.Mesh[] {
  const ramp = track.samples.filter(sample => sample.s > lipS - MAIN_JUMP_RAMP - 2 && sample.s < lipS + MAIN_JUMP_DROP + 2)
  const lip = ramp.filter(sample => sample.s > lipS - 3.2 && sample.s <= lipS)
  const stripes = new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 })
  stripes.map!.repeat.set(track.width / 5, 1)
  const paint = new THREE.Mesh(strip(track, { samples: lip, closed: false, from: -track.halfWidth, to: track.halfWidth, yFrom: 0.045, yTo: 0.045, uvLength: 3 }), stripes)
  paint.receiveShadow = true
  return [rampSides(library, ramp, track.halfWidth + 4.15, () => true), paint]
}

/** 점프대와 착지대의 옆면, 그리고 틈을 마주 보는 경고 무늬의 앞면. */
function jumpRamps(library: SurfaceLibrary, { samples, jump }: TrackShortcut, reach: number): THREE.Mesh[] {
  const { takeoffS, landS } = jump!
  const solid = (sample: TrackSample) => (sample.lift ?? 0) > 0 && (sample.s <= takeoffS || sample.s >= landS)
  const sides = rampSides(library, samples, reach, (from, to) => solid(from) && solid(to) && !(from.s <= takeoffS && to.s >= landS))
  const stripes = new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.7, side: THREE.DoubleSide })
  const lip = samples.filter(sample => sample.s <= takeoffS).at(-1)!
  const edge = samples.find(sample => sample.s >= landS)!
  return [sides, ...[lip, edge].map(sample => {
    const height = sample.y - foot(sample)
    const face = new THREE.Mesh(new THREE.PlaneGeometry(reach * 2, height), stripes)
    face.position.set(sample.x, sample.y + 0.02 - height / 2, sample.z)
    face.rotation.y = Math.atan2(sample.tx, sample.tz)
    face.receiveShadow = true
    return face
  })]
}

/** 노랑과 검정 빗금. */
function hazardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f2b51d'
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = '#17191c'
  for (const x of [-128, 0, 128]) {
    g.beginPath()
    g.moveTo(x, 128)
    g.lineTo(x + 64, 128)
    g.lineTo(x + 192, 0)
    g.lineTo(x + 128, 0)
    g.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(8, 3)
  return texture
}

function pierOverlapsDriveableRoad(track: Track, x: number, z: number, height: number): boolean {
  const roads = [
    { samples: track.samples, closed: true, length: track.length, halfWidth: track.halfWidth },
    ...track.shortcuts.map(shortcut => ({ samples: shortcut.samples, closed: false, length: shortcut.length, halfWidth: shortcut.width / 2 })),
  ]
  return roads.some(road => {
    const nearest = projectPath(road.samples, road.closed, road.length, x, z)
    return nearest.distance < road.halfWidth + 0.8 && nearest.y >= -0.5 && nearest.y <= height + 0.7
  })
}

/** 그림자를 그리는 영역의 절반 폭(m). */
const SHADOW_REACH = 78
const anisotropyFor = (shadowMapSize: number) => (shadowMapSize >= 4096 ? 8 : 2)
const skyDetailFor = (shadowMapSize: number) => (shadowMapSize >= 4096 ? 2 : shadowMapSize >= 2048 ? 1 : 0)

/**
 * The whole visible circuit plus sky, ground, scenery and the sun. The track geometry is rebuilt
 * from `Track`, so a server that sends a different layout is rendered exactly as it is refereed.
 */
export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  private readonly palette: TrackPalette
  private readonly startPoint: { x: number; z: number; y: number; grade: number; yaw: number }
  private readonly look: TrackLook
  private readonly library: SurfaceLibrary
  private readonly terrain: Terrain
  /** 코스가 길수록 길가 소품도 그만큼 늘려 빈 구간이 생기지 않게 한다. */
  private readonly spread: number
  private readonly atmosphere: Atmosphere
  private readonly waves: THREE.Texture[] = []
  private readonly sunOffset = new THREE.Vector3()
  private readonly overpassDirection = new THREE.Vector3()
  private readonly overpassVisuals: { shortcut: TrackShortcut; materials: THREE.Material[] }[] = []

  constructor(readonly track: Track, shadowMapSize: number, renderer?: THREE.WebGLRenderer) {
    this.palette = paletteFor(track.theme)
    this.look = TRACK_LOOKS[track.theme] ?? TRACK_LOOKS['harbor-tech-loop']
    this.library = new SurfaceLibrary(anisotropyFor(shadowMapSize))
    this.terrain = new Terrain(track, this.look.terrain)
    this.spread = sceneryScale(track.length)
    const elevation = THREE.MathUtils.degToRad(this.look.sunElevation ?? this.look.sky.elevation)
    this.sunOffset.set(SUN_SIDE.x * Math.cos(elevation), Math.sin(elevation), SUN_SIDE.z * Math.cos(elevation)).multiplyScalar(190)
    const skyElevation = THREE.MathUtils.degToRad(this.look.sky.elevation)
    const skySun = new THREE.Vector3(SUN_SIDE.x * Math.cos(skyElevation), Math.sin(skyElevation), SUN_SIDE.z * Math.cos(skyElevation))
    this.atmosphere = new Atmosphere(this.look.sky, skySun, renderer, new THREE.Color(this.palette.ground).multiplyScalar(0.8))
    this.atmosphere.setDetail(skyDetailFor(shadowMapSize))
    const fog = this.atmosphere.horizon
    this.scene.background = fog.clone()
    this.scene.fog = new THREE.FogExp2(fog, this.look.fogDensity)
    this.scene.userData.grade = this.look.grade
    this.scene.environment = reflectionEnvironment(track.theme, this.palette, renderer)
    this.scene.environmentIntensity = this.look.environment
    this.atmosphere.onEnvironment = environment => {
      this.scene.environment = environment
    }
    this.scene.add(new THREE.HemisphereLight(this.palette.hemiSky, this.palette.hemiGround, this.look.hemisphere))
    const sunColor = new THREE.Color(this.palette.sun)
    // 낮은 해일수록 대기를 길게 지나 붉어진다.
    if (!this.look.sky.night) sunColor.setRGB(...sunlightColor(this.look.sky.elevation, this.look.sky.haze), THREE.LinearSRGBColorSpace).lerp(new THREE.Color(this.palette.sun), 0.55)
    this.sun = new THREE.DirectionalLight(sunColor, this.palette.sunIntensity * 1.5)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.sun.shadow.radius = 2
    const camera = this.sun.shadow.camera
    camera.left = camera.bottom = -SHADOW_REACH
    camera.right = camera.top = SHADOW_REACH
    camera.near = 1
    camera.far = 420
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.05
    this.scene.add(this.sun, this.sun.target)

    this.scene.add(this.atmosphere.dome)
    if (this.look.terrain.sea) this.scene.add(this.look.lava ? this.lava() : this.water())
    this.scene.add(this.ground())
    this.scene.add(this.roadsideLights())
    this.scene.add(grandstands(track, this.terrain, track.theme === 'neon-jetty'))

    // 본선과 지름길의 띠는 서로의 도로 안으로 들어가는 부분만 뺀다.
    const offMain = (x: number, z: number, y: number) => track.outsideMain(x, z, y)
    const offBranch = (x: number, z: number, y: number) => track.outsideShortcuts(x, z, y)
    const mainGaps = (lateral: number, margin = 0) => (track.shortcuts.length ? coveredRanges(track.samples, lateral, margin, offBranch) : [])
    const asphalt = roadMaterial(this.library, track.width, this.look.road, this.look.wetness)
    const road = new THREE.Mesh(
      strip(track, { from: -track.halfWidth, to: track.halfWidth, yFrom: 0.02, yTo: 0.02, uvLength: 24 }),
      asphalt,
    )
    road.receiveShadow = true
    this.scene.add(road)

    for (const { lipS } of track.jumps) {
      this.scene.add(...mainJumpRamp(this.library, track, lipS))
      this.scene.add(this.guideArrows(track.samples.filter(sample => sample.s > lipS - MAIN_JUMP_RAMP - 16 && sample.s < lipS - 3), track.width, 8, '#ff7a2f'))
    }

    // White edge lines just inside the kerbs.
    const lineMaterial = new THREE.MeshStandardMaterial({ color: '#e9edf5', roughness: 0.6 })
    for (const side of [-1, 1]) {
      this.scene.add(new THREE.Mesh(strip(track, {
        from: side * (track.halfWidth - 0.34),
        to: side * (track.halfWidth - 0.04),
        yFrom: 0.035,
        yTo: 0.035,
        omitRanges: [...mainGaps(side * (track.halfWidth - 0.04)), ...foldedRanges(track, side * (track.halfWidth - 0.19))],
      }), lineMaterial))
    }

    // Kerbs: alternating coral and off-white blocks, slightly raised.
    const red = new THREE.Color('#e8455f')
    const white = new THREE.Color('#eef1f6')
    // 색은 정점에서, 콘크리트 결과 깨진 자국은 텍스처에서 온다.
    const kerbMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.library.load('concrete-color#kerb', '#5a5a53', true), normalMap: this.library.load('concrete-normal#kerb', '#8080ff', false), roughness: 0.88, color: tintTo('#ffffff', 'concrete') })
    for (const texture of [kerbMaterial.map!, kerbMaterial.normalMap!]) texture.repeat.set(0.4, 2.4)
    for (const side of [-1, 1]) {
      const runoffColor = this.look.runoff ?? (track.theme === 'glacier-crown' ? '#7fabbc'
        : track.theme === 'canyon-switchback' ? '#bd8054'
          : track.theme === 'sunset-coast' ? '#baa27d'
            : track.theme === 'neon-jetty' ? '#293954' : '#78847a')
      const runoffMaterial = roadMaterial(this.library, track.width, runoffColor, this.look.wetness * 0.6, false)
      const runoffEdge = track.shortcuts.length
        ? trimmed(track.samples, side * (track.halfWidth + 1.3), side * (track.halfWidth + 4.2), 0, offBranch)
        : side * (track.halfWidth + 4.2)
      const runoff = new THREE.Mesh(
        strip(track, { from: side * (track.halfWidth + 1.3), to: runoffEdge, yFrom: 0.018, yTo: 0.018, uvLength: 14, omitRanges: mainGaps(side * (track.halfWidth + 1.3)) }),
        runoffMaterial
      )
      runoff.receiveShadow = true
      this.scene.add(runoff)
      const geometry = strip(track, {
        from: side * track.halfWidth,
        to: side * (track.halfWidth + 1.3),
        yFrom: 0.1,
        yTo: 0.1,
        color: (sample) => (Math.floor(sample.s / 4) % 2 ? white : red),
        omitRanges: [...mainGaps(side * (track.halfWidth + 0.65), 0.65), ...foldedRanges(track, side * (track.halfWidth + 0.65))],
      })
      const material = kerbMaterial
      const mesh = new THREE.Mesh(geometry, material)
      mesh.receiveShadow = true
      this.scene.add(mesh)
    }

    // Guard rails with a glowing top edge.
    const railColor = this.look.rail ?? (track.theme === 'neon-jetty' ? '#8d98ad' : '#b9bec4')
    const railMaterial = steelRail(this.library, railColor)
    const postMaterial = new THREE.MeshStandardMaterial({ color: '#6b7178', roughness: 0.6, metalness: 0.6 })
    const glowMaterial = new THREE.MeshBasicMaterial({ color: this.look.railGlow ?? '#38d6ff', toneMapped: false, side: THREE.DoubleSide })
    for (const side of [-1, 1]) {
      const offset = side * (track.halfWidth + GUARDRAIL_OFFSET)
      const omitRanges = [...mainGaps(offset, GUARDRAIL_OFFSET - 0.02), ...foldedRanges(track, offset)]
      this.scene.add(...guardRail(track, offset, side, { omitRanges }, railMaterial, postMaterial))
      this.scene.add(new THREE.Mesh(strip(track, { from: offset, to: offset, yFrom: 0.97, yTo: 1.03, uvLength: 6, omitRanges }), glowMaterial))
    }

    // 노면에 칠한 선은 멀리서 포장과 깊이가 구분되지 않아 사라지므로 카메라 쪽으로 당겨 그린다.
    const shortcutEdge = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 })
    // 지름길 포장은 본선 가장자리에서 잘라 아스팔트 두 장이 겹치지 않는다.
    for (const shortcut of track.shortcuts) {
      const raised = (shortcut.bridgeLift ?? 0) > 0
      const occlusionMaterials: THREE.Material[] = []
      const { samples } = shortcut
      const openPath = { samples, closed: false }
      // 점프 지름길은 점프대 끝과 착지대 사이에 길이 없다.
      const { jump } = shortcut
      const broken: [number, number][] = jump ? [[jump.takeoffS, jump.landS - (samples[1].s - samples[0].s)]] : []
      const branchHalfWidth = shortcut.width / 2
      const halves = samples.map(sample => sample.half ?? branchHalfWidth)
      const edgeAt = (side: number, offset: number) => halves.map(half => side * (half + offset))
      const branchMaterial = roadMaterial(this.library, shortcut.width, raised ? '#565d61' : '#4b5557', this.look.wetness)
      branchMaterial.polygonOffset = true
      branchMaterial.polygonOffsetFactor = -1
      branchMaterial.polygonOffsetUnits = -1
      if (raised) occlusionMaterials.push(branchMaterial)
      const outer = -shortcut.joinSide
      // 본선에서 먼 쪽 가장자리에서 시작해 본선 가장자리를 만날 때까지만 깐다. 0.3m는 틈이 보이지 않게 겹친다.
      const far = edgeAt(-outer, 0)
      const near = trimmed(samples, far, edgeAt(outer, 0), -0.3, offMain)
      const pavement = new THREE.Mesh(branchRoad(track, samples, outer > 0 ? far : near, outer > 0 ? near : far, shortcut.width, 0.03, broken), branchMaterial)
      pavement.renderOrder = 1
      pavement.receiveShadow = true
      this.scene.add(pavement)
      const shoulderMaterial = roadMaterial(this.library, shortcut.width, raised ? '#4a5157' : '#6d736f', this.look.wetness * 0.6, false)
      shoulderMaterial.side = THREE.DoubleSide
      if (raised) occlusionMaterials.push(shoulderMaterial)
      for (const side of [-1, 1]) {
        const inner = edgeAt(side, 0)
        const shoulder = new THREE.Mesh(strip(track, {
          ...openPath, from: inner, to: trimmed(samples, inner, edgeAt(side, GUARDRAIL_OFFSET + 0.25), 1.3, offMain), yFrom: 0.024, yTo: 0.024, uvLength: 14, omitRanges: broken,
        }), shoulderMaterial)
        shoulder.receiveShadow = true
        this.scene.add(shoulder)
      }
      if (raised) {
        const supportMaterial = new THREE.MeshStandardMaterial({ color: '#59616e', roughness: 0.86, metalness: 0.12 })
        occlusionMaterials.push(supportMaterial)
        for (let i = 18; i < shortcut.samples.length - 18; i += 26) {
          const sample = shortcut.samples[i]
          if ((sample.lift ?? 0) < 0.6) continue
          const height = Math.max(0.5, sample.y - 0.3)
          for (const side of [-1, 1]) {
            const x = sample.x + sample.rx * side * (branchHalfWidth + 2.7)
            const z = sample.z + sample.rz * side * (branchHalfWidth + 2.7)
            if (pierOverlapsDriveableRoad(track, x, z, height)) continue
            const pier = new THREE.Mesh(new THREE.BoxGeometry(0.95, height, 0.95), supportMaterial)
            pier.position.set(x, height / 2, z)
            pier.castShadow = true
            pier.receiveShadow = true
            this.scene.add(pier)
          }
        }
      }
      const branchEdgeMaterial = raised ? shortcutEdge.clone() : shortcutEdge
      const branchRailMaterial = raised ? steelRail(this.library, railColor) : railMaterial
      const branchPostMaterial = raised ? postMaterial.clone() : postMaterial
      const branchGlowMaterial = raised ? glowMaterial.clone() : glowMaterial
      if (raised) occlusionMaterials.push(branchEdgeMaterial, branchRailMaterial, branchPostMaterial, branchGlowMaterial)
      for (const side of [-1, 1]) {
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath,
          from: edgeAt(side, -0.65), to: edgeAt(side, -0.35),
          yFrom: 0.06, yTo: 0.06,
          omitRanges: [...broken, ...coveredRanges(samples, edgeAt(side, -0.65), 0.1, offMain)],
        }), branchEdgeMaterial))
        const offset = edgeAt(side, GUARDRAIL_OFFSET)
        const railGaps = [...broken, ...coveredRanges(samples, offset, GUARDRAIL_OFFSET - 0.02, offMain)]
        this.scene.add(...guardRail(track, offset, side, { ...openPath, omitRanges: railGaps }, branchRailMaterial, branchPostMaterial))
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath, from: offset, to: offset, yFrom: 0.97, yTo: 1.03, uvLength: 6, omitRanges: railGaps,
        }), branchGlowMaterial))
      }
      if (jump) {
        this.scene.add(...jumpRamps(this.library, shortcut, branchHalfWidth + GUARDRAIL_OFFSET + 0.25))
        this.scene.add(this.guideArrows(samples.filter(sample => sample.s > shortcut.clearFrom && sample.s < jump.takeoffS), shortcut.width, 9, '#ff7a2f'))
        this.scene.add(this.guideArrows(samples.filter(sample => sample.s > jump.landS + 4 && sample.s < shortcut.clearTo), shortcut.width, 24, '#39e6f2'))
      } else this.scene.add(this.guideArrows(samples.filter(sample => sample.s > shortcut.clearFrom && sample.s < shortcut.clearTo), shortcut.width, 24, '#39e6f2'))
      if (raised) this.overpassVisuals.push({ shortcut, materials: occlusionMaterials })
      this.scene.add(this.shortcutSign(shortcut))
    }

    this.startPoint = track.pointAt(0, 0)
    this.scene.add(this.guideArrows(track.samples, track.width, 72, '#f4f7fb'))
    this.scene.add(this.cornerChevrons())
    this.scene.add(this.brakeBoards())
    this.scene.add(this.startLine())
    this.scene.add(this.gantry())
    if (track.theme === 'sunset-coast') this.scene.add(this.coastPalms(), this.rocks(140, 4, 1.4), this.grass(5200, ['#8a8f4c', '#a89a5a', '#6f7a3e', '#c2ad6d']))
    if (track.theme === 'neon-jetty') this.scene.add(neonCity(track, this.terrain), this.pylons(), this.neonBillboards())
    if (track.theme === 'harbor-tech-loop') this.scene.add(this.harborLandmarks(), this.warehouses(), this.skyline(46, 16, 60), this.grass(2600, ['#6d7a40', '#87904f', '#a19a5e']))
    if (track.theme === 'canyon-switchback') this.scene.add(this.canyonLandmarks(), this.rocks(260, 5, 2), this.grass(2800, ['#b59a5e', '#9a8a52', '#c7ae74', '#8d7f4a']))
    if (track.theme === 'glacier-crown') this.scene.add(this.pines(460), this.rocks(200, 7, 3))
    if (track.theme === 'forest-hollow') this.scene.add(this.oaks(420), this.pines(190, false), this.rocks(90, 5, 1.2), this.grass(6200, ['#4f7a31', '#6c9440', '#86a84c', '#3f6a2c']))
    if (track.theme === 'volcano-caldera') this.scene.add(this.volcanoes(), this.rocks(330, 5, 2.4), this.lavaPools(150))
    this.updateSun(0, 0)
    this.scene.traverse(object => {
      if (object === this.sun || object === this.sun.target) return
      object.updateMatrix()
      object.matrixAutoUpdate = false
    })
  }

  get start(): { x: number; z: number; yaw: number } {
    return this.startPoint
  }

  /**
   * 이 월드가 만든 GPU 리소스를 해제한다. 차량은 먼저 다른 씬으로 옮겨야 한다.
   * 반사 환경맵은 코스별로 캐시해 다시 쓰므로 해제하지 않는다.
   */
  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    this.scene.traverse(object => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
      const { geometry, material } = object as THREE.Mesh
      if (geometry) geometries.add(geometry)
      for (const m of Array.isArray(material) ? material : material ? [material] : []) {
        materials.add(m)
        for (const value of Object.values(m)) if (value instanceof THREE.Texture && value !== this.scene.environment) textures.add(value)
      }
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    for (const texture of textures) texture.dispose()
    this.library.dispose()
    this.atmosphere.dispose()
    this.sun.dispose()
    this.scene.clear()
  }

  get dust(): DustLook {
    return this.look.dust
  }

  setQuality(shadowMapSize: number): void {
    const shadow = this.sun.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.atmosphere.setDetail(skyDetailFor(shadowMapSize))
    this.library.setAnisotropy(anisotropyFor(shadowMapSize))
    // Shadow support is compiled into shaders: recompile after toggling shadows at runtime.
    this.scene.traverse(object => {
      const material = (object as THREE.Mesh).material
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true
    })
  }

  /** Fades an elevated shortcut only when the camera's centre sightline crosses its deck. */
  updateOverpassOcclusion(camera: THREE.Camera, activePathId: string | null, enabled = true): void {
    let occludedGroup = -1
    if (enabled && this.overpassVisuals.length > 0) {
      const direction = camera.getWorldDirection(this.overpassDirection)
      const origin = camera.position
      for (let groupIndex = 0; groupIndex < this.overpassVisuals.length; groupIndex += 1) {
        const { shortcut } = this.overpassVisuals[groupIndex]
        if (shortcut.id === activePathId) continue
        const lateralLimit = shortcut.width / 2 + GUARDRAIL_OFFSET
        const lateralLimitSquared = lateralLimit * lateralLimit
        for (let sampleIndex = 0; sampleIndex < shortcut.samples.length; sampleIndex += 1) {
          const sample = shortcut.samples[sampleIndex]
          if ((sample.lift ?? 0) < 1.2) continue
          const vx = sample.x - origin.x
          const vy = sample.y + 0.035 - origin.y
          const vz = sample.z - origin.z
          const along = vx * direction.x + vy * direction.y + vz * direction.z
          if (along < 0.5 || along > 22) continue
          const dx = vx - direction.x * along
          const dy = vy - direction.y * along
          const dz = vz - direction.z * along
          if (dx * dx + dz * dz > lateralLimitSquared || Math.abs(dy) > 0.8) continue
          occludedGroup = groupIndex
          break
        }
        if (occludedGroup >= 0) break
      }
    }

    for (let groupIndex = 0; groupIndex < this.overpassVisuals.length; groupIndex += 1) {
      const faded = groupIndex === occludedGroup
      const opacity = faded ? 0.28 : 1
      for (const material of this.overpassVisuals[groupIndex].materials) {
        if (material.transparent === faded && material.opacity === opacity) continue
        material.transparent = faded
        material.opacity = opacity
        material.depthWrite = !faded
        material.needsUpdate = true
      }
    }
  }

  /** Keeps the shadow frustum around the car; the sun itself never moves in the sky. */
  updateSun(x: number, z: number, yaw?: number): void {
    // 뒤쪽보다 앞쪽이 많이 보이므로 그림자 영역을 진행 방향으로 밀어 둔다.
    if (yaw !== undefined) {
      x += Math.sin(yaw) * SHADOW_REACH * 0.62
      z += Math.cos(yaw) * SHADOW_REACH * 0.62
    }
    // 그림자 텍셀 단위로 움직여야 달릴 때 경계가 떨리지 않는다.
    const texel = (SHADOW_REACH * 2) / this.sun.shadow.mapSize.x * 16
    x = Math.round(x / texel) * texel
    z = Math.round(z / texel) * texel
    const y = Math.round(this.terrain.heightAt(x, z) / texel) * texel
    this.sun.target.position.set(x, y, z)
    this.sun.position.copy(this.sun.target.position).add(this.sunOffset)
    this.sun.target.updateMatrixWorld()
    this.atmosphere.update()
    const seconds = performance.now() / 1000
    animateNeonCity(seconds)
    this.waves.forEach((wave, index) => wave.offset.set(seconds * (0.006 + index * 0.003), seconds * 0.009))
  }

  /** 연출 카메라가 땅속에 묻히지 않게 하는 지면 높이. */
  groundHeight(x: number, z: number): number {
    return this.terrain.heightAt(x, z)
  }

  /** 지면 높이에 맞춘 소품 기준점. 도로 높이를 쓰면 비탈에서 소품이 공중에 뜬다. */
  private groundAt(s: number, lateral: number): { x: number; z: number; y: number; yaw: number } {
    const point = this.track.pointAt(s, lateral)
    return { x: point.x, z: point.z, yaw: point.yaw, y: this.terrain.heightAt(point.x, point.z) }
  }

  /** Repeated roadside lights add close-range detail while two instanced meshes keep draw calls low. */
  private roadsideLights(): THREE.Group {
    const group = new THREE.Group()
    const stride = Math.max(1, Math.round(54 / (this.track.length / this.track.samples.length)))
    const placements: { x: number; y: number; z: number }[] = []
    for (let i = 0; i < this.track.samples.length; i += stride) {
      const sample = this.track.samples[i]
      for (const side of [-1, 1]) {
        const lateral = side * (this.track.halfWidth + 7.2)
        const x = sample.x + sample.rx * lateral
        const z = sample.z + sample.rz * lateral
        // 코스가 꺾여 돌아오는 곳에서는 길 옆이 다른 구간의 도로일 수 있다.
        if (this.track.overRoad(x, z, GUARDRAIL_OFFSET + 0.6)) continue
        placements.push({ x, y: sample.y, z })
      }
    }
    const poleMaterial = new THREE.MeshStandardMaterial({ color: '#27313c', roughness: 0.68, metalness: 0.28 })
    const glowColor = this.look.lamp ?? (this.track.theme === 'neon-jetty' ? '#43dfff'
      : this.track.theme === 'glacier-crown' ? '#d4f6ff'
        : this.track.theme === 'sunset-coast' ? '#ffb47c' : '#ffd47e')
    const glowMaterial = new THREE.MeshBasicMaterial({ color: glowColor, toneMapped: false })
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.22, 5.4, 6), poleMaterial, placements.length)
    const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.28, 0.62), glowMaterial, placements.length)
    const transform = new THREE.Object3D()
    for (let i = 0; i < placements.length; i += 1) {
      const point = placements[i]
      transform.position.set(point.x, point.y + 2.7, point.z)
      transform.updateMatrix()
      poles.setMatrixAt(i, transform.matrix)
      transform.position.set(point.x, point.y + 5.35, point.z)
      transform.updateMatrix()
      lamps.setMatrixAt(i, transform.matrix)
    }
    poles.instanceMatrix.needsUpdate = true
    lamps.instanceMatrix.needsUpdate = true
    poles.castShadow = lamps.castShadow = false
    poles.receiveShadow = lamps.receiveShadow = false
    group.add(poles, lamps)
    return group
  }

  /** 도로 높이를 따라 이어지는 지형 메시. */
  private ground(): THREE.Mesh {
    const { xs, zs, heights, clearances } = this.terrain
    const width = xs.length
    const positions = new Float32Array(width * zs.length * 3)
    const uvs = new Float32Array(width * zs.length * 2)
    const scale = this.look.ground.baseScale
    for (let iz = 0; iz < zs.length; iz += 1) {
      for (let ix = 0; ix < width; ix += 1) {
        const index = iz * width + ix
        positions.set([xs[ix], heights[index], zs[iz]], index * 3)
        uvs.set([xs[ix] / scale, zs[iz] / scale], index * 2)
      }
    }
    const indices = new Uint32Array((width - 1) * (zs.length - 1) * 6)
    let cursor = 0
    for (let iz = 0; iz < zs.length - 1; iz += 1) {
      for (let ix = 0; ix < width - 1; ix += 1) {
        const a = iz * width + ix
        indices.set([a, a + width, a + 1, a + 1, a + width, a + width + 1], cursor)
        cursor += 6
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setAttribute('clearance', new THREE.BufferAttribute(clearances, 1))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, groundMaterial(this.library, this.look.ground))
    mesh.receiveShadow = true
    // 화면을 넓게 덮으므로 도로와 소품을 먼저 그린 뒤 남은 픽셀만 칠한다.
    mesh.renderOrder = 2
    return mesh
  }

  /** 하늘을 비추며 물결이 흐르는 바다. */
  private water(): THREE.Mesh {
    const normalMap = waveNormalTexture()
    normalMap.repeat.set(150, 150)
    this.waves.push(normalMap)
    const night = this.track.theme === 'neon-jetty'
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: night ? '#0b1626' : this.track.theme === 'sunset-coast' ? '#1d5262' : '#234d57', normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.16, metalness: 0.05, envMapIntensity: 1.5 }),
    )
    water.position.y = SEA_LEVEL
    return water
  }

  private lavaMaterial(repeat: number): THREE.MeshBasicMaterial {
    const map = lavaTexture()
    map.repeat.set(repeat, repeat)
    this.waves.push(map)
    // 멀리서도 빛나 보이게 안개를 받지 않는다.
    return new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.6, 1.25, 1.1), toneMapped: false, fog: false })
  }

  /** 굳은 껍질 사이로 붉게 빛나며 천천히 흐르는 용암 바다. */
  private lava(): THREE.Mesh {
    const lava = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), this.lavaMaterial(44))
    lava.position.y = SEA_LEVEL
    return lava
  }

  /** 길에서 떨어진 땅에 고인 용암. 가장자리에 굳은 바위를 두른다. */
  private lavaPools(count: number): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(count)
    const spots = scatter(this.terrain, Math.round(count * this.spread), 16, 120, random, (x, _y, z) => slopeAt(this.terrain, x, z) < 0.3)
    const pools = spots.flatMap(spot => {
      const radius = Math.min(this.terrain.clearanceAt(spot.x, spot.z) - 9, 3 + spot.scale * 7)
      return radius < 2 ? [] : [{ ...spot, radius }]
    })
    const pool = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2)
    group.add(instances(pool, this.lavaMaterial(1), pools.map(spot => placed(spot.x, spot.y + 0.35 + spot.radius * 0.06, spot.z, spot.yaw, spot.radius)), false))
    const { ground } = this.look
    const rim = rockMaterial(this.library, ground.rock, ground.rockColor, ground.rockScale * 0.4, 0)
    group.add(instances(boulderGeometry(2, 0.9), rim, pools.flatMap(spot => Array.from({ length: 11 }, (_, i) => {
      const angle = i / 11 * Math.PI * 2 + random() * 0.3
      const size = 0.5 + spot.radius * (0.05 + random() * 0.07)
      return placed(spot.x + Math.cos(angle) * spot.radius, spot.y, spot.z + Math.sin(angle) * spot.radius, angle, size * 1.3, size, size)
    })), true))
    return group
  }

  /** 지평선의 화산. 분화구와 흘러내리는 용암이 빛난다. */
  private volcanoes(): THREE.Group {
    const group = new THREE.Group()
    const { ground } = this.look
    const material = rockMaterial(this.library, ground.rock, ground.rockColor, ground.rockScale * 2, 0.3)
    const glow = this.lavaMaterial(3)
    const random = seededRandom(77)
    for (const [angle, distance, height] of [[SUN_AZIMUTH + 2.5, 740, 290], [SUN_AZIMUTH - 2.2, 780, 230], [SUN_AZIMUTH + 1.2, 800, 250]]) {
      const cone = new THREE.CylinderGeometry(height * 0.2, height * 1.35, height, 40, 10, true)
      const p = cone.getAttribute('position')
      for (let i = 0; i < p.count; i += 1) {
        const v = p.getY(i) / height + 0.5
        // 아래로 갈수록 넓게 퍼지고, 능선을 따라 골이 진다.
        const turn = Math.atan2(p.getZ(i), p.getX(i))
        const ridge = (1 + 0.1 * Math.sin(turn * 7 + height) + 0.05 * Math.sin(turn * 17)) * (1 - 0.34 * Math.sin(v * Math.PI))
        p.setXYZ(i, p.getX(i) * ridge, p.getY(i), p.getZ(i) * ridge)
      }
      cone.computeVertexNormals()
      const mountain = new THREE.Mesh(cone, material)
      const [x, z] = [Math.cos(angle) * distance, Math.sin(angle) * distance]
      mountain.position.set(x, height / 2 - 12, z)
      const crater = new THREE.Mesh(new THREE.CircleGeometry(height * 0.2, 32).rotateX(-Math.PI / 2), glow)
      crater.position.set(x, height - 16, z)
      group.add(mountain, crater)
      // 코스 쪽으로 흘러내리는 용암 줄기.
      for (let k = -1; k <= 1; k += 1) {
        const facing = angle + Math.PI + k * 0.34 + (random() - 0.5) * 0.15
        const points: number[] = []
        const indices: number[] = []
        const uvs: number[] = []
        const reach = 0.42 + random() * 0.35
        for (let i = 0; i <= 16; i += 1) {
          const v = 1 - i / 16 * reach
          const radius = (height * 0.2 + height * 1.15 * (1 - v)) * 1.13 * (1 - 0.3 * Math.sin(v * Math.PI)) + 2
          const wide = (0.035 + 0.02 * Math.sin(i * 1.7 + k)) * (1 - i / 22)
          for (const side of [-1, 1]) {
            const at = facing + Math.sin(i * 0.8 + k) * 0.05 + side * wide
            points.push(x + Math.cos(at) * radius, v * height - 11, z + Math.sin(at) * radius)
            uvs.push((side + 1) * 0.1, i * 0.09)
          }
          if (i > 0) indices.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1)
        }
        const flow = new THREE.BufferGeometry()
        flow.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
        flow.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
        flow.setIndex(indices)
        const stream = glow.clone()
        stream.side = THREE.DoubleSide
        group.add(new THREE.Mesh(flow, stream))
      }
    }
    return group
  }

  /** 잎이 둥글게 우거진 활엽수 숲. */
  private oaks(count: number): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(count)
    const { trunk, leaves, leafMaterial } = oakGeometry(random)
    const spots = scatter(this.terrain, Math.round(count * this.spread), 12, 130, random, (x, y, z) => y < 80 && fbm(x * 0.02 + 3, z * 0.02, 3) > 0.42 && slopeAt(this.terrain, x, z) < 0.7)
    const matrices = spots.map(spot => placed(spot.x, spot.y - 0.3, spot.z, spot.yaw, 0.75 + spot.scale * 0.8, 0.8 + spot.roll * 0.7))
    const tones = spots.map(spot => new THREE.Color().setHSL(0.24 + spot.roll * 0.07, 0.25 + spot.scale * 0.2, 0.78))
    group.add(instances(trunk, new THREE.MeshStandardMaterial({ color: '#5f4631', roughness: 0.96 }), matrices, true), instances(leaves, leafMaterial, matrices, true, tones))
    return group
  }

  /** 도로에서 떨어진 땅에 자연스럽게 흩어 놓은 바위. */
  private rocks(count: number, near: number, size: number): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(count)
    const { ground } = this.look
    const material = rockMaterial(this.library, ground.rock, ground.rockColor, ground.rockScale * 0.45, ground.strata, this.track.theme === 'glacier-crown' ? 1 : 0)
    const spots = scatter(this.terrain, Math.round(count * this.spread), near + 4, 95, random)
    for (let shape = 0; shape < 3; shape += 1) {
      const matrices = spots.filter((_, i) => i % 3 === shape).map(spot => {
        // 도로에 가까운 바위는 작게 둬서 시야를 가리지 않는다.
        const room = Math.min(1, this.terrain.clearanceAt(spot.x, spot.z) / 40)
        const scale = 0.35 + spot.scale ** 3 * size * 2.6 * room
        return placed(spot.x, spot.y - scale * 0.12, spot.z, spot.yaw, scale * (1 + spot.roll * 0.5), scale, scale)
      })
      group.add(instances(boulderGeometry(shape + 1, 0.8), material, matrices, true))
    }
    return group
  }

  private grass(count: number, tones: string[]): THREE.InstancedMesh {
    const random = seededRandom(count + 1)
    const { geometry, material } = grassTuft(tones, random)
    const spots = scatter(this.terrain, Math.round(count * this.spread), 4.6, 34, random, (x, _y, z) => fbm(x * 0.06, z * 0.06, 2) > 0.47 && slopeAt(this.terrain, x, z) < 0.6)
    const mesh = instances(geometry, material, spots.map(spot => {
      const scale = 0.7 + spot.scale * 0.9
      return placed(spot.x, spot.y - 0.04, spot.z, spot.yaw, scale, scale * (0.7 + spot.roll * 0.6), scale)
    }), false)
    mesh.receiveShadow = true
    return mesh
  }

  private guideArrows(samples: readonly TrackSample[], width: number, spacing: number, color: string): THREE.Group {
    const group = new THREE.Group()
    const shape = new THREE.Shape()
    const arrowWidth = Math.min(1.2, width * 0.14)
    const arrowLength = Math.min(1.8, arrowWidth * 1.55)
    shape.moveTo(-arrowWidth / 2, arrowLength / 2)
    shape.lineTo(-arrowWidth / 2 + 0.2, arrowLength / 2)
    shape.lineTo(0, -arrowLength / 2 + 0.2)
    shape.lineTo(arrowWidth / 2 - 0.2, arrowLength / 2)
    shape.lineTo(arrowWidth / 2, arrowLength / 2)
    shape.lineTo(0, -arrowLength / 2)
    shape.closePath()
    const geometry = new THREE.ShapeGeometry(shape)
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 })
    const lastS = samples[samples.length - 1]?.s ?? 0
    let nextS = (samples[0]?.s ?? 0) + spacing * 0.5
    const right = new THREE.Vector3()
    const back = new THREE.Vector3()
    const up = new THREE.Vector3()
    for (const sample of samples) {
      if (sample.s + 1e-3 < nextS || sample.s > lastS - Math.min(5, spacing * 0.2)) continue
      const arrow = new THREE.Mesh(geometry, material)
      arrow.position.set(sample.x, sample.y + 0.085, sample.z)
      // 경사까지 반영해 노면에 그대로 눕힌다. 화살촉은 모양의 아래쪽(-Y)이므로 그쪽이 진행 방향이다.
      back.set(-sample.tx, -sample.grade, -sample.tz).normalize()
      right.set(-sample.rx, 0, -sample.rz)
      up.crossVectors(right, back)
      arrow.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, back, up))
      arrow.renderOrder = 3
      group.add(arrow)
      nextS += spacing
    }
    return group
  }

  private cornerChevrons(): THREE.Group {
    const group = new THREE.Group()
    const frame = new THREE.MeshStandardMaterial({ color: '#101923', roughness: 0.58, metalness: 0.25 })
    const spacing = 31
    let lastSignS = -spacing
    for (let i = 5; i < this.track.samples.length - 5; i += 5) {
      const previous = this.track.samples[i - 4]
      const next = this.track.samples[i + 4]
      const cross = previous.tx * next.tz - previous.tz * next.tx
      const dot = previous.tx * next.tx + previous.tz * next.tz
      const turn = Math.atan2(cross, dot)
      const sample = this.track.samples[i]
      if (Math.abs(turn) < 0.18 || sample.s - lastSignS < spacing) continue
      const side = Math.sign(turn) || 1
      const signX = sample.x + sample.rx * side * (this.track.halfWidth + 3.4)
      const signZ = sample.z + sample.rz * side * (this.track.halfWidth + 3.4)
      if (this.track.overRoad(signX, signZ, GUARDRAIL_OFFSET + 0.6)) continue
      const sign = new THREE.Group()
      sign.position.set(signX, sample.y, signZ)
      // 앞면(+Z)이 다가오는 운전자를 향하도록 진행 방향의 반대로 돌린다.
      sign.rotation.y = Math.atan2(sample.tx, sample.tz) + Math.PI
      const board = new THREE.Mesh(new THREE.BoxGeometry(4.1, 1.35, 0.24), frame)
      board.position.y = 2.25
      board.castShadow = true
      sign.add(board)
      const canvas = document.createElement('canvas')
      canvas.width = 384
      canvas.height = 128
      const context = canvas.getContext('2d')!
      context.strokeStyle = '#d9ff63'
      context.lineWidth = 16
      context.lineCap = 'square'
      context.lineJoin = 'miter'
      for (let arrow = 0; arrow < 3; arrow += 1) {
        const centerX = 76 + arrow * 116
        const direction = side > 0 ? 1 : -1
        context.beginPath()
        context.moveTo(centerX - direction * 22, 24)
        context.lineTo(centerX + direction * 22, 64)
        context.lineTo(centerX - direction * 22, 104)
        context.stroke()
      }
      const decal = new THREE.CanvasTexture(canvas)
      decal.colorSpace = THREE.SRGBColorSpace
      const face = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.05), new THREE.MeshBasicMaterial({ map: decal, transparent: true, side: THREE.DoubleSide, toneMapped: false }))
      face.position.set(0, 2.25, 0.135)
      sign.add(face)
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.3, 0.22), frame)
      post.position.set(0, 1.1, 0)
      sign.add(post)
      group.add(sign)
      lastSignS = sample.s
    }
    return group
  }

  /** 급코너 100m, 50m 앞의 제동 거리 표지. */
  private brakeBoards(): THREE.Group {
    const group = new THREE.Group()
    const frame = new THREE.MeshStandardMaterial({ color: '#101923', roughness: 0.58, metalness: 0.25 })
    const lateral = this.track.halfWidth + 3.4
    const spots = new CornerMap(this.track).brakeMarkers().flatMap(marker => {
      // 바깥쪽에 지름길이나 다른 구간이 있으면 안쪽에 세운다.
      for (const side of [marker.side, -marker.side]) {
        const point = this.track.pointAt(marker.s, side * lateral)
        if (!this.track.overRoad(point.x, point.z, GUARDRAIL_OFFSET + 0.6)) return [{ ...point, distance: marker.distance }]
      }
      return []
    })
    for (const distance of [100, 50]) {
      const places = spots.filter(spot => spot.distance === distance)
      if (!places.length) continue
      const canvas = document.createElement('canvas')
      canvas.width = 256
      canvas.height = 192
      const context = canvas.getContext('2d')!
      context.fillStyle = distance === 50 ? '#e0322f' : '#f4f1e6'
      context.fillRect(0, 0, 256, 192)
      context.fillStyle = distance === 50 ? '#ffffff' : '#14181e'
      context.font = '800 128px Arial, sans-serif'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(String(distance), 128, 104, 232)
      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      const parts = [
        { geometry: new THREE.BoxGeometry(2.2, 1.7, 0.16), material: frame, y: 2.3, z: 0 },
        { geometry: new THREE.PlaneGeometry(2, 1.5), material: new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }), y: 2.3, z: 0.1 },
        { geometry: new THREE.BoxGeometry(0.18, 1.9, 0.14), material: frame, y: 0.6, z: 0 },
      ]
      const transform = new THREE.Object3D()
      for (const { geometry, material, y, z } of parts) {
        geometry.translate(0, y, z)
        const mesh = new THREE.InstancedMesh(geometry, material, places.length)
        places.forEach((place, i) => {
          transform.position.set(place.x, place.y, place.z)
          // 앞면(+Z)이 다가오는 운전자를 향한다.
          transform.rotation.y = place.yaw + Math.PI
          transform.updateMatrix()
          mesh.setMatrixAt(i, transform.matrix)
        })
        group.add(mesh)
      }
    }
    return group
  }

  private shortcutSign(shortcut: TrackShortcut): THREE.Group {
    const group = new THREE.Group()
    // 본선에서 벌어진 뒤에 세워야 기둥이 본선 위에 서지 않는다.
    const sample = shortcut.samples.find(item => item.s > shortcut.clearFrom + 6) ?? shortcut.samples[0]
    const span = (sample.half ?? shortcut.width / 2) + 1.1
    group.position.set(sample.x, sample.y, sample.z)
    // 글자가 좌우로 뒤집히지 않도록 앞면을 진입하는 운전자 쪽으로 돌린다.
    group.rotation.y = Math.atan2(sample.tx, sample.tz) + Math.PI
    const frame = new THREE.MeshStandardMaterial({ color: '#102337', roughness: 0.48, metalness: 0.4 })
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.5, 0.32), frame)
      post.position.set(side * span, 1.75, 0)
      post.castShadow = true
      group.add(post)
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.35, 0.32, 0.48), frame)
    beam.position.y = 3.35
    beam.castShadow = true
    group.add(beam)
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(16, span * 2), 1.45),
      new THREE.MeshBasicMaterial({ map: shortcutTexture(shortcut.name, shortcut.jump !== null), side: THREE.DoubleSide, toneMapped: false }),
    )
    board.position.set(0, 2.55, 0.28)
    group.add(board)
    return group
  }

  private startLine(): THREE.Group {
    const group = new THREE.Group()
    const { track } = this
    const { x, z, yaw } = this.startPoint
    const reach = 1.4
    // 평평한 판은 경사와 커브에서 한쪽이 노면에 묻히므로, 격자점마다 그 자리의 노면 높이에 맞춘다.
    const geometry = new THREE.PlaneGeometry(track.width, reach * 2, 32, 6)
    const position = geometry.attributes.position
    for (let i = 0; i < position.count; i += 1) {
      const lateral = -position.getX(i)
      const along = position.getY(i)
      const px = x + Math.cos(yaw) * lateral + Math.sin(yaw) * along
      const pz = z - Math.sin(yaw) * lateral + Math.cos(yaw) * along
      position.setXYZ(i, px, track.nearest(px, pz, track.id).y + 0.045, pz)
    }
    geometry.computeVertexNormals()
    const line = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 }),
    )
    line.renderOrder = 2
    line.receiveShadow = true
    group.add(line)
    return group
  }

  private gantry(): THREE.Group {
    const group = new THREE.Group()
    group.position.set(this.startPoint.x, this.startPoint.y, this.startPoint.z)
    group.rotation.y = this.startPoint.yaw
    const frame = new THREE.MeshStandardMaterial({ color: '#161b2a', roughness: 0.5, metalness: 0.5 })
    const span = this.track.halfWidth + 2.6
    for (const side of [-1, 1]) {
      // 출발선 옆이 급커브 안쪽이면 기둥이 다른 구간의 도로 위에 서게 되므로 반대쪽 기둥만으로 받친다.
      const foot = this.track.pointAt(0, side * span)
      if (this.track.overRoad(foot.x, foot.z, 0.6)) continue
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7.4, 0.7), frame)
      post.position.set(side * span, 3.7, 0)
      post.castShadow = true
      group.add(post)
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.6, 0.22), new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false }))
      light.position.set(side * (span - 0.45), 3.4, 0.38)
      group.add(light)
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.7, 0.55, 0.8), frame)
    beam.position.set(0, 7.3, 0)
    beam.castShadow = true
    group.add(beam)
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(15, span * 1.5), 2.5),
      new THREE.MeshStandardMaterial({ map: bannerTexture(), roughness: 0.8, emissive: '#1a2233', emissiveIntensity: 0.35 }),
    )
    // 단면 평면이므로 출발선으로 다가오는 운전자를 향하게 한다.
    banner.position.set(0, 5.7, -0.05)
    banner.rotation.y = Math.PI
    group.add(banner)
    return group
  }

  private coastPalms(): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(31)
    const { trunk, leaves, leafMaterial } = palmGeometry(random)
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#86694f', roughness: 0.95 })
    const spots = scatter(this.terrain, Math.round(190 * this.spread), 11, 75, random, (x, y, z) => y < 34 && fbm(x * 0.025, z * 0.025, 2) > 0.44 && slopeAt(this.terrain, x, z) < 0.5)
    const matrices = spots.map(spot => placed(spot.x, spot.y - 0.2, spot.z, spot.yaw, 0.8 + spot.scale * 0.65))
    group.add(instances(trunk, trunkMaterial, matrices, true), instances(leaves, leafMaterial, matrices, true))
    return group
  }

  private pines(count: number, snow = true): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(count)
    const { trunk, leaves, leafMaterial } = pineGeometry(random, snow)
    const spots = scatter(this.terrain, Math.round(count * this.spread), 11, 150, random, (x, y, z) => y < 75 && fbm(x * 0.02 + 9, z * 0.02, 3) > 0.47 && slopeAt(this.terrain, x, z) < 0.75)
    const matrices = spots.map(spot => placed(spot.x, spot.y - 0.25, spot.z, spot.yaw, 0.65 + spot.scale * 0.85))
    group.add(instances(trunk, new THREE.MeshStandardMaterial({ color: '#4a3b30', roughness: 0.96 }), matrices, true), instances(leaves, leafMaterial, matrices, true))
    return group
  }

  /** 창문이 있는 건물 숲. 서로 겹치지 않는 자리만 쓴다. */
  private skyline(base: number, low: number, high: number): THREE.Group {
    const count = Math.round(base * this.spread)
    const group = new THREE.Group()
    const random = seededRandom(count)
    const spots: (Spot & { width: number; depth: number; height: number })[] = []
    for (const spot of scatter(this.terrain, count * 3, 130, 300, random)) {
      if (spots.length >= count) break
      const clearance = this.terrain.clearanceAt(spot.x, spot.z)
      const width = 11 + random() * 13
      const depth = 11 + random() * 13
      if (clearance < Math.hypot(width, depth) / 2 + 9) continue
      if (spots.some(other => Math.hypot(other.x - spot.x, other.z - spot.z) < (Math.hypot(width, depth) + Math.hypot(other.width, other.depth)) / 2 + 2)) continue
      // 도로 가까이는 낮은 건물, 뒤로 갈수록 고층이 되도록 한다.
      const height = low + (high - low) * random() ** 1.7 * (0.35 + 0.65 * Math.min(1, clearance / 150))
      spots.push({ ...spot, width, depth, height, yaw: Math.round(random() * 3) * 0.12 })
    }
    const walls = ['#9a9c9c', '#a8a294', '#7f8b94', '#8d8378']
    const bodies: THREE.Matrix4[] = []
    const colors: THREE.Color[] = []
    const roofs: THREE.Matrix4[] = []
    const skirt = 6
    for (const spot of spots) {
      const color = new THREE.Color(walls[Math.floor(random() * walls.length)])
      const add = (height: number, inset: number) => {
        bodies.push(placed(spot.x, spot.y - skirt + (height + skirt) / 2, spot.z, spot.yaw, spot.width * inset, height + skirt, spot.depth * inset))
        colors.push(color)
      }
      add(spot.height * (spot.height > 45 ? 0.72 : 1), 1)
      if (spot.height > 45) add(spot.height, 0.7)
      const top = spot.y + spot.height
      roofs.push(placed(spot.x + 1.2, top + 0.9, spot.z - 0.8, spot.yaw, 3.4, 1.8, 2.6))
      if (spot.height > 60) roofs.push(placed(spot.x, top + 5, spot.z, 0, 0.3, 10, 0.3))
    }
    group.add(instances(new THREE.BoxGeometry(1, 1, 1), facadeMaterial({ lit: 0, glow: 0 }), bodies, true, colors))
    group.add(instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#4d545c', roughness: 0.8, metalness: 0.2 }), roofs, false))
    return group
  }

  /** 박공지붕 창고와 저장 탱크. */
  private warehouses(): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(404)
    const shape = new THREE.Shape([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.28], [0, 0.5], [-0.5, 0.28]].map(([x, y]) => new THREE.Vector2(x, y)))
    const shed = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5)
    const tank = new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
    const sheds: THREE.Matrix4[] = []
    const colors: THREE.Color[] = []
    const tanks: THREE.Matrix4[] = []
    const used: { x: number; z: number; r: number }[] = []
    for (const spot of scatter(this.terrain, Math.round(260 * this.spread), 30, 150, random)) {
      const isTank = random() < 0.28
      const width = isTank ? 13 + random() * 8 : 20 + random() * 10
      const depth = isTank ? width : 30 + random() * 26
      const radius = Math.hypot(width, depth) / 2
      if (this.terrain.clearanceAt(spot.x, spot.z) < radius + 9 || used.some(other => Math.hypot(other.x - spot.x, other.z - spot.z) < other.r + radius + 3)) continue
      used.push({ x: spot.x, z: spot.z, r: radius })
      const height = isTank ? 9 + random() * 6 : 11 + random() * 6
      if (isTank) tanks.push(placed(spot.x, spot.y + height / 2 - 1.5, spot.z, 0, width, height + 3, width))
      else {
        sheds.push(placed(spot.x, spot.y - 4 + (height + 4) / 2, spot.z, Math.round(random() * 4) * 0.4, width, height + 4, depth))
        colors.push(new THREE.Color(['#8f9aa0', '#5f7f8d', '#a08a72', '#9c5b4a', '#b4b3a8'][Math.floor(random() * 5)]))
      }
      if (used.length >= 34 * this.spread) break
    }
    group.add(instances(shed, facadeMaterial({ lit: 0, glow: 0, industrial: true }), sheds, true, colors))
    group.add(instances(tank, new THREE.MeshStandardMaterial({ color: '#d3d6d4', roughness: 0.5, metalness: 0.35 }), tanks, true))
    return group
  }

  /** Road-facing neon wayfinding panels make the night-city circuit feel inhabited. */
  private neonBillboards(): THREE.Group {
    const group = new THREE.Group()
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 160
    const g = canvas.getContext('2d')!
    g.fillStyle = '#071322'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.strokeStyle = '#27ddff'
    g.lineWidth = 8
    g.strokeRect(8, 8, canvas.width - 16, canvas.height - 16)
    g.fillStyle = '#f3f7ff'
    g.font = '700 48px sans-serif'
    g.textAlign = 'center'
    g.fillText('NEON JETTY', 256, 76)
    g.fillStyle = '#ff4fc8'
    g.font = '600 23px sans-serif'
    g.fillText('NIGHT GRID  /  CITY CIRCUIT', 256, 122)
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    const panelMaterial = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, side: THREE.DoubleSide })
    const frameMaterial = new THREE.MeshStandardMaterial({ color: '#18263b', roughness: 0.5, metalness: 0.45 })
    const cyan = new THREE.MeshBasicMaterial({ color: '#28e3ff', toneMapped: false })
    const magenta = new THREE.MeshBasicMaterial({ color: '#ff4fc8', toneMapped: false })

    let index = 0
    for (let s = 64; s < this.track.length; s += 168, index += 1) {
      const side = index % 2 === 0 ? 1 : -1
      const anchor = this.groundAt(s, side * (this.track.halfWidth + 16))
      if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 13) continue
      const sign = new THREE.Group()
      sign.position.set(anchor.x, anchor.y, anchor.z)
      sign.rotation.y = anchor.yaw + Math.PI
      for (const x of [-4.1, 4.1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 5.8, 0.34), frameMaterial)
        post.position.set(x, 2.9, 0)
        sign.add(post)
      }
      const frame = new THREE.Mesh(new THREE.BoxGeometry(8.7, 2.5, 0.32), frameMaterial)
      frame.position.set(0, 6.1, 0)
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(8.25, 2.05), panelMaterial)
      panel.position.set(0, 6.1, 0.18)
      const top = new THREE.Mesh(new THREE.BoxGeometry(8.55, 0.08, 0.36), cyan)
      top.position.set(0, 7.36, 0)
      const bottom = new THREE.Mesh(new THREE.BoxGeometry(8.55, 0.08, 0.36), magenta)
      bottom.position.set(0, 4.84, 0)
      sign.add(frame, panel, top, bottom)
      group.add(sign)
    }
    return group
  }

  private canyonLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const random = seededRandom(12)
    const { ground } = this.look
    const material = rockMaterial(this.library, ground.rock, ground.rockColor, ground.rockScale * 0.8, 1)
    const spots = scatter(this.terrain, Math.round(54 * this.spread), 26, 190, random)
    for (let shape = 0; shape < 3; shape += 1) {
      const matrices = spots.filter((_, i) => i % 3 === shape).flatMap(spot => {
        const room = this.terrain.clearanceAt(spot.x, spot.z)
        const radius = Math.min(room - 14, 7 + spot.scale * 24)
        if (radius < 5) return []
        const height = 10 + spot.roll * 34 * Math.min(1, room / 90)
        return [placed(spot.x, spot.y - 5, spot.z, spot.yaw, radius, height + 5, radius * (0.7 + spot.scale * 0.5))]
      })
      group.add(instances(butteGeometry(shape + 1), material, matrices, true))
    }
    const cactusSites: { x: number; y: number; z: number }[] = []
    for (let s = 24, i = 0; s < this.track.length; s += 47, i += 1) {
      for (const side of [-1, 1]) {
        const anchor = this.groundAt(s, side * (this.track.halfWidth + 23 + (i % 3) * 4))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 18) continue
        cactusSites.push({ x: anchor.x, y: anchor.y, z: anchor.z })
      }
    }
    const cactusMaterial = new THREE.MeshStandardMaterial({ color: '#47734c', roughness: 0.94, flatShading: true })
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.38, 1, 6), cactusMaterial, cactusSites.length)
    const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 1.2, 0.18), cactusMaterial, cactusSites.length * 2)
    const joints = new THREE.InstancedMesh(new THREE.BoxGeometry(0.82, 0.17, 0.17), cactusMaterial, cactusSites.length * 2)
    const transform = new THREE.Object3D()
    let armIndex = 0
    let jointIndex = 0
    for (let i = 0; i < cactusSites.length; i += 1) {
      const site = cactusSites[i]
      transform.position.set(site.x, site.y + 1.55, site.z)
      transform.scale.set(1, 3.1, 1)
      transform.updateMatrix()
      trunks.setMatrixAt(i, transform.matrix)
      for (const side of [-1, 1]) {
        transform.position.set(site.x + side * 0.48, site.y + 2.1, site.z)
        transform.scale.set(1, 1, 1)
        transform.updateMatrix()
        arms.setMatrixAt(armIndex++, transform.matrix)
        transform.position.set(site.x + side * 0.26, site.y + 1.48, site.z)
        transform.scale.set(1, 1, 1)
        transform.updateMatrix()
        joints.setMatrixAt(jointIndex++, transform.matrix)
      }
    }
    for (const mesh of [trunks, arms, joints]) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
      mesh.castShadow = false
      group.add(mesh)
    }
    return group
  }

  private pylons(): THREE.Group {
    const group = new THREE.Group()
    const step = 26
    const perSide = Math.ceil(this.track.length / step)
    const count = perSide * 2
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 2.6, 0.16),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      count,
    )
    const matrix = new THREE.Matrix4()
    const color = new THREE.Color()
    let index = 0
    for (let i = 0; i < perSide; i += 1) {
      for (const side of [-1, 1]) {
        const point = this.track.pointAt(i * step, side * (this.track.halfWidth + 4.4))
        if (this.track.overRoad(point.x, point.z, GUARDRAIL_OFFSET + 0.3)) continue
        matrix.makeTranslation(point.x, point.y + 1.3, point.z)
        mesh.setMatrixAt(index, matrix)
        mesh.setColorAt(index, color.set(side > 0 ? '#38d6ff' : '#ff6b4a'))
        index += 1
      }
    }
    mesh.count = index
    group.add(mesh)
    return group
  }

  /** Port cranes and stacked containers give the revised circuit recognizable trackside landmarks. */
  private harborLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const craneMaterial = new THREE.MeshStandardMaterial({ color: '#e7a63d', roughness: 0.7, metalness: 0.25, flatShading: true })
    const darkMaterial = new THREE.MeshStandardMaterial({ color: '#243448', roughness: 0.82, metalness: 0.2 })
    const containerMaterials = ['#d9544d', '#e6a83e', '#347e91', '#647d52'].map((color, index) => {
      const seed = 2081 + index * 97
      const paintMap = createContainerPaintTexture({
        color,
        containerNumber: `BLXU ${204817 + index * 113}`,
        accentColor: ['#efc957', '#f1eee0', '#b8eced', '#d9e4ba'][index],
        seed,
      })
      const { roughnessMap, normalMap } = createContainerSurfaceMaps(seed, 512)
      const sideMaterial = new THREE.MeshStandardMaterial({
        map: paintMap,
        roughnessMap,
        normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughness: 0.8,
        metalness: 0.18,
      })
      const plainMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.12 })
      // BoxGeometry groups 0/1 are the ±X faces, the long sides for this container orientation.
      return [sideMaterial, sideMaterial, plainMaterial, plainMaterial, plainMaterial, plainMaterial]
    })
    const containerGeometry = new THREE.BoxGeometry(4.4, 2.7, 10.5)
    const craneFootGeometry = new THREE.BoxGeometry(1.6, 0.32, 1.6)
    const craneBraceGeometry = new THREE.BoxGeometry(0.28, 18, 0.28)
    const beaconGeometry = new THREE.SphereGeometry(0.24, 8, 6)
    const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#ffd15a', toneMapped: false })
    const cranePoints = [0.1, 0.27, 0.48, 0.66, 0.86]
    const braceAngle = Math.atan2(8.1, 16)

    for (let i = 0; i < cranePoints.length; i += 1) {
      const side = i % 2 === 1 ? -1 : 1
      const anchor = this.groundAt(this.track.length * cranePoints[i], side * (this.track.halfWidth + 27))
      if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 17) continue

      const crane = new THREE.Group()
      crane.position.set(anchor.x, anchor.y, anchor.z)
      crane.rotation.y = anchor.yaw
      const postGeometry = new THREE.BoxGeometry(0.9, 9, 0.9)
      for (const x of [-8, 8]) {
        const post = new THREE.Mesh(postGeometry, craneMaterial)
        post.position.set(x, 4.5, 0)
        post.castShadow = true
        crane.add(post)
        const foot = new THREE.Mesh(craneFootGeometry, darkMaterial)
        foot.position.set(x, 0.16, 0)
        foot.castShadow = true
        crane.add(foot)
      }
      // Open steel X-bracing gives the gantry a readable industrial silhouette from the track.
      for (const z of [-0.62, 0.62]) {
        for (const angle of [-braceAngle, braceAngle]) {
          const brace = new THREE.Mesh(craneBraceGeometry, darkMaterial)
          brace.position.set(0, 4.5, z)
          brace.rotation.z = angle
          brace.castShadow = true
          crane.add(brace)
        }
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.95, 1.25), craneMaterial)
      beam.position.y = 8.7
      beam.castShadow = true
      crane.add(beam)
      for (const x of [-7.4, 7.4]) {
        const beacon = new THREE.Mesh(beaconGeometry, beaconMaterial)
        beacon.position.set(x, 9.3, 0)
        crane.add(beacon)
      }
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 1.8), darkMaterial)
      cabin.position.set(-6.4, 7.2, 0.2)
      cabin.castShadow = true
      crane.add(cabin)
      const spreader = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.8, 0.55), darkMaterial)
      spreader.position.set(2.5, 6.4, -0.2)
      crane.add(spreader)
      group.add(crane)
    }

    const stacks = Math.round(6 * this.spread)
    for (let i = 0; i < stacks; i += 1) {
      const side = i % 2 === 0 ? -1 : 1
      const arc = this.track.length * (0.08 + i * 0.87 / stacks)
      const anchor = this.groundAt(arc, side * (this.track.halfWidth + 20))
      if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 12) continue

      const stack = new THREE.Group()
      stack.position.set(anchor.x, anchor.y, anchor.z)
      stack.rotation.y = anchor.yaw
      for (let row = 0; row < 3; row += 1) {
        const container = new THREE.Mesh(containerGeometry, containerMaterials[(i + row) % containerMaterials.length])
        container.position.set((row - 1) * 4.2, 1.38, row % 2 ? 1.2 : -1.2)
        container.castShadow = true
        container.receiveShadow = true
        stack.add(container)
      }
      group.add(stack)
    }
    return group
  }
}
