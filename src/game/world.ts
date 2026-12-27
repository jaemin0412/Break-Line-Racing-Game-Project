import * as THREE from 'three'
import type { Track, TrackSample, TrackShortcut } from './track'

const SKY_TOP = new THREE.Color('#0a0a24')
const SKY_MID = new THREE.Color('#3b2360')
const SKY_LOW = new THREE.Color('#e0788a')
const FOG = new THREE.Color('#2b2049')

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

function grassTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.fillStyle = '#1e3f42'
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < 2600; i += 1) {
    g.fillStyle = `rgba(${20 + Math.random() * 24},${58 + Math.random() * 30},${60 + Math.random() * 26},0.5)`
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
  private readonly startPoint: { x: number; z: number; y: number; grade: number; yaw: number }

  constructor(readonly track: Track, shadowMapSize: number) {
    this.scene.background = FOG.clone()
    this.scene.fog = new THREE.Fog(FOG, 170, 460)
    this.scene.add(new THREE.HemisphereLight('#aab4ff', '#33253f', 1.45))

    this.sun = new THREE.DirectionalLight('#ffc49a', 2.9)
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
      const branchRoad = new THREE.Mesh(strip(track, {
        ...openPath, from: -track.halfWidth, to: track.halfWidth, yFrom: 0.035, yTo: 0.035, uvLength: 9,
      }), asphalt)
      branchRoad.receiveShadow = true
      this.scene.add(branchRoad)
      for (const side of [-1, 1]) {
        this.scene.add(new THREE.Mesh(strip(track, {
          ...openPath,
          from: side * (track.halfWidth - 0.85), to: side * (track.halfWidth - 0.5),
          yFrom: 0.06, yTo: 0.06,
        }), shortcutEdge))
        const endGaps: [number, number][] = [[0, 9], [shortcut.length - 9, shortcut.length]]
        const offset = side * (track.halfWidth + 2.1)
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
    this.scene.add(this.trees())
    this.scene.add(this.pylons())
    this.scene.add(this.hills())
    this.scene.add(this.harborLandmarks())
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

  private sky(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(650, 32, 16)
    const position = geometry.getAttribute('position')
    const colors = new Float32Array(position.count * 3)
    const color = new THREE.Color()
    for (let i = 0; i < position.count; i += 1) {
      const h = position.getY(i) / 650
      if (h >= 0) color.copy(SKY_MID).lerp(SKY_TOP, Math.min(1, h * 1.35))
      else color.copy(SKY_MID).lerp(SKY_LOW, Math.min(1, -h * 3.2))
      colors.set([color.r, color.g, color.b], i * 3)
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }))
  }

  private ground(): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 900),
      new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1, metalness: 0 }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -0.06
    mesh.receiveShadow = true
    return mesh
  }

  private shortcutSign(shortcut: TrackShortcut): THREE.Group {
    const group = new THREE.Group()
    const sample = shortcut.samples[Math.min(7, shortcut.samples.length - 1)]
    const span = this.track.halfWidth + 1.1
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

  private trees(): THREE.Group {
    const group = new THREE.Group()
    const count = 150
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.34, 2.4, 6), new THREE.MeshStandardMaterial({ color: '#3a2b34', roughness: 1 }), count)
    const leaves = new THREE.InstancedMesh(new THREE.ConeGeometry(1.9, 5.6, 7), new THREE.MeshStandardMaterial({ color: '#2f6d63', roughness: 0.95, flatShading: true }), count)
    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    let placed = 0
    let guard = 0
    while (placed < count && guard < count * 30) {
      guard += 1
      const angle = Math.random() * Math.PI * 2
      const radius = 40 + Math.random() * 230
      const x = Math.cos(angle) * radius
      const z = Math.sin(angle) * radius
      if (this.track.distanceToCenter(x, z) < this.track.halfWidth + 11) continue
      const size = 0.7 + Math.random() * 0.9
      rotation.setFromAxisAngle(up, Math.random() * Math.PI * 2)
      position.set(x, 1.2 * size, z)
      scale.set(size, size, size)
      trunk.setMatrixAt(placed, matrix.compose(position, rotation, scale))
      position.set(x, 2.2 * size + 2.6 * size, z)
      leaves.setMatrixAt(placed, matrix.compose(position, rotation, scale))
      placed += 1
    }
    trunk.count = placed
    leaves.count = placed
    trunk.castShadow = leaves.castShadow = true
    trunk.receiveShadow = leaves.receiveShadow = true
    group.add(trunk, leaves)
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

  private hills(): THREE.Group {
    const group = new THREE.Group()
    const material = new THREE.MeshStandardMaterial({ color: '#1d1838', roughness: 1, flatShading: true })
    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.2
      const radius = 300 + Math.random() * 130
      const height = 45 + Math.random() * 75
      const hill = new THREE.Mesh(new THREE.ConeGeometry(height * 0.75, height, 5), material)
      hill.position.set(Math.cos(angle) * radius, height / 2 - 6, Math.sin(angle) * radius)
      hill.rotation.y = Math.random() * Math.PI
      group.add(hill)
    }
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
