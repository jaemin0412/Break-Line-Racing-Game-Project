import * as THREE from 'three'
import type { Track, TrackSample, TrackShortcut } from './track'

type TrackPalette = {
  skyTop: string; skyMid: string; skyLow: string; fog: string
  ground: string; speckle: string; hemiSky: string; hemiGround: string; sun: string; sunIntensity: number
}

const TRACK_PALETTES: Record<string, TrackPalette> = {
  'sunset-coast': { skyTop: '#183b63', skyMid: '#f17b62', skyLow: '#ffd394', fog: '#db8b78', ground: '#c8a66e', speckle: '#ead29a', hemiSky: '#ffd6b4', hemiGround: '#72594b', sun: '#ffe0a2', sunIntensity: 2.3 },
  'neon-jetty': { skyTop: '#050817', skyMid: '#142b59', skyLow: '#573a86', fog: '#18254a', ground: '#19283d', speckle: '#38506c', hemiSky: '#91a9ff', hemiGround: '#111a30', sun: '#9bb4ff', sunIntensity: 1.45 },
  'harbor-tech-loop': { skyTop: '#182b40', skyMid: '#66869a', skyLow: '#d2b89b', fog: '#8094a0', ground: '#65705e', speckle: '#95a17a', hemiSky: '#d4e6ea', hemiGround: '#464d48', sun: '#ffe0b6', sunIntensity: 2.1 },
  'canyon-switchback': { skyTop: '#3c3441', skyMid: '#d88b58', skyLow: '#f3c17e', fog: '#bf7751', ground: '#9a603f', speckle: '#cf9160', hemiSky: '#ffd3a0', hemiGround: '#593c31', sun: '#ffe0a5', sunIntensity: 2.5 },
  'glacier-crown': { skyTop: '#173958', skyMid: '#8ebfd4', skyLow: '#e6f5f7', fog: '#a9d1df', ground: '#b7d5d9', speckle: '#e8f7f5', hemiSky: '#d9f4ff', hemiGround: '#667f91', sun: '#f0fbff', sunIntensity: 2.0 },
}

function paletteFor(trackId: string): TrackPalette {
  return TRACK_PALETTES[trackId] ?? TRACK_PALETTES['harbor-tech-loop']
}

function asphaltTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#3f4456'
  g.fillRect(0, 0, size, size)
  // Aggregate speckle plus a faint wear band down the middle of each lane.
  for (let i = 0; i < 5200; i += 1) {
    const shade = 34 + Math.random() * 26
    g.fillStyle = `rgba(${shade},${shade + 3},${shade + 10},${0.25 + Math.random() * 0.35})`
    g.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = 4
  return texture
}

function groundTexture(base: string, speckle: string): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = base
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < 2600; i += 1) {
    g.fillStyle = speckle
    g.fillRect(Math.random() * size, Math.random() * size, 2 + Math.random() * 3, 2 + Math.random() * 3)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(70, 70)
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

function shortcutJoinGaps(track: Track): [number, number][] {
  const checkpointIds = new Set(track.shortcuts.flatMap(shortcut => [shortcut.fromCheckpoint, shortcut.toCheckpoint]))
  const gap = 15
  const ranges: [number, number][] = []
  for (const checkpoint of checkpointIds) {
    const center = (checkpoint / track.checkpoints) * track.length
    const start = center - gap
    const end = center + gap
    if (start < 0) ranges.push([0, end], [track.length + start, track.length])
    else if (end > track.length) ranges.push([start, track.length], [0, end - track.length])
    else ranges.push([start, end])
  }
  return ranges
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

  constructor(readonly track: Track, shadowMapSize: number) {
    this.palette = paletteFor(track.id)
    const fog = new THREE.Color(this.palette.fog)
    this.scene.background = fog.clone()
    this.scene.fog = new THREE.Fog(fog, 170, 520)
    this.scene.add(new THREE.HemisphereLight(this.palette.hemiSky, this.palette.hemiGround, 1.45))

    this.sun = new THREE.DirectionalLight(this.palette.sun, this.palette.sunIntensity)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    const camera = this.sun.shadow.camera
    camera.left = camera.bottom = -48
    camera.right = camera.top = 48
    camera.near = 1
    camera.far = 280
    this.sun.shadow.bias = -0.0006
    this.scene.add(this.sun, this.sun.target)

    this.scene.add(this.sky())
    this.scene.add(this.ground())
    this.scene.add(this.horizonLandmarks())
    this.scene.add(this.roadsideLights())

    const joinGaps = shortcutJoinGaps(track)
    const asphalt = new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.94, metalness: 0.02 })
    const road = new THREE.Mesh(
      strip(track, { from: -track.halfWidth, to: track.halfWidth, yFrom: 0.02, yTo: 0.02, uvLength: 9 }),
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
        omitRanges: joinGaps,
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
        strip(track, { from: side * (track.halfWidth + 1.3), to: side * (track.halfWidth + 4.2), yFrom: 0.018, yTo: 0.018, uvLength: 14, omitRanges: joinGaps }),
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
        omitRanges: joinGaps,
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
      const offset = side * (track.halfWidth + 2.1)
      this.scene.add(new THREE.Mesh(strip(track, { from: offset, to: offset, yFrom: 0.12, yTo: 1.05, uvLength: 6, omitRanges: joinGaps }), railMaterial))
      this.scene.add(new THREE.Mesh(strip(track, { from: offset, to: offset, yFrom: 1.05, yTo: 1.13, uvLength: 6, omitRanges: joinGaps }), glowMaterial))
    }

    const shortcutEdge = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false })
    for (const shortcut of track.shortcuts) {
      const openPath = { samples: shortcut.samples, closed: false }
      const branchHalfWidth = shortcut.width / 2
      const branchRoad = new THREE.Mesh(strip(track, {
        ...openPath, from: -branchHalfWidth, to: branchHalfWidth, yFrom: 0.035, yTo: 0.035, uvLength: 9,
      }), asphalt)
      branchRoad.receiveShadow = true
      this.scene.add(branchRoad)
      if ((shortcut.bridgeLift ?? 0) > 0) {
        const supportMaterial = new THREE.MeshStandardMaterial({ color: '#59616e', roughness: 0.86, metalness: 0.12 })
        for (let i = 18; i < shortcut.samples.length - 18; i += 26) {
          const sample = shortcut.samples[i]
          const height = Math.max(0.5, sample.y - 0.3)
          for (const side of [-1, 1]) {
            const pier = new THREE.Mesh(new THREE.BoxGeometry(0.95, height, 0.95), supportMaterial)
            pier.position.set(sample.x + sample.rx * side * (branchHalfWidth * 0.68), height / 2, sample.z + sample.rz * side * (branchHalfWidth * 0.68))
            pier.castShadow = true
            pier.receiveShadow = true
            this.scene.add(pier)
          }
        }
      }
      for (const side of [-1, 1]) {
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath,
          from: side * (branchHalfWidth - 0.65), to: side * (branchHalfWidth - 0.35),
          yFrom: 0.06, yTo: 0.06,
        }), shortcutEdge))
        const endGaps: [number, number][] = [[0, 9], [shortcut.length - 9, shortcut.length]]
        const offset = side * (branchHalfWidth + 2.1)
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath, from: offset, to: offset, yFrom: 0.12, yTo: 1.05, uvLength: 6, omitRanges: endGaps,
        }), railMaterial))
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath, from: offset, to: offset, yFrom: 1.05, yTo: 1.13, uvLength: 6, omitRanges: endGaps,
        }), glowMaterial))
      }
      this.scene.add(this.shortcutSign(shortcut))
    }

    this.startPoint = track.pointAt(0, 0)
    this.scene.add(this.startLine())
    this.scene.add(this.gantry())
    if (track.id === 'sunset-coast') this.scene.add(this.coastPalms())
    if (track.id === 'neon-jetty') this.scene.add(this.cityLandmarks(), this.pylons())
    if (track.id === 'harbor-tech-loop') this.scene.add(this.harborLandmarks())
    if (track.id === 'canyon-switchback') this.scene.add(this.canyonLandmarks())
    if (track.id === 'glacier-crown') this.scene.add(this.glacierLandmarks())
    this.updateSun(0, 0)
  }

  get start(): { x: number; z: number; yaw: number } {
    return this.startPoint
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
    const glacier = this.track.id === 'glacier-crown'
    const baseColor = this.track.id === 'canyon-switchback' ? '#8d573f'
      : glacier ? '#8db9c8'
        : this.track.id === 'sunset-coast' ? '#a76760'
          : this.track.id === 'neon-jetty' ? '#18233f' : '#52636a'
    const material = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 1, flatShading: true })
    const capMaterial = new THREE.MeshStandardMaterial({ color: '#eaf8fc', roughness: 0.9, flatShading: true })
    const accentMaterial = new THREE.MeshBasicMaterial({ color: '#38d6ff', toneMapped: false })
    const windowMaterial = new THREE.MeshBasicMaterial({ color: this.track.id === 'neon-jetty' ? '#79dfff' : '#f3c67b', toneMapped: false })
    const count = 30
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2
      const distance = 300 + (i % 4) * 18
      const x = Math.cos(angle) * distance
      const z = Math.sin(angle) * distance
      if (urban) {
        const width = 12 + (i % 5) * 3
        const depth = 12 + (i % 3) * 4
        const height = 20 + ((i * 17) % 43)
        const building = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material)
        building.position.set(x, height / 2 - 2, z)
        group.add(building)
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
        placements.push({
          x: sample.x + sample.rx * lateral,
          y: sample.y,
          z: sample.z + sample.rz * lateral,
        })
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

  private shortcutSign(shortcut: TrackShortcut): THREE.Group {
    const group = new THREE.Group()
    const sample = shortcut.samples[Math.min(7, shortcut.samples.length - 1)]
    const span = shortcut.width / 2 + 1.1
    group.position.set(sample.x, sample.y, sample.z)
    group.rotation.y = Math.atan2(sample.tx, sample.tz)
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
    banner.position.set(0, 5.7, 0.05)
    banner.rotation.y = Math.PI
    group.add(banner)
    return group
  }

  private coastPalms(): THREE.Group {
    const group = new THREE.Group()
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#80523a', roughness: 0.95 })
    const leafMaterial = new THREE.MeshStandardMaterial({ color: '#326d54', roughness: 0.9, flatShading: true })
    const sea = new THREE.MeshStandardMaterial({ color: '#287f9a', roughness: 0.3, metalness: 0.2 })
    for (const [x, z, width, depth] of [[0, -510, 900, 180], [0, 510, 900, 180], [-510, 0, 180, 900], [510, 0, 180, 900]] as const) {
      const water = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), sea)
      water.rotation.x = -Math.PI / 2
      water.position.set(x, -0.045, z)
      group.add(water)
    }
    for (let s = 20; s < this.track.length; s += 48) {
      for (const side of [-1, 1]) {
        const anchor = this.track.pointAt(s, side * (this.track.halfWidth + 22 + Math.random() * 12))
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 13) continue
        const palm = new THREE.Group()
        palm.position.set(anchor.x, anchor.y, anchor.z)
        palm.rotation.y = anchor.yaw
        const height = 6 + Math.random() * 2.5
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, height, 7), trunkMaterial)
        trunk.position.y = height / 2
        palm.add(trunk)
        for (let frond = 0; frond < 7; frond += 1) {
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 3.8), leafMaterial)
          leaf.position.set(0, height - 0.2, 1.25)
          leaf.rotation.y = frond * (Math.PI * 2 / 7)
          leaf.rotation.x = -0.26
          palm.add(leaf)
        }
        group.add(palm)
      }
    }
    return group
  }

  private cityLandmarks(): THREE.Group {
    const group = new THREE.Group()
    const facades = ['#263b61', '#35294f', '#234c5b', '#503253'].map(color =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.28 }),
    )
    const neon = ['#38d6ff', '#f04fff', '#7cffd8'].map(color =>
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    )
    for (let s = 16, i = 0; s < this.track.length; s += 42, i += 1) {
      for (const side of [-1, 1]) {
        const offset = side * (this.track.halfWidth + 24 + (i % 3) * 5)
        const anchor = this.track.pointAt(s, offset)
        if (this.track.distanceToCenter(anchor.x, anchor.z) < this.track.halfWidth + 14) continue
        const height = 13 + ((i * 17 + (side > 0 ? 5 : 0)) % 23)
        const depth = 8 + (i % 3) * 3
        const building = new THREE.Group()
        building.position.set(anchor.x, anchor.y, anchor.z)
        building.rotation.y = anchor.yaw
        const body = new THREE.Mesh(new THREE.BoxGeometry(8 + (i % 2) * 3, height, depth), facades[i % facades.length])
        body.position.y = height / 2
        body.castShadow = true
        building.add(body)
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.34, height * 0.72, 0.12), neon[i % neon.length])
        stripe.position.set(side * 2.2, height * 0.56, depth / 2 + 0.08)
        building.add(stripe)
        const roof = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.35, depth + 0.4), neon[(i + 1) % neon.length])
        roof.position.y = height + 0.2
        building.add(roof)
        group.add(building)
      }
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
    const containerMaterials = ['#d9544d', '#e6a83e', '#347e91', '#647d52'].map(color =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0.08, flatShading: true }),
    )
    const containerGeometry = new THREE.BoxGeometry(4.4, 2.7, 10.5)
    const cranePoints = [0.16, 0.48, 0.78]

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
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.95, 1.25), craneMaterial)
      beam.position.y = 8.7
      beam.castShadow = true
      crane.add(beam)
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
