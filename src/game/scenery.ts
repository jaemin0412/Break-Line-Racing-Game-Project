import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { fbm, SEA_LEVEL, valueNoise, type Terrain } from './terrain'
import type { Track } from './track'

/** 같은 코스는 언제나 같은 풍경이 되도록 하는 난수. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Spot = { x: number; y: number; z: number; yaw: number; scale: number; roll: number }

/** 도로 가장자리에서 `near`~`far` 사이, 물 밖에 소품 자리를 고른다. */
export function scatter(terrain: Terrain, count: number, near: number, far: number, random: () => number, accept?: (x: number, y: number, z: number) => boolean): Spot[] {
  const spots: Spot[] = []
  const { xs, zs } = terrain
  const x0 = xs[0]
  const z0 = zs[0]
  const spanX = xs[xs.length - 1] - x0
  const spanZ = zs[zs.length - 1] - z0
  for (let tries = 0; spots.length < count && tries < count * 60; tries += 1) {
    const x = x0 + random() * spanX
    const z = z0 + random() * spanZ
    const clearance = terrain.clearanceAt(x, z)
    if (clearance < near || clearance > far) continue
    const y = terrain.heightAt(x, z)
    if (y < SEA_LEVEL + 0.7 || (accept && !accept(x, y, z))) continue
    spots.push({ x, y, z, yaw: random() * Math.PI * 2, scale: random(), roll: random() })
  }
  return spots
}

/** 소품 개수에 곱하는 값. 개수는 1.5km 코스에 맞춰 정해 두었다. */
export const sceneryScale = (length: number): number => Math.max(1, Math.min(2, length / 1500))

export function slopeAt(terrain: Terrain, x: number, z: number): number {
  const reach = 2.5
  return Math.hypot(terrain.heightAt(x + reach, z) - terrain.heightAt(x - reach, z), terrain.heightAt(x, z + reach) - terrain.heightAt(x, z - reach)) / (reach * 2)
}

export function instances(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], matrices: readonly THREE.Matrix4[], shadow: boolean, colors?: readonly THREE.Color[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length)
  matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
  colors?.forEach((color, index) => mesh.setColorAt(index, color))
  mesh.instanceMatrix.needsUpdate = true
  mesh.castShadow = shadow
  mesh.receiveShadow = shadow
  mesh.computeBoundingBox()
  mesh.computeBoundingSphere()
  return mesh
}

const placer = new THREE.Object3D()
export function placed(x: number, y: number, z: number, yaw: number, sx: number, sy = sx, sz = sx, pitch = 0, roll = 0): THREE.Matrix4 {
  placer.position.set(x, y, z)
  placer.rotation.set(pitch, yaw, roll, 'YXZ')
  placer.scale.set(sx, sy, sz)
  placer.updateMatrix()
  return placer.matrix.clone()
}

/** 구를 노이즈로 깎아 만든 바위. 바닥은 땅에 묻히도록 평평하다. */
export function boulderGeometry(seed: number, jag: number): THREE.BufferGeometry {
  const source = new THREE.IcosahedronGeometry(1, 5)
  source.deleteAttribute('uv')
  source.deleteAttribute('normal')
  const geometry = mergeVertices(source, 1e-4)
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    const broad = fbm(x * 1.3 + seed * 7.7 + y * 0.9, z * 1.3 - y * 1.1 + seed * 3.1, 3)
    const crag = 1 - Math.abs(valueNoise(x * 3.1 + seed + y * 2.3, z * 3.1 - y * 1.7) * 2 - 1)
    const radius = 0.62 + broad * 0.62 - crag * jag * 0.28
    position.setXYZ(i, x * radius, Math.max(-0.35, y * radius), z * radius)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** 지층이 층층이 드러난 사암 기둥. 높이와 반지름은 1이고 바닥이 y=0이다. */
export function butteGeometry(seed: number): THREE.BufferGeometry {
  const around = 28
  const rows = 26
  const positions: number[] = []
  const indices: number[] = []
  for (let row = 0; row <= rows; row += 1) {
    const v = row / rows
    const layer = valueNoise(v * 11 + seed * 5.3, seed) * 0.2 + valueNoise(v * 27, seed + 4) * 0.07
    const talus = Math.max(0, 0.32 - v) * 1.5
    const profile = 0.6 + talus + layer - v * 0.1
    for (let i = 0; i < around; i += 1) {
      const angle = (i / around) * Math.PI * 2
      const cx = Math.cos(angle)
      const cz = Math.sin(angle)
      const wobble = 0.68 + fbm(cx * 1.5 + seed * 9, cz * 1.5 + v * 0.5, 3) * 0.66
      const radius = profile * wobble
      positions.push(cx * radius, v + (row === rows ? (valueNoise(cx * 2 + seed, cz * 2) - 0.5) * 0.04 : 0), cz * radius)
      if (row === rows) continue
      const a = row * around + i
      const b = row * around + ((i + 1) % around)
      indices.push(a, a + around, b, b, a + around, b + around)
    }
  }
  const top = positions.length / 3
  positions.push(0, 1.02, 0)
  for (let i = 0; i < around; i += 1) indices.push(rows * around + i, top, rows * around + ((i + 1) % around))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function leafCanvas(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.premultiplyAlpha = true
  return texture
}

function cardMaterial(map: THREE.Texture, color = '#ffffff', upright = false): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, color, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9 })
  // 투명한 부분의 검은색이 가장자리로 번지지 않도록 미리 곱한 알파를 나눠 되돌린다.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb /= pow(max(diffuseColor.a, 0.1), 2.2);')
    // 양면 재질은 뒷면 법선을 뒤집어 풀의 절반이 검게 보인다. 풀은 어느 쪽에서 봐도 위를 향한 법선을 쓴다.
    if (upright) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', 'normal = normalize(vNormal);')
  }
  material.customProgramCacheKey = () => (upright ? 'leaf-card-up' : 'leaf-card')
  return material
}

/** 풀 포기 카드. 법선을 위로 세워 지면과 밝기가 이어진다. */
export function grassTuft(tones: readonly string[], random: () => number): { geometry: THREE.BufferGeometry; material: THREE.Material } {
  const map = leafCanvas(128, 128, g => {
    for (let i = 0; i < 54; i += 1) {
      const x = 14 + random() * 100
      const height = 45 + random() * 78
      const bend = (random() - 0.5) * 52
      g.strokeStyle = tones[Math.floor(random() * tones.length)]
      g.lineWidth = 1.6 + random() * 2.4
      g.beginPath()
      g.moveTo(x, 128)
      g.quadraticCurveTo(x + bend * 0.2, 128 - height * 0.6, x + bend, 128 - height)
      g.stroke()
    }
  })
  const cards = [0, 1, 2].map(i => new THREE.PlaneGeometry(1, 0.8).translate(0, 0.36, 0).rotateY((i * Math.PI) / 3))
  const geometry = mergeGeometries(cards)
  const normal = geometry.getAttribute('normal')
  for (let i = 0; i < normal.count; i += 1) normal.setXYZ(i, 0, 1, 0)
  return { geometry, material: cardMaterial(map, '#b4b4aa', true) }
}

/** 처진 잎이 달린 야자수. 줄기와 잎을 따로 돌려준다. 높이는 1m 줄기 기준이 아니라 실제 7m다. */
export function palmGeometry(random: () => number): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry; leafMaterial: THREE.Material } {
  const height = 7
  const lean = 0.9
  const trunk = new THREE.CylinderGeometry(0.15, 0.3, height, 9, 14).translate(0, height / 2, 0)
  const position = trunk.getAttribute('position')
  for (let i = 0; i < position.count; i += 1) {
    const v = position.getY(i) / height
    const ring = 1 + (Math.round(v * 14) % 2) * 0.12
    position.setXYZ(i, position.getX(i) * ring + lean * v * v, position.getY(i), position.getZ(i) * ring)
  }
  trunk.computeVertexNormals()
  const fronds: THREE.BufferGeometry[] = []
  for (let i = 0; i < 17; i += 1) {
    const length = 2.9 + random() * 0.9
    const frond = new THREE.PlaneGeometry(1.35, length, 2, 7).rotateX(-Math.PI / 2).translate(0, 0, length / 2)
    const p = frond.getAttribute('position')
    const lift = 0.75 - (i % 3) * 0.5 + random() * 0.2
    for (let k = 0; k < p.count; k += 1) {
      const t = p.getZ(k) / length
      p.setY(k, t * lift * length * 0.62 - t * t * length * 0.72 - Math.abs(p.getX(k)) * 0.35)
      p.setZ(k, p.getZ(k) * (0.96 - t * 0.12))
    }
    frond.rotateY((i / 17) * Math.PI * 2 + random() * 0.3).translate(lean, height, 0)
    frond.computeVertexNormals()
    fronds.push(frond)
  }
  const map = leafCanvas(128, 256, g => {
    g.lineCap = 'round'
    for (let i = 0; i < 46; i += 1) {
      const y = 6 + i * 5.3
      const reach = 58 * Math.sin(Math.min(1, (y + 24) / 150) * Math.PI * 0.5) * (y > 200 ? (262 - y) / 62 : 1)
      for (const side of [-1, 1]) {
        g.strokeStyle = ['#3f6b35', '#527f3c', '#335a31', '#6b8a42'][(i + (side > 0 ? 1 : 0)) % 4]
        g.lineWidth = 3.6
        g.beginPath()
        g.moveTo(64, y)
        g.lineTo(64 + side * reach, y - 13)
        g.stroke()
      }
    }
    g.strokeStyle = '#8c8a4c'
    g.lineWidth = 4
    g.beginPath()
    g.moveTo(64, 0)
    g.lineTo(64, 256)
    g.stroke()
  })
  return { trunk, leaves: mergeGeometries(fronds), leafMaterial: cardMaterial(map) }
}

/** 잎이 둥글게 뭉친 활엽수, 높이 약 8.5m. */
export function oakGeometry(random: () => number): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry; leafMaterial: THREE.Material } {
  const trunk = mergeGeometries([
    new THREE.CylinderGeometry(0.2, 0.42, 4.4, 7).translate(0, 2.2, 0),
    new THREE.CylinderGeometry(0.08, 0.17, 2.6, 5).translate(0, 1.3, 0).rotateZ(0.7).translate(0, 3.4, 0),
    new THREE.CylinderGeometry(0.08, 0.17, 2.4, 5).translate(0, 1.2, 0).rotateZ(-0.6).rotateY(0.8).translate(0, 3.6, 0),
  ])
  const clumps = [[0, 6.5, 0, 2.3], [1.7, 5.4, 0.4, 1.7], [-1.6, 5.5, -0.5, 1.8], [0.3, 5.3, 1.7, 1.6], [-0.2, 5.2, -1.7, 1.7]]
  const cards: THREE.BufferGeometry[] = []
  for (const [cx, cy, cz, radius] of clumps) {
    for (let i = 0; i < 9; i += 1) {
      const up = 1 - 2 * (i + 0.5) / 9
      const turn = i * 2.4 + random()
      const flat = Math.sqrt(1 - up * up)
      const out = new THREE.Vector3(Math.cos(turn) * flat, up, Math.sin(turn) * flat)
      const card = new THREE.PlaneGeometry(radius * 1.55, radius * 1.55).rotateZ(random() * 6.28)
      card.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), out)).translate(cx + out.x * radius * 0.6, cy + out.y * radius * 0.6, cz + out.z * radius * 0.6)
      // 잎 한 장이 아니라 둥근 덩어리처럼 빛을 받게 한다.
      const [position, normal] = [card.getAttribute('position'), card.getAttribute('normal')]
      for (let k = 0; k < normal.count; k += 1) {
        const n = new THREE.Vector3(position.getX(k), position.getY(k) - 5.2, position.getZ(k)).normalize()
        normal.setXYZ(k, n.x, n.y, n.z)
      }
      cards.push(card)
    }
  }
  const map = leafCanvas(128, 128, g => {
    for (let i = 0; i < 210; i += 1) {
      const angle = random() * 6.28
      const reach = Math.sqrt(random()) * 54
      g.fillStyle = ['#4f7f33', '#64963e', '#3f6c2c', '#7aa84a'][Math.floor(random() * 4)]
      g.beginPath()
      g.ellipse(64 + Math.cos(angle) * reach, 64 + Math.sin(angle) * reach, 7, 3.8, random() * 3.14, 0, 6.28)
      g.fill()
    }
  })
  return { trunk, leaves: mergeGeometries(cards), leafMaterial: cardMaterial(map) }
}

/** 층층이 처진 가지로 된 침엽수, 높이 8m. `snow`면 가지 위에 눈이 얹힌다. */
export function pineGeometry(random: () => number, snow: boolean): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry; leafMaterial: THREE.Material } {
  const height = 8
  const trunk = new THREE.CylinderGeometry(0.05, 0.2, height, 6).translate(0, height / 2, 0)
  const branches: THREE.BufferGeometry[] = []
  for (let layer = 0; layer < 11; layer += 1) {
    const v = layer / 10
    const length = 2.15 * (1 - v) ** 0.85 + 0.32
    const amount = layer > 8 ? 4 : 6
    for (let i = 0; i < amount; i += 1) {
      const branch = new THREE.PlaneGeometry(length * 0.95, length, 2, 2).rotateX(-Math.PI / 2).translate(0, 0, length / 2)
      const p = branch.getAttribute('position')
      for (let k = 0; k < p.count; k += 1) {
        const t = p.getZ(k) / length
        p.setY(k, -t * t * length * 0.42 - Math.abs(p.getX(k)) * 0.34)
      }
      branch.rotateY((i / amount) * Math.PI * 2 + layer * 0.7 + random() * 0.35).translate(0, 1.1 + v * (height - 1.35), 0)
      branch.computeVertexNormals()
      branches.push(branch)
    }
  }
  const map = leafCanvas(128, 128, g => {
    g.lineCap = 'round'
    for (let i = 0; i < 25; i += 1) {
      const y = i * 5.2
      const reach = (1 - (128 - y) / 150) * 62
      for (const side of [-1, 1]) {
        g.strokeStyle = ['#23423a', '#2f5244', '#1c372f'][i % 3]
        g.lineWidth = 5.5
        g.beginPath()
        g.moveTo(64, y)
        g.lineTo(64 + side * reach, y - 16)
        g.stroke()
        if (!snow || i % 4 === 3) continue
        g.strokeStyle = 'rgba(232,242,248,.88)'
        g.lineWidth = 3.4
        g.beginPath()
        g.moveTo(64 + side * reach * 0.1, y - 2)
        g.lineTo(64 + side * reach * 0.8, y - 14)
        g.stroke()
      }
    }
  })
  return { trunk, leaves: mergeGeometries(branches), leafMaterial: cardMaterial(map) }
}

const PERSON_TONES = ['#d8584a', '#e7e3da', '#3f6fa8', '#e2b23f', '#38424f', '#5d9a74', '#c97fa5', '#7b5fa3']

/** 지붕 있는 관중석. +x 방향이 도로를 등진 쪽이고 원점은 도로 쪽 아래 가운데다. */
function grandstand(length: number, random: () => number, bannerMap: THREE.Texture, night: boolean): THREE.Group {
  const group = new THREE.Group()
  const rows = 9
  const depth = 1.05
  const rise = 0.55
  const base = 1.5
  const concrete: THREE.BufferGeometry[] = []
  const steel: THREE.BufferGeometry[] = []
  const block = (list: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) =>
    list.push(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z))
  for (let row = 0; row < rows; row += 1) {
    const top = base + row * rise
    block(concrete, depth, top + 5, length, row * depth + depth / 2, (top - 5) / 2, 0)
  }
  const back = rows * depth
  const roofY = base + rows * rise + 3.1
  for (let z = -length / 2; z <= length / 2 + 0.01; z += length / 6) {
    block(steel, 0.24, roofY + 5, 0.24, back + 0.3, (roofY - 5) / 2, z)
    block(steel, 10.6, 0.22, 0.18, back - 4.6, roofY + 0.05, z, -0.07)
    block(steel, 5.2, 0.14, 0.14, back - 2.1, roofY - 0.95, z, 0.36)
  }
  for (const z of [-length / 2, length / 2]) block(steel, back, 0.08, 0.08, back / 2, base + rows * rise * 0.5 + 1, z, Math.atan2(rise, depth))
  block(steel, 0.06, 0.06, length, 0.04, base + 1, 0)
  const concreteMesh = new THREE.Mesh(mergeGeometries(concrete), new THREE.MeshStandardMaterial({ color: '#8d9196', roughness: 0.92 }))
  const steelMesh = new THREE.Mesh(mergeGeometries(steel), new THREE.MeshStandardMaterial({ color: '#d5d9de', roughness: 0.45, metalness: 0.6 }))
  const roof = new THREE.Mesh(new THREE.BoxGeometry(11, 0.16, length + 1).rotateZ(-0.07).translate(back - 4.6, roofY + 0.25, 0), new THREE.MeshStandardMaterial({ color: '#c9433f', roughness: 0.5, metalness: 0.25 }))
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(length, 1.15).rotateY(-Math.PI / 2).translate(-0.03, base - 0.75, 0), new THREE.MeshStandardMaterial({ map: bannerMap, emissiveMap: bannerMap, emissive: '#ffffff', emissiveIntensity: night ? 0.7 : 0.05, roughness: 0.6 }))
  for (const mesh of [concreteMesh, steelMesh, roof]) mesh.castShadow = mesh.receiveShadow = true
  group.add(concreteMesh, steelMesh, roof, banner)
  if (night) {
    const lamps = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, length * 0.96).translate(back - 6, roofY - 0.02, 0), new THREE.MeshBasicMaterial({ color: '#dff1ff', toneMapped: false }))
    group.add(lamps)
  }

  const person = mergeGeometries([
    new THREE.CapsuleGeometry(0.2, 0.42, 2, 6).translate(0, 0.45, 0),
    new THREE.BoxGeometry(0.34, 0.2, 0.5).translate(-0.2, 0.16, 0),
  ])
  const head = new THREE.IcosahedronGeometry(0.14, 1).translate(0, 1.0, 0)
  const bodies: THREE.Matrix4[] = []
  const tones: THREE.Color[] = []
  const skins: THREE.Color[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let z = -length / 2 + 0.6; z < length / 2 - 0.5; z += 0.72) {
      if (random() < 0.2) continue
      bodies.push(placed(row * depth + 0.62, base + row * rise, z + random() * 0.16, (random() - 0.5) * 0.5, 0.92 + random() * 0.18))
      tones.push(new THREE.Color(PERSON_TONES[Math.floor(random() * PERSON_TONES.length)]))
      skins.push(new THREE.Color(['#e2b08e', '#a9714f', '#6e4a35', '#2a221f'][Math.floor(random() * 4)]))
    }
  }
  group.add(instances(person, new THREE.MeshStandardMaterial({ roughness: 0.9 }), bodies, false, tones))
  group.add(instances(head, new THREE.MeshStandardMaterial({ roughness: 0.8 }), bodies, false, skins))
  return group
}

function standBanner(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 80
  const g = canvas.getContext('2d')!
  const panels: [string, string, string][] = [['#c9302f', '#ffffff', 'BREAK-LINE'], ['#f2f3f5', '#1c2836', 'GRAND PRIX'], ['#16324f', '#ffd34d', 'BREAK-LINE'], ['#f0b429', '#1c2836', 'RACE DAY']]
  for (let i = 0; i < 8; i += 1) {
    const [back, ink, text] = panels[i % 4]
    g.fillStyle = back
    g.fillRect(i * 256, 0, 256, 80)
    g.fillStyle = ink
    g.font = 'italic 800 38px sans-serif'
    g.textAlign = 'center'
    g.fillText(text, i * 256 + 128, 54, 236)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** 출발선 근처와 코스 중간의 빈 자리에 관중석을 놓는다. */
export function grandstands(track: Track, terrain: Terrain, night: boolean): THREE.Group {
  const group = new THREE.Group()
  const random = seededRandom(77)
  const banner = standBanner()
  const length = 30
  let count = 0
  for (const fraction of [0.985, 0.03, 0.06, 0.94, 0.3, 0.36, 0.52, 0.58, 0.72, 0.78]) {
    if (count >= Math.round(4 * sceneryScale(track.length))) break
    for (const side of [1, -1]) {
      const s = track.length * fraction
      const offset = side * (track.halfWidth + 9)
      const anchor = track.pointAt(s, offset)
      let clear = true
      for (let along = -length / 2 - 2; clear && along <= length / 2 + 2; along += 4) {
        for (let deep = 0; clear && deep <= 13; deep += 4) {
          const x = anchor.x + Math.sin(anchor.yaw) * along + Math.cos(anchor.yaw) * side * deep
          const z = anchor.z + Math.cos(anchor.yaw) * along - Math.sin(anchor.yaw) * side * deep
          clear = !track.overRoad(x, z, 5) && terrain.heightAt(x, z) > SEA_LEVEL + 1
        }
      }
      if (!clear) continue
      const stand = grandstand(length, random, banner, night)
      stand.position.set(anchor.x, anchor.y - 0.1, anchor.z)
      stand.rotation.y = anchor.yaw + (side > 0 ? 0 : Math.PI)
      group.add(stand)
      count += 1
      break
    }
  }
  return group
}
