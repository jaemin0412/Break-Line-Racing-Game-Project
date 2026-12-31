import * as THREE from 'three'
import { GUARDRAIL_OFFSET, type Track, type TrackSample, type TrackShortcut } from './track'
import { createContainerPaintTexture, createContainerSurfaceMaps } from './containerTexture'

type TrackPalette = {
  skyTop: string; skyMid: string; skyLow: string; fog: string
  ground: string; speckle: string; hemiSky: string; hemiGround: string; sun: string; sunIntensity: number
}

const TRACK_PALETTES: Record<string, TrackPalette> = {
  'sunset-coast': { skyTop: '#183b63', skyMid: '#f17b62', skyLow: '#ffd394', fog: '#db8b78', ground: '#c8a66e', speckle: '#ead29a', hemiSky: '#ffd6b4', hemiGround: '#72594b', sun: '#ffe0a2', sunIntensity: 2.3 },
  'neon-jetty': { skyTop: '#050817', skyMid: '#142b59', skyLow: '#573a86', fog: '#18254a', ground: '#19283d', speckle: '#38506c', hemiSky: '#91a9ff', hemiGround: '#111a30', sun: '#9bb4ff', sunIntensity: 1.45 },
  'harbor-tech-loop': { skyTop: '#0c2132', skyMid: '#6f9bab', skyLow: '#ffd1a0', fog: '#a3afb1', ground: '#53645f', speckle: '#788681', hemiSky: '#d9efff', hemiGround: '#36423f', sun: '#ffe2b8', sunIntensity: 2.35 },
  'canyon-switchback': { skyTop: '#3c3441', skyMid: '#d88b58', skyLow: '#f3c17e', fog: '#bf7751', ground: '#9a603f', speckle: '#cf9160', hemiSky: '#ffd3a0', hemiGround: '#593c31', sun: '#ffe0a5', sunIntensity: 2.5 },
  'glacier-crown': { skyTop: '#173958', skyMid: '#8ebfd4', skyLow: '#e6f5f7', fog: '#a9d1df', ground: '#b7d5d9', speckle: '#e8f7f5', hemiSky: '#d9f4ff', hemiGround: '#667f91', sun: '#f0fbff', sunIntensity: 2.0 },
}

function paletteFor(trackId: string): TrackPalette {
  return TRACK_PALETTES[trackId] ?? TRACK_PALETTES['harbor-tech-loop']
}

function asphaltTexture(): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#272f38'
  g.fillRect(0, 0, size, size)
  // Fine, restrained aggregate grain and broad patches break up the road without noisy tiling.
  for (let i = 0; i < 15000; i += 1) {
    const shade = 37 + Math.random() * 38
    g.fillStyle = `rgba(${shade},${shade + 4},${shade + 10},${0.06 + Math.random() * 0.16})`
    g.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2.5, 1 + Math.random() * 2.5)
  }
  for (let i = 0; i < 240; i += 1) {
    g.fillStyle = `rgba(9, 14, 20, ${0.018 + Math.random() * 0.035})`
    g.beginPath()
    g.ellipse(Math.random() * size, Math.random() * size, 8 + Math.random() * 42, 3 + Math.random() * 18, Math.random() * Math.PI, 0, Math.PI * 2)
    g.fill()
  }
  // A faint broken centre guide and twin, looping rubber bands make the road read as used asphalt.
  g.fillStyle = 'rgba(225, 230, 237, 0.34)'
  for (let y = 0; y < size; y += 64) g.fillRect(size / 2 - 1.5, y + 14, 3, 28)
  for (const base of [size * 0.32, size * 0.68]) {
    for (let offset = -4; offset <= 4; offset += 2) {
      g.beginPath()
      for (let y = 0; y <= size; y += 8) {
        const x = base + offset + Math.sin((y / size) * Math.PI * 12 + offset) * 1.8
        if (y === 0) g.moveTo(x, y)
        else g.lineTo(x, y)
      }
      g.strokeStyle = `rgba(12, 15, 22, ${0.07 + (4 - Math.abs(offset)) * 0.012})`
      g.lineWidth = 1.4
      g.stroke()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(1, 4)
  texture.anisotropy = 4
  return texture
}

function asphaltRoughnessTexture(): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#d8d8d8'
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < 9000; i += 1) {
    const shade = 145 + Math.random() * 100
    g.fillStyle = `rgba(${shade}, ${shade}, ${shade}, ${0.12 + Math.random() * 0.22})`
    g.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 3, 1 + Math.random() * 3)
  }
  for (const x of [size * 0.32, size * 0.68]) {
    g.fillStyle = 'rgba(112, 112, 112, 0.23)'
    g.fillRect(x - 5, 0, 10, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(1, 4)
  texture.colorSpace = THREE.NoColorSpace
  texture.anisotropy = 4
  return texture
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

function groundTexture(base: string, speckle: string): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = base
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < 6200; i += 1) {
    g.globalAlpha = 0.08 + Math.random() * 0.14
    g.fillStyle = speckle
    g.beginPath()
    g.ellipse(Math.random() * size, Math.random() * size, 1 + Math.random() * 3.5, 1 + Math.random() * 2.5, Math.random() * Math.PI, 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(70, 70)
  return texture
}

function harborWaterTexture(): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#25515e'
  g.fillRect(0, 0, size, size)
  // Fine, low-contrast wave glints add a maritime horizon without looking like a tiled checker.
  for (let row = 0; row < 96; row += 1) {
    const y = row * 5.35
    g.beginPath()
    for (let x = 0; x <= size; x += 8) {
      const waveY = y + Math.sin((x / size) * Math.PI * 8 + row * 0.7) * 1.5
      if (x === 0) g.moveTo(x, waveY)
      else g.lineTo(x, waveY)
    }
    g.strokeStyle = row % 5 === 0 ? 'rgba(207, 235, 231, 0.16)' : 'rgba(151, 200, 207, 0.075)'
    g.lineWidth = row % 5 === 0 ? 1.4 : 0.8
    g.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(18, 18)
  texture.anisotropy = 4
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

function shortcutTexture(name: string): THREE.CanvasTexture {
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
  g.fillText(name, canvas.width / 2, canvas.height / 2)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

type StripOptions = {
  /** Lateral offsets from the centreline for the two edges, in metres. */
  from: number
  to: number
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
    positions.push(sample.x + sample.rx * from, sample.y + yFrom, sample.z + sample.rz * from)
    positions.push(sample.x + sample.rx * to, sample.y + yTo, sample.z + sample.rz * to)
    uvs.push(0, sample.s / uvLength, 1, sample.s / uvLength)
    if (color) {
      const value = color(sample, i)
      colors.push(value.r, value.g, value.b, value.r, value.g, value.b)
    }
    if (i >= segmentCount || omitRanges.some(([start, end]) => sample.s >= start && sample.s <= end)) continue
    const next = (i + 1) % samples.length
    const a0 = i * 2
    const b0 = i * 2 + 1
    const a1 = next * 2
    const b1 = next * 2 + 1
    indices.push(a0, a1, b0, b0, a1, b1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  if (color) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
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

type JoinGaps = {
  mainDetails: Map<number, [number, number][]>
  mainRails: Map<number, [number, number][]>
  branchRails: Map<string, Map<number, [number, number][]>>
  branchDetails: Map<string, [number, number][]>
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

function arcRanges(stations: number[], length: number, closed: boolean, padding = 2.4): [number, number][] {
  if (!stations.length) return []
  const ranges: [number, number][] = []
  for (const station of stations) {
    const start = station - padding
    const end = station + padding
    if (closed && start < 0) ranges.push([0, end], [length + start, length])
    else if (closed && end > length) ranges.push([start, length], [0, end - length])
    else ranges.push([Math.max(0, start), Math.min(length, end)])
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const range of ranges) {
    const previous = merged[merged.length - 1]
    if (previous && range[0] <= previous[1] + 0.75) previous[1] = Math.max(previous[1], range[1])
    else merged.push([...range])
  }
  return merged
}

/** Open only the actual same-level deck/rail overlap, not a guessed checkpoint-sized window. */
function shortcutJoinGaps(track: Track): JoinGaps {
  const mainDetailStations = new Map<number, number[]>([[-1, []], [1, []]])
  const mainRailStations = new Map<number, number[]>([[-1, []], [1, []]])
  const branchRails = new Map<string, Map<number, [number, number][]>>()
  const branchDetails = new Map<string, [number, number][]>()
  const mainLength = track.length
  for (const shortcut of track.shortcuts) {
    const detailStations: number[] = []
    const branchRailStations = new Map<number, number[]>([[-1, []], [1, []]])
    const branchHalfWidth = shortcut.width / 2
    const stride = Math.max(1, Math.floor(shortcut.samples.length / 120))
    for (let i = 0; i < shortcut.samples.length; i += stride) {
      const sample = shortcut.samples[i]
      const main = projectPath(track.samples, true, mainLength, sample.x, sample.z)
      if (Math.abs(sample.y - main.y) > 1.25
        || main.distance > track.halfWidth + branchHalfWidth + 4.2) continue
      if (Math.abs(main.lateral) <= track.halfWidth + branchHalfWidth) detailStations.push(sample.s)
      const centerOnSide = main.lateral
      for (const side of [-1, 1]) {
        const bandCenter = side * centerOnSide
        const innerEdge = bandCenter - branchHalfWidth
        const outerEdge = bandCenter + branchHalfWidth
        const runoffStart = track.halfWidth - 0.34
        const runoffEnd = track.halfWidth + 4.2
        if (outerEdge >= runoffStart && innerEdge <= runoffEnd) mainDetailStations.get(side)!.push(main.s)
        const mainRailCenter = track.halfWidth + GUARDRAIL_OFFSET
        if (outerEdge >= mainRailCenter - 1 && innerEdge <= mainRailCenter + 1) mainRailStations.get(side)!.push(main.s)

        const railX = sample.x + sample.rx * side * (branchHalfWidth + GUARDRAIL_OFFSET)
        const railZ = sample.z + sample.rz * side * (branchHalfWidth + GUARDRAIL_OFFSET)
        const mainAtRail = projectPath(track.samples, true, mainLength, railX, railZ)
        if (Math.abs(mainAtRail.y - sample.y) <= 1.25
          && mainAtRail.distance <= track.halfWidth + GUARDRAIL_OFFSET + 0.9
          && Math.abs(mainAtRail.lateral) <= track.halfWidth + GUARDRAIL_OFFSET + 0.9) {
          branchRailStations.get(side)!.push(sample.s)
        }
      }
    }
    branchRails.set(shortcut.id, new Map([-1, 1].map(side => [side, arcRanges(branchRailStations.get(side)!, shortcut.length, false)])))
    branchDetails.set(shortcut.id, arcRanges(detailStations, shortcut.length, false))
  }
  return {
    mainDetails: new Map([-1, 1].map(side => [side, arcRanges(mainDetailStations.get(side)!, mainLength, true)])),
    mainRails: new Map([-1, 1].map(side => [side, arcRanges(mainRailStations.get(side)!, mainLength, true)])),
    branchRails,
    branchDetails,
  }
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

/**
 * The whole visible circuit plus sky, ground, scenery and the sun. The track geometry is rebuilt
 * from `Track`, so a server that sends a different layout is rendered exactly as it is refereed.
 */
export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  private readonly palette: TrackPalette
  private readonly startPoint: { x: number; z: number; y: number; grade: number; yaw: number }
  private readonly overpassDirection = new THREE.Vector3()
  private readonly overpassVisuals: { shortcut: TrackShortcut; materials: THREE.Material[] }[] = []

  constructor(readonly track: Track, shadowMapSize: number, renderer?: THREE.WebGLRenderer) {
    this.palette = paletteFor(track.id)
    const fog = new THREE.Color(this.palette.fog)
    this.scene.background = fog.clone()
    this.scene.fog = new THREE.FogExp2(fog, 0.00175)
    this.scene.environment = reflectionEnvironment(track.id, this.palette, renderer)
    this.scene.environmentIntensity = 0.68
    this.scene.add(new THREE.HemisphereLight(this.palette.hemiSky, this.palette.hemiGround, 1.25))

    this.sun = new THREE.DirectionalLight(this.palette.sun, this.palette.sunIntensity)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.sun.shadow.radius = 2
    const camera = this.sun.shadow.camera
    camera.left = camera.bottom = -48
    camera.right = camera.top = 48
    camera.near = 1
    camera.far = 280
    this.sun.shadow.bias = -0.0006
    this.scene.add(this.sun, this.sun.target)

    this.scene.add(this.sky())
    if (track.id === 'harbor-tech-loop') this.scene.add(this.harborWater())
    this.scene.add(this.ground())
    this.scene.add(this.horizonLandmarks())
    this.scene.add(this.roadsideLights())

    const joinGaps = shortcutJoinGaps(track)
    const roadRoughness = asphaltRoughnessTexture()
    const asphalt = new THREE.MeshPhysicalMaterial({
      map: asphaltTexture(),
      roughnessMap: roadRoughness,
      bumpMap: roadRoughness,
      bumpScale: 0.024,
      roughness: 0.82,
      metalness: 0.045,
      clearcoat: 0.12,
      clearcoatRoughness: 0.72,
    })
    const road = new THREE.Mesh(
      strip(track, { from: -track.halfWidth, to: track.halfWidth, yFrom: 0.02, yTo: 0.02, uvLength: 24 }),
      asphalt,
    )
    road.receiveShadow = true
    this.scene.add(road)

    // White edge lines just inside the kerbs.
    const lineMaterial = new THREE.MeshStandardMaterial({ color: '#e9edf5', roughness: 0.6 })
    for (const side of [-1, 1]) {
      this.scene.add(new THREE.Mesh(strip(track, {
        from: side * (track.halfWidth - 0.34),
        to: side * (track.halfWidth - 0.04),
        yFrom: 0.035,
        yTo: 0.035,
        omitRanges: [...joinGaps.mainDetails.get(side)!, ...foldedRanges(track, side * (track.halfWidth - 0.19))],
      }), lineMaterial))
    }

    // Kerbs: alternating coral and off-white blocks, slightly raised.
    const red = new THREE.Color('#e8455f')
    const white = new THREE.Color('#eef1f6')
    for (const side of [-1, 1]) {
      const runoffColor = track.id === 'glacier-crown' ? '#7fabbc'
        : track.id === 'canyon-switchback' ? '#bd8054'
          : track.id === 'sunset-coast' ? '#baa27d'
            : track.id === 'neon-jetty' ? '#293954' : '#78847a'
      const runoff = new THREE.Mesh(
        strip(track, { from: side * (track.halfWidth + 1.3), to: side * (track.halfWidth + 4.2), yFrom: 0.018, yTo: 0.018, uvLength: 14, omitRanges: joinGaps.mainDetails.get(side) }),
        new THREE.MeshStandardMaterial({ color: runoffColor, roughness: 1 }),
      )
      runoff.receiveShadow = true
      this.scene.add(runoff)
      const geometry = strip(track, {
        from: side * track.halfWidth,
        to: side * (track.halfWidth + 1.3),
        yFrom: 0.1,
        yTo: 0.1,
        color: (sample) => (Math.floor(sample.s / 4) % 2 ? white : red),
        omitRanges: [...joinGaps.mainDetails.get(side)!, ...foldedRanges(track, side * (track.halfWidth + 0.65))],
      })
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.receiveShadow = true
      this.scene.add(mesh)
    }

    // Guard rails with a glowing top edge.
    const railMaterial = new THREE.MeshStandardMaterial({ color: '#1b2233', roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide })
    const glowMaterial = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false, side: THREE.DoubleSide })
    for (const side of [-1, 1]) {
      const offset = side * (track.halfWidth + GUARDRAIL_OFFSET)
      const omitRanges = [...joinGaps.mainRails.get(side)!, ...foldedRanges(track, offset)]
      this.scene.add(new THREE.Mesh(strip(track, { from: offset, to: offset, yFrom: 0.12, yTo: 1.05, uvLength: 6, omitRanges }), railMaterial))
      this.scene.add(new THREE.Mesh(strip(track, { from: offset, to: offset, yFrom: 1.05, yTo: 1.13, uvLength: 6, omitRanges }), glowMaterial))
    }

    const shortcutEdge = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false })
    // Branches share a short pavement area with the main road at their fork/merge. Render the
    // shortcut surface consistently on top there instead of allowing coplanar asphalt to flicker.
    const shortcutAsphalt = asphalt.clone()
    shortcutAsphalt.polygonOffset = true
    shortcutAsphalt.polygonOffsetFactor = -1
    shortcutAsphalt.polygonOffsetUnits = -1
    for (const shortcut of track.shortcuts) {
      const raised = (shortcut.bridgeLift ?? 0) > 0
      const occlusionMaterials: THREE.Material[] = []
      const openPath = { samples: shortcut.samples, closed: false }
      const branchHalfWidth = shortcut.width / 2
      const roadMaterial = shortcutAsphalt.clone()
      roadMaterial.color.set(raised ? '#c7d9df' : '#9bcbd0')
      roadMaterial.metalness = raised ? 0.12 : 0.08
      if (raised) occlusionMaterials.push(roadMaterial)
      const branchRoad = new THREE.Mesh(strip(track, {
        ...openPath, from: -branchHalfWidth, to: branchHalfWidth, yFrom: 0.035, yTo: 0.035, uvLength: 24,
      }), roadMaterial)
      branchRoad.renderOrder = 1
      branchRoad.receiveShadow = true
      this.scene.add(branchRoad)
      if (raised) {
        const supportMaterial = new THREE.MeshStandardMaterial({ color: '#59616e', roughness: 0.86, metalness: 0.12 })
        occlusionMaterials.push(supportMaterial)
        for (let i = 18; i < shortcut.samples.length - 18; i += 26) {
          const sample = shortcut.samples[i]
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
      const branchRailMaterial = raised ? railMaterial.clone() : railMaterial
      const branchGlowMaterial = raised ? glowMaterial.clone() : glowMaterial
      if (raised) occlusionMaterials.push(branchEdgeMaterial, branchRailMaterial, branchGlowMaterial)
      for (const side of [-1, 1]) {
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath,
          from: side * (branchHalfWidth - 0.65), to: side * (branchHalfWidth - 0.35),
          yFrom: 0.06, yTo: 0.06,
          omitRanges: joinGaps.branchDetails.get(shortcut.id),
        }), branchEdgeMaterial))
        const railGaps = joinGaps.branchRails.get(shortcut.id)?.get(side)
        const offset = side * (branchHalfWidth + GUARDRAIL_OFFSET)
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath, from: offset, to: offset, yFrom: 0.12, yTo: 1.05, uvLength: 6, omitRanges: railGaps,
        }), branchRailMaterial))
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath, from: offset, to: offset, yFrom: 1.05, yTo: 1.13, uvLength: 6, omitRanges: railGaps,
        }), branchGlowMaterial))
      }
      this.scene.add(this.guideArrows(shortcut.samples, shortcut.width, 24, '#39e6f2'))
      if (raised) this.overpassVisuals.push({ shortcut, materials: occlusionMaterials })
      this.scene.add(this.shortcutSign(shortcut))
    }

    this.startPoint = track.pointAt(0, 0)
    this.scene.add(this.guideArrows(track.samples, track.width, 72, '#f4f7fb'))
    this.scene.add(this.cornerChevrons())
    this.scene.add(this.startLine())
    this.scene.add(this.gantry())
    if (track.id === 'sunset-coast') this.scene.add(this.coastPalms())
    if (track.id === 'neon-jetty') this.scene.add(this.cityLandmarks(), this.pylons(), this.neonBillboards())
    if (track.id === 'harbor-tech-loop') this.scene.add(this.harborLandmarks())
    if (track.id === 'canyon-switchback') this.scene.add(this.canyonLandmarks())
    if (track.id === 'glacier-crown') this.scene.add(this.glacierLandmarks())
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
    this.sun.dispose()
    this.scene.clear()
  }

  setQuality(shadowMapSize: number): void {
    const shadow = this.sun.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(shadowMapSize, shadowMapSize)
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
        const inverseLength = 1 / Math.max(1, shortcut.length)
        for (let sampleIndex = 0; sampleIndex < shortcut.samples.length; sampleIndex += 1) {
          const sample = shortcut.samples[sampleIndex]
          const progress = sample.s * inverseLength
          const lift = (shortcut.bridgeLift ?? 0) * Math.sin(Math.PI * progress) ** 2
          if (lift < 1.2) continue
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
  updateSun(x: number, z: number): void {
    const y = this.track.nearest(x, z).y
    this.sun.position.set(x + 70, y + 95, z + 45)
    this.sun.target.position.set(x, y, z)
    this.sun.target.updateMatrixWorld()
  }

  /** Low-poly silhouettes add depth beyond the circuit without placing props on the racing line. */
  private horizonLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const urban = this.track.id === 'neon-jetty' || this.track.id === 'harbor-tech-loop'
    const harbor = this.track.id === 'harbor-tech-loop'
    const glacier = this.track.id === 'glacier-crown'
    const baseColor = this.track.id === 'canyon-switchback' ? '#8d573f'
      : glacier ? '#8db9c8'
        : this.track.id === 'sunset-coast' ? '#a76760'
          : this.track.id === 'neon-jetty' ? '#18233f' : '#52636a'
    const material = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 1, flatShading: true })
    const capMaterial = new THREE.MeshStandardMaterial({ color: '#eaf8fc', roughness: 0.9, flatShading: true })
    const accentMaterial = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false })
    const windowMaterial = new THREE.MeshBasicMaterial({ color: this.track.id === 'neon-jetty' ? '#79dfff' : '#f3c67b', toneMapped: false })
    const portDoorMatrices: THREE.Matrix4[] = []
    const portTrimMatrices: THREE.Matrix4[] = []
    const portVentMatrices: THREE.Matrix4[] = []
    const portPart = new THREE.Object3D()
    const count = 30
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2
      const distance = 300 + (i % 4) * 18
      const x = Math.cos(angle) * distance
      const z = Math.sin(angle) * distance
      if (urban) {
        const width = harbor ? 24 + (i % 4) * 4 : 12 + (i % 5) * 3
        const depth = harbor ? 18 + (i % 3) * 4 : 12 + (i % 3) * 4
        const height = harbor ? 13 + ((i * 11) % 24) : 20 + ((i * 17) % 43)
        const building = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material)
        building.position.set(x, height / 2 - 2, z)
        group.add(building)
        if (harbor) {
          for (let bay = 0; bay < 3; bay += 1) {
            const bayX = x + (bay - 1) * width * 0.29
            portPart.position.set(bayX, 2.25, z + depth / 2 + 0.12)
            portPart.rotation.set(0, 0, 0)
            portPart.scale.set(2.8, 4.2, 0.16)
            portPart.updateMatrix()
            portDoorMatrices.push(portPart.matrix.clone())
            portPart.position.y = 4.48
            portPart.scale.set(2.95, 0.16, 0.2)
            portPart.updateMatrix()
            portTrimMatrices.push(portPart.matrix.clone())
          }
          for (const ventX of [-0.28, 0.28]) {
            portPart.position.set(x + width * ventX, height - 1.35, z)
            portPart.scale.set(1.5, 1.3, 1.5)
            portPart.updateMatrix()
            portVentMatrices.push(portPart.matrix.clone())
          }
        }
        if (i % 2 === 0) {
          const windows = new THREE.Mesh(new THREE.BoxGeometry(width * 0.62, 0.45, 0.22), windowMaterial)
          windows.position.set(x, height * 0.58 - 2, z + depth / 2 + 0.16)
          group.add(windows)
        }
        if (this.track.id === 'neon-jetty' && i % 3 === 0) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(0.35, height * 0.68, 0.3), accentMaterial)
          strip.position.set(x + width * 0.28, height * 0.45 - 2, z + depth / 2 + 0.2)
          group.add(strip)
        }
      } else {
        const height = 34 + ((i * 23) % 58)
        const radius = 22 + (i % 4) * 7
        const foothill = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), material)
        foothill.scale.set(radius * 1.35, height * 0.22, radius * 0.82)
        foothill.position.set(x, height * 0.06 - 4, z)
        foothill.rotation.y = angle * 0.65
        group.add(foothill)
        const peak = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 5), material)
        peak.position.set(x, height / 2 - 3, z)
        peak.rotation.y = angle * 0.7
        group.add(peak)
        if (glacier) {
          const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.34, height * 0.3, 5), capMaterial)
          cap.position.set(x, height * 0.84 - 3, z)
          cap.rotation.y = angle * 0.7
          group.add(cap)
        }
      }
    }
    if (harbor) {
      const doors = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: '#304854', roughness: 0.84, metalness: 0.22 }),
        portDoorMatrices.length,
      )
      const trims = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: '#d99b48', roughness: 0.68, metalness: 0.2 }),
        portTrimMatrices.length,
      )
      const vents = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: '#263944', roughness: 0.86, metalness: 0.3 }),
        portVentMatrices.length,
      )
      portDoorMatrices.forEach((transform, index) => doors.setMatrixAt(index, transform))
      portTrimMatrices.forEach((transform, index) => trims.setMatrixAt(index, transform))
      portVentMatrices.forEach((transform, index) => vents.setMatrixAt(index, transform))
      for (const mesh of [doors, trims, vents]) {
        mesh.instanceMatrix.needsUpdate = true
        mesh.computeBoundingBox()
        mesh.computeBoundingSphere()
        group.add(mesh)
      }
    }
    return group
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
    const glowColor = this.track.id === 'neon-jetty' ? '#43dfff'
      : this.track.id === 'glacier-crown' ? '#d4f6ff'
        : this.track.id === 'sunset-coast' ? '#ffb47c' : '#ffd47e'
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

  private sky(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(650, 32, 16)
    const position = geometry.getAttribute('position')
    const colors = new Float32Array(position.count * 3)
    const color = new THREE.Color()
    for (let i = 0; i < position.count; i += 1) {
      const h = position.getY(i) / 650
      if (h >= 0) color.set(this.palette.skyMid).lerp(new THREE.Color(this.palette.skyTop), Math.min(1, h * 1.35))
      else color.set(this.palette.skyMid).lerp(new THREE.Color(this.palette.skyLow), Math.min(1, -h * 3.2))
      colors.set([color.r, color.g, color.b], i * 3)
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }))
  }

  private ground(): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 900),
      new THREE.MeshStandardMaterial({ map: groundTexture(this.palette.ground, this.palette.speckle), roughness: 1, metalness: 0 }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -0.06
    mesh.receiveShadow = true
    return mesh
  }

  /** A single low-cost water plane peeks beyond the harbor's land perimeter. */
  private harborWater(): THREE.Mesh {
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(1800, 1800),
      new THREE.MeshPhysicalMaterial({
        map: harborWaterTexture(), color: '#d7e7e7', roughness: 0.3, metalness: 0.16,
        clearcoat: 0.42, clearcoatRoughness: 0.24,
      }),
    )
    water.rotation.x = -Math.PI / 2
    water.position.y = -0.09
    water.receiveShadow = false
    water.castShadow = false
    return water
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
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false })
    const lastS = samples[samples.length - 1]?.s ?? 0
    let nextS = spacing * 0.5
    for (const sample of samples) {
      if (sample.s + 1e-3 < nextS || sample.s > lastS - Math.min(5, spacing * 0.2)) continue
      const arrow = new THREE.Mesh(geometry, material)
      arrow.position.set(sample.x, sample.y + 0.085, sample.z)
      arrow.rotation.set(-Math.PI / 2, Math.atan2(sample.tx, sample.tz), 0)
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

  private shortcutSign(shortcut: TrackShortcut): THREE.Group {
    const group = new THREE.Group()
    const sample = shortcut.samples[Math.min(7, shortcut.samples.length - 1)]
    const span = shortcut.width / 2 + 1.1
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
      new THREE.MeshBasicMaterial({ map: shortcutTexture(shortcut.name), side: THREE.DoubleSide, toneMapped: false }),
    )
    board.position.set(0, 2.55, 0.28)
    group.add(board)
    return group
  }

  private startLine(): THREE.Group {
    const group = new THREE.Group()
    group.position.set(this.startPoint.x, this.startPoint.y, this.startPoint.z)
    group.rotation.y = this.startPoint.yaw
    group.rotation.x = -Math.atan(this.startPoint.grade)
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(this.track.width, 2.8),
      new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 }),
    )
    line.rotation.x = -Math.PI / 2
    line.position.y = 0.045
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
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#80523a', roughness: 0.95 })
    const leafMaterial = new THREE.MeshStandardMaterial({ color: '#326d54', roughness: 0.9, flatShading: true })
    const sea = new THREE.MeshStandardMaterial({ color: '#287f9a', roughness: 0.3, metalness: 0.2 })
    const sand = new THREE.MeshStandardMaterial({ map: groundTexture('#c3a47a', '#ecd7a8'), roughness: 1 })
    for (const side of [-1, 1]) {
      const beach = new THREE.Mesh(strip(this.track, {
        from: side * (this.track.halfWidth + 4.5),
        to: side * (this.track.halfWidth + 19),
        yFrom: -0.035,
        yTo: -0.035,
        uvLength: 18,
      }), sand)
      beach.receiveShadow = true
      group.add(beach)
    }
    for (const [x, z, width, depth] of [[0, -510, 900, 180], [0, 510, 900, 180], [-510, 0, 180, 900], [510, 0, 180, 900]] as const) {
      const water = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), sea)
      water.rotation.x = -Math.PI / 2
      water.position.set(x, -0.045, z)
      group.add(water)
    }
    const palms: { x: number; y: number; z: number; yaw: number; height: number }[] = []
    for (let s = 20; s < this.track.length; s += 48) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 22 + Math.random() * 12))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 13) continue
        const height = 6 + Math.random() * 2.5
        palms.push({ x: anchor.x, y: anchor.y, z: anchor.z, yaw: anchor.yaw, height })
      }
    }
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.34, 1, 7), trunkMaterial, palms.length)
    const foliage = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.12, 3.8), leafMaterial, palms.length * 7)
    const palmTransform = new THREE.Object3D()
    const partTransform = new THREE.Object3D()
    const trunkMatrix = new THREE.Matrix4()
    let leafIndex = 0
    for (let i = 0; i < palms.length; i += 1) {
      const palm = palms[i]
      palmTransform.position.set(palm.x, palm.y, palm.z)
      palmTransform.rotation.set(0, palm.yaw, 0)
      palmTransform.updateMatrix()

      partTransform.position.set(0, palm.height / 2, 0)
      partTransform.rotation.set(0, 0, 0)
      partTransform.scale.set(1, palm.height, 1)
      partTransform.updateMatrix()
      trunkMatrix.multiplyMatrices(palmTransform.matrix, partTransform.matrix)
      trunks.setMatrixAt(i, trunkMatrix)

      partTransform.position.set(0, palm.height - 0.2, 1.25)
      partTransform.rotation.x = -0.26
      partTransform.scale.set(1, 1, 1)
      for (let frond = 0; frond < 7; frond += 1) {
        partTransform.rotation.y = frond * (Math.PI * 2 / 7)
        partTransform.updateMatrix()
        trunkMatrix.multiplyMatrices(palmTransform.matrix, partTransform.matrix)
        foliage.setMatrixAt(leafIndex++, trunkMatrix)
      }
    }
    trunks.instanceMatrix.needsUpdate = true
    foliage.instanceMatrix.needsUpdate = true
    trunks.computeBoundingBox()
    trunks.computeBoundingSphere()
    foliage.computeBoundingBox()
    foliage.computeBoundingSphere()
    group.add(trunks, foliage)
    return group
  }

  private cityLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const bodies: { matrix: THREE.Matrix4; color: THREE.Color }[] = []
    const stripes: { matrix: THREE.Matrix4; color: THREE.Color }[] = []
    const roofs: { matrix: THREE.Matrix4; color: THREE.Color }[] = []
    const facades = ['#263b61', '#35294f', '#234c5b', '#503253']
    const neon = ['#38d6ff', '#f04fff', '#7cffd8']
    const buildingTransform = new THREE.Object3D()
    const partTransform = new THREE.Object3D()
    const matrix = new THREE.Matrix4()
    for (let s = 16, i = 0; s < this.track.length; s += 42, i += 1) {
      for (const side of [-1, 1]) {
        const offset = side * (this.track.halfWidth + 24 + (i % 3) * 5)
        const anchor = this.track.pointAt(s, offset)
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 14) continue
        const height = 13 + ((i * 17 + (side > 0 ? 5 : 0)) % 23)
        const depth = 8 + (i % 3) * 3
        buildingTransform.position.set(anchor.x, anchor.y, anchor.z)
        buildingTransform.rotation.set(0, anchor.yaw, 0)
        buildingTransform.scale.set(1, 1, 1)
        buildingTransform.updateMatrix()

        partTransform.position.set(0, height / 2, 0)
        partTransform.rotation.set(0, 0, 0)
        partTransform.scale.set(8 + (i % 2) * 3, height, depth)
        partTransform.updateMatrix()
        matrix.multiplyMatrices(buildingTransform.matrix, partTransform.matrix)
        bodies.push({ matrix: matrix.clone(), color: new THREE.Color(facades[i % facades.length]) })

        partTransform.position.set(side * 2.2, height * 0.56, depth / 2 + 0.08)
        partTransform.scale.set(0.34, height * 0.72, 0.12)
        partTransform.updateMatrix()
        matrix.multiplyMatrices(buildingTransform.matrix, partTransform.matrix)
        stripes.push({ matrix: matrix.clone(), color: new THREE.Color(neon[i % neon.length]) })

        partTransform.position.set(0, height + 0.2, 0)
        partTransform.scale.set(8.5, 0.35, depth + 0.4)
        partTransform.updateMatrix()
        matrix.multiplyMatrices(buildingTransform.matrix, partTransform.matrix)
        roofs.push({ matrix: matrix.clone(), color: new THREE.Color(neon[(i + 1) % neon.length]) })
      }
    }
    const bodyMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, metalness: 0.28 }),
      bodies.length,
    )
    const stripeMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      stripes.length,
    )
    const roofMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
      roofs.length,
    )
    for (let i = 0; i < bodies.length; i += 1) {
      bodyMesh.setMatrixAt(i, bodies[i].matrix)
      bodyMesh.setColorAt(i, bodies[i].color)
      stripeMesh.setMatrixAt(i, stripes[i].matrix)
      stripeMesh.setColorAt(i, stripes[i].color)
      roofMesh.setMatrixAt(i, roofs[i].matrix)
      roofMesh.setColorAt(i, roofs[i].color)
    }
    bodyMesh.instanceMatrix.needsUpdate = true
    stripeMesh.instanceMatrix.needsUpdate = true
    roofMesh.instanceMatrix.needsUpdate = true
    if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true
    if (stripeMesh.instanceColor) stripeMesh.instanceColor.needsUpdate = true
    if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true
    bodyMesh.castShadow = true
    for (const mesh of [bodyMesh, stripeMesh, roofMesh]) {
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
      group.add(mesh)
    }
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
      const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 16))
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
    const rockMaterials = ['#a75e3d', '#bd7649', '#80503f', '#d0945b'].map(color =>
      new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }),
    )
    for (let s = 12, i = 0; s < this.track.length; s += 54, i += 1) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 32 + (i % 3) * 8))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 20) continue
        const width = 8 + (i % 4) * 2
        const height = 18 + (i * 11) % 30
        const rock = new THREE.Mesh(new THREE.ConeGeometry(width, height, 5), rockMaterials[(i + (side > 0 ? 1 : 0)) % rockMaterials.length])
        rock.position.set(anchor.x, anchor.y + height / 2 - 2, anchor.z)
        rock.rotation.y = (i % 5) * 0.31
        rock.castShadow = true
        group.add(rock)
      }
    }
    const cactusSites: { x: number; y: number; z: number }[] = []
    for (let s = 24, i = 0; s < this.track.length; s += 47, i += 1) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 23 + (i % 3) * 4))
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

  private glacierLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const ice = new THREE.MeshStandardMaterial({ color: '#83b8cf', roughness: 0.34, metalness: 0.18, flatShading: true })
    const snow = new THREE.MeshStandardMaterial({ color: '#eefaff', roughness: 0.92, flatShading: true })
    for (let s = 10, i = 0; s < this.track.length; s += 58, i += 1) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 34 + (i % 2) * 10))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 21) continue
        const height = 16 + (i % 4) * 8
        const peak = new THREE.Mesh(new THREE.ConeGeometry(8 + (i % 3) * 2, height, 5), ice)
        peak.position.set(anchor.x, anchor.y + height / 2 - 2, anchor.z)
        peak.rotation.y = i * 0.37
        peak.castShadow = true
        const cap = new THREE.Mesh(new THREE.ConeGeometry(4.8 + (i % 2), height * 0.36, 5), snow)
        cap.position.set(anchor.x, anchor.y + height * 0.78 - 2, anchor.z)
        cap.rotation.y = peak.rotation.y
        group.add(peak, cap)
      }
    }
    const treeSites: { x: number; y: number; z: number; yaw: number }[] = []
    for (let s = 20, i = 0; s < this.track.length; s += 42, i += 1) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 19 + (i % 3) * 4))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 15) continue
        treeSites.push({ x: anchor.x, y: anchor.y, z: anchor.z, yaw: anchor.yaw + i * 0.63 })
      }
    }
    const bark = new THREE.MeshStandardMaterial({ color: '#4a5555', roughness: 0.96 })
    const evergreen = new THREE.MeshStandardMaterial({ color: '#294c53', roughness: 0.9, flatShading: true })
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.17, 0.25, 1, 6), bark, treeSites.length)
    const foliage = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7), evergreen, treeSites.length * 3)
    const snowTips = new THREE.InstancedMesh(new THREE.ConeGeometry(0.48, 0.9, 7), snow, treeSites.length)
    const transform = new THREE.Object3D()
    let foliageIndex = 0
    for (let i = 0; i < treeSites.length; i += 1) {
      const tree = treeSites[i]
      transform.position.set(tree.x, tree.y + 1.55, tree.z)
      transform.rotation.set(0, tree.yaw, 0)
      transform.scale.set(1, 3.1, 1)
      transform.updateMatrix()
      trunks.setMatrixAt(i, transform.matrix)
      for (let layer = 0; layer < 3; layer += 1) {
        const radius = 1.6 - layer * 0.34
        transform.position.set(tree.x, tree.y + 1.8 + layer * 1.05, tree.z)
        transform.scale.set(radius, 2.5 - layer * 0.18, radius)
        transform.updateMatrix()
        foliage.setMatrixAt(foliageIndex++, transform.matrix)
      }
      transform.position.set(tree.x, tree.y + 4.75, tree.z)
      transform.scale.set(1, 1, 1)
      transform.updateMatrix()
      snowTips.setMatrixAt(i, transform.matrix)
    }
    for (const mesh of [trunks, foliage, snowTips]) {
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
    const cranePoints = [0.16, 0.48, 0.78]
    const braceAngle = Math.atan2(8.1, 16)

    for (let i = 0; i < cranePoints.length; i += 1) {
      const side = i === 1 ? -1 : 1
      const anchor = this.track.pointAt(this.track.length * cranePoints[i], side * (this.track.halfWidth + 27))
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

    for (let i = 0; i < 6; i += 1) {
      const side = i % 2 === 0 ? -1 : 1
      const arc = this.track.length * (0.08 + i * 0.145)
      const anchor = this.track.pointAt(arc, side * (this.track.halfWidth + 20))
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
