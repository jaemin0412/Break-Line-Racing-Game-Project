import * as THREE from 'three'
import { instances, placed, scatter, sceneryScale, seededRandom } from './scenery'
import { facadeMaterial } from './surfaces'
import type { Terrain } from './terrain'
import type { Track } from './track'

type Building = { x: number; y: number; z: number; yaw: number; width: number; depth: number; height: number; round: boolean; clearance: number }

const WALLS = ['#4a5472', '#5a4c70', '#3f5d6d', '#6a5264', '#59606f', '#3a4560']
const NEON = ['#38d6ff', '#f04fff', '#7cffd8', '#ff8a4c', '#ff4f8b', '#ffe45c']
/** 건물이 비탈에서 뜨지 않게 땅속으로 내리는 깊이. 상점 셰이더의 바닥 높이와 같아야 한다. */
const SKIRT = 6
const SHOP_HEIGHT = 5.2

/** 세로 간판 글자. 한 장에 모아 인스턴스마다 다른 칸을 쓴다. */
const SIGNS: [string, string, string][] = [
  ['네온', '#38e0ff', '#0a1730'], ['라멘', '#ff5a4a', '#2a0910'], ['호텔', '#ff5fd0', '#260a2c'], ['오락실', '#8dff9c', '#07231b'],
  ['TURBO', '#ffd84a', '#2a1a06'], ['24H', '#ffffff', '#3a0c22'], ['카페', '#ffb35c', '#24120a'], ['노래방', '#b38bff', '#150b33'],
]

function signAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const g = canvas.getContext('2d')!
  const cell = canvas.width / SIGNS.length
  SIGNS.forEach(([text, color, back], i) => {
    g.fillStyle = back
    g.fillRect(i * cell, 0, cell, canvas.height)
    g.strokeStyle = color
    g.lineWidth = 7
    g.strokeRect(i * cell + 10, 10, cell - 20, canvas.height - 20)
    g.fillStyle = color
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const step = (canvas.height - 60) / text.length
    g.font = `800 ${Math.min(96, step * 0.92)}px sans-serif`
    ;[...text].forEach((letter, k) => g.fillText(letter, (i + 0.5) * cell, 30 + step * (k + 0.5)))
  })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

const cityTime = { value: 0 }

/** 켜진 간판. `aCell`이 아틀라스의 칸이고, 몇 개는 가끔 깜빡인다. */
function signMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ map: signAtlas(), toneMapped: false })
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = cityTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCell; varying float vCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvCell = aCell; vMapUv.x = (vMapUv.x + aCell) / ${SIGNS.length.toFixed(1)};`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; varying float vCell;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float flicker = vCell > 4.5 && vCell < 5.5 ? step(0.12, fract(sin(floor(uTime * 9.0)) * 43.7)) * 0.5 + 0.5 : 1.0;
        diffuseColor.rgb *= 1.25 * flicker;`)
  }
  material.customProgramCacheKey = () => 'neon-sign'
  return material
}

/** 건물 벽면의 대형 전광판. 그림 파일 없이 색 띠와 파형이 천천히 바뀐다. */
function screenMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ toneMapped: false })
  material.defines = { USE_UV: '' }
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = cityTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCell; varying float vCell;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCell = aCell;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; varying float vCell;')
      .replace('#include <map_fragment>', /* glsl */`
        vec2 dots = vUv * vec2(96.0, 60.0);
        float seed = vCell * 1.7;
        float clock = uTime * 0.16 + seed;
        float show = floor(clock);
        float mode = mod(show + vCell, 3.0);
        vec3 inkA = 0.5 + 0.5 * cos(6.283 * (vec3(0.0, 0.33, 0.67) + show * 0.23 + seed));
        vec3 inkB = 0.5 + 0.5 * cos(6.283 * (vec3(0.5, 0.8, 0.1) + show * 0.31 + seed));
        vec2 p = vUv - 0.5;
        float shape = mode < 0.5 ? smoothstep(0.02, 0.0, abs(length(p * vec2(1.6, 1.0)) - fract(uTime * 0.35) * 0.8) - 0.035)
          : mode < 1.5 ? step(0.5, fract((vUv.x + vUv.y * 0.6) * 4.0 - uTime * 0.5))
          : smoothstep(0.03, 0.0, abs(p.y - sin(vUv.x * 13.0 + uTime * 2.2) * 0.2 * sin(vUv.x * 3.14)) - 0.03);
        vec3 picture = mix(inkA * 0.16, mix(inkA, inkB, vUv.x) * 1.15, shape);
        picture *= smoothstep(0.0, 0.06, fract(clock)) * 0.9 + 0.1;
        // 가까이서만 발광 소자의 점이 보인다.
        vec2 w = fwidth(dots);
        float led = mix(smoothstep(0.52, 0.34, length(fract(dots) - 0.5)) * 1.5, 1.0, smoothstep(0.25, 0.6, max(w.x, w.y)));
        float edge = step(0.018, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
        diffuseColor.rgb = picture * led * edge;`)
  }
  material.customProgramCacheKey = () => 'neon-screen'
  return material
}

/** 건물 사이 하늘길을 오가는 비행 차량. 위치는 모두 셰이더가 계산한다. */
function airTraffic(center: { x: number; z: number }, reach: number, random: () => number): THREE.InstancedMesh {
  const count = 90
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const lanes = Array.from({ length: 7 }, (_, i) => ({ angle: (i % 2 === 0 ? 0.35 : 1.92) + random() * 0.12, offset: (random() - 0.5) * reach * 1.5, height: 46 + i * 7, speed: (i % 3 === 0 ? -1 : 1) * (15 + random() * 11) }))
  const lane = new Float32Array(count * 4)
  const extra = new Float32Array(count * 2)
  for (let i = 0; i < count; i += 1) {
    const { angle, offset, height, speed } = lanes[i % lanes.length]
    lane.set([angle, offset, height + (random() - 0.5) * 3, speed], i * 4)
    extra.set([random(), random()], i * 2)
  }
  geometry.setAttribute('aLane', new THREE.InstancedBufferAttribute(lane, 4))
  geometry.setAttribute('aExtra', new THREE.InstancedBufferAttribute(extra, 2))
  const material = new THREE.MeshBasicMaterial({ toneMapped: false })
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = cityTime
    shader.uniforms.uArea = { value: new THREE.Vector3(center.x, center.z, reach * 2.6) }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aLane; attribute vec2 aExtra; uniform float uTime; uniform vec3 uArea; varying vec3 vBody; varying float vTail;')
      .replace('#include <begin_vertex>', /* glsl */`
        float run = (fract(aExtra.x + uTime * aLane.w / uArea.z) - 0.5) * uArea.z;
        vec2 ahead = vec2(sin(aLane.x), cos(aLane.x));
        vec3 body = position * vec3(1.7, 0.75, 4.2);
        vec3 transformed = vec3(body.x * ahead.y + body.z * ahead.x + uArea.x + ahead.x * run + ahead.y * aLane.y,
          aLane.z + body.y + sin(uTime * 0.7 + aExtra.y * 40.0) * 0.5,
          -body.x * ahead.x + body.z * ahead.y + uArea.y + ahead.y * run - ahead.x * aLane.y);
        vBody = position;
        vTail = position.z * sign(aLane.w);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody; varying float vTail;')
      .replace('#include <map_fragment>', /* glsl */`
        float lamp = step(0.49, abs(vBody.z));
        float under = step(vBody.y, -0.49);
        diffuseColor.rgb = mix(vec3(0.02, 0.03, 0.05), vTail > 0.0 ? vec3(1.3, 1.25, 1.05) : vec3(1.4, 0.12, 0.1), lamp);
        diffuseColor.rgb += under * vec3(0.05, 0.4, 0.6);`)
  }
  material.customProgramCacheKey = () => 'air-traffic'
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  for (let i = 0; i < count; i += 1) mesh.setMatrixAt(i, new THREE.Matrix4())
  mesh.frustumCulled = false
  return mesh
}

/** 건물이 가장 가까운 도로를 바라보는 면. `along`은 그 면의 폭, `out`은 중심에서 면까지의 거리다. */
function roadFace(track: Track, b: Building): { nx: number; nz: number; yaw: number; along: number; out: number } {
  const road = track.pointAt(track.nearest(b.x, b.z, track.id).pathS, 0)
  const toRoad = Math.atan2(road.x - b.x, road.z - b.z)
  const quarter = Math.round((toRoad - b.yaw) / (Math.PI / 2))
  const yaw = b.yaw + quarter * Math.PI / 2
  const side = Math.abs(quarter) % 2 === 1
  return { nx: Math.sin(yaw), nz: Math.cos(yaw), yaw, along: side ? b.depth : b.width, out: (side ? b.width : b.depth) / 2 }
}

function addCells(mesh: THREE.InstancedMesh, cells: readonly number[]): THREE.InstancedMesh {
  mesh.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 1))
  return mesh
}

/** 네온 제티의 도시. 층이 좁아지는 고층, 둥근 타워, 1층 상점, 간판과 전광판, 하늘길을 만든다. */
export function neonCity(track: Track, terrain: Terrain): THREE.Group {
  const group = new THREE.Group()
  const random = seededRandom(150)
  const spread = sceneryScale(track.length)
  const buildings: Building[] = []
  for (const spot of scatter(terrain, Math.round(480 * spread), 24, 300, random)) {
    if (buildings.length >= 165 * spread) break
    const clearance = terrain.clearanceAt(spot.x, spot.z)
    const round = random() < 0.14
    const width = 11 + random() * 14
    const depth = round ? width : 11 + random() * 14
    const radius = Math.hypot(width, depth) / 2
    if (clearance < radius + 9) continue
    if (buildings.some(other => Math.hypot(other.x - spot.x, other.z - spot.z) < radius + Math.hypot(other.width, other.depth) / 2 + 2)) continue
    // 도로 가까이는 낮은 건물, 뒤로 갈수록 고층이 되도록 한다.
    const height = 26 + 104 * random() ** 1.7 * (0.35 + 0.65 * Math.min(1, clearance / 150))
    buildings.push({ x: spot.x, y: spot.y, z: spot.z, yaw: Math.round(random() * 3) * 0.12, width, depth, height, round, clearance })
  }

  const boxes: THREE.Matrix4[] = []
  const boxColors: THREE.Color[] = []
  const drums: THREE.Matrix4[] = []
  const drumColors: THREE.Color[] = []
  const shops: THREE.Matrix4[] = []
  const shopColors: THREE.Color[] = []
  const metal: THREE.Matrix4[] = []
  const tanks: THREE.Matrix4[] = []
  const glow: THREE.Matrix4[] = []
  const glowColors: THREE.Color[] = []
  const signs: THREE.Matrix4[] = []
  const signCells: number[] = []
  const screens: THREE.Matrix4[] = []
  const screenCells: number[] = []
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]

  for (const b of buildings) {
    const color = new THREE.Color(pick(WALLS))
    const neon = new THREE.Color(pick(NEON))
    const body = (top: number, inset: number) => {
      const matrix = placed(b.x, b.y - SKIRT + (top + SKIRT) / 2, b.z, b.yaw, b.width * inset, top + SKIRT, b.depth * inset)
      ;(b.round ? drums : boxes).push(matrix)
      ;(b.round ? drumColors : boxColors).push(color)
    }
    const light = (x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number) => {
      glow.push(placed(x, y, z, yaw, sx, sy, sz))
      glowColors.push(neon)
    }
    // 높을수록 위로 갈수록 좁아지는 단을 쌓는다.
    const tiers: [number, number][] = b.height > 74 ? [[0.52, 1], [0.8, 0.78], [1, 0.54]] : b.height > 45 ? [[0.7, 1], [1, 0.7]] : [[1, 1]]
    for (const [top, inset] of tiers) {
      body(b.height * top, inset)
      const y = b.y + b.height * top
      // 옥상 난간
      if (!b.round) for (const side of [-1, 1]) {
        metal.push(placed(b.x + Math.cos(b.yaw) * side * b.width * inset / 2, y + 0.45, b.z - Math.sin(b.yaw) * side * b.width * inset / 2, b.yaw, 0.35, 0.9, b.depth * inset + 0.35))
        metal.push(placed(b.x + Math.sin(b.yaw) * side * b.depth * inset / 2, y + 0.45, b.z + Math.cos(b.yaw) * side * b.depth * inset / 2, b.yaw, b.width * inset + 0.35, 0.9, 0.35))
      }
    }
    const inset = tiers[tiers.length - 1][1]
    const top = b.y + b.height
    const at = (u: number, v: number) => ({ x: b.x + Math.cos(b.yaw) * u + Math.sin(b.yaw) * v, z: b.z - Math.sin(b.yaw) * u + Math.cos(b.yaw) * v })
    const half = { u: b.width * inset * 0.3, v: b.depth * inset * 0.3 }
    for (let i = 0; i < 2; i += 1) {
      const unit = at((random() - 0.5) * 2 * half.u, (random() - 0.5) * 2 * half.v)
      metal.push(placed(unit.x, top + 0.8, unit.z, b.yaw, 1.8 + random() * 1.8, 1.6, 1.6 + random() * 1.4))
    }
    if (b.height < 48 && random() < 0.5) {
      const spot = at(half.u * 0.7, -half.v * 0.7)
      tanks.push(placed(spot.x, top + 2.2, spot.z, 0, 2.6, 2.8, 2.6))
    }
    if (b.height > 60) {
      metal.push(placed(b.x, top + 6, b.z, 0, 0.3, 12, 0.3))
      glow.push(placed(b.x, top + 12.2, b.z, 0, 0.55, 0.55, 0.55))
      glowColors.push(new THREE.Color('#ff2a3c'))
    }
    // 옥상 조명 띠는 지붕 전체가 아니라 가장자리만 두른다.
    if (!b.round && random() < 0.5) for (const side of [-1, 1]) {
      const a = at(side * (b.width * inset / 2 + 0.2), 0)
      light(a.x, top - 0.5, a.z, b.yaw, 0.14, 0.4, b.depth * inset + 0.5)
      const c = at(0, side * (b.depth * inset / 2 + 0.2))
      light(c.x, top - 0.5, c.z, b.yaw, b.width * inset + 0.5, 0.4, 0.14)
    }
    // 모서리를 따라 올라가는 세로 조명
    if (!b.round && b.height > 40 && random() < 0.4) for (const [su, sv] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) {
      const corner = at(su * (b.width / 2 + 0.05), sv * (b.depth / 2 + 0.05))
      const height = b.height * tiers[0][0]
      light(corner.x, b.y + height / 2 + 2, corner.z, b.yaw, 0.22, height - 6, 0.22)
    }
    if (b.round) {
      // 둥근 타워는 층 사이에 빛나는 고리를 두른다.
      const rings = Math.max(1, Math.floor(b.height / 26))
      for (let i = 1; i <= rings; i += 1) for (let k = 0; k < 16; k += 1) {
        const angle = k / 16 * Math.PI * 2
        const ringInset = tiers.find(([level]) => i / (rings + 0.2) <= level)?.[1] ?? 1
        const radius = b.width * ringInset / 2 + 0.12
        light(b.x + Math.sin(angle) * radius, b.y + b.height * i / (rings + 0.2), b.z + Math.cos(angle) * radius, angle, radius * 0.4, 0.28, 0.14)
      }
      continue
    }
    if (b.clearance > 120) continue

    shops.push(placed(b.x, b.y - SKIRT + (SHOP_HEIGHT + SKIRT) / 2, b.z, b.yaw, b.width + 1, SHOP_HEIGHT + SKIRT, b.depth + 1))
    shopColors.push(new THREE.Color(pick(WALLS)).multiplyScalar(0.8))
    const face = roadFace(track, b)
    const place = (along: number, out: number, y: number) => ({ x: b.x + face.nx * (face.out + out) + face.nz * along, y: b.y + y, z: b.z + face.nz * (face.out + out) - face.nx * along })
    const wall = b.height * tiers[0][0]
    if (face.along > 14 && wall > 24 && random() < 0.42) {
      const width = Math.min(face.along - 3, 15)
      const height = width * 0.58
      const middle = place(0, 0.5, Math.min(wall - height / 2 - 2, 15 + random() * 8))
      screens.push(placed(middle.x, middle.y, middle.z, face.yaw, width, height, 0.5))
      screenCells.push(screenCells.length)
    } else {
      // 벽에서 튀어나온 세로 간판은 도로 앞뒤 어느 쪽에서도 읽힌다.
      const count = 1 + Math.floor(random() * 2)
      for (let i = 0; i < count; i += 1) {
        const height = 7 + random() * 3
        const spot = place((i === 0 ? 1 : -1) * (face.along / 2 - 1), 1.35, 7 + height / 2 + random() * 4)
        signs.push(placed(spot.x, spot.y, spot.z, face.yaw + Math.PI / 2, height * 0.26, height, 0.35))
        signCells.push(Math.floor(random() * SIGNS.length))
        const arm = place((i === 0 ? 1 : -1) * (face.along / 2 - 1), 0.2, 9)
        metal.push(placed(arm.x, spot.y + height * 0.3, arm.z, face.yaw, 0.16, 0.16, 1.2))
      }
    }
  }

  const unit = () => new THREE.BoxGeometry(1, 1, 1)
  const dark = new THREE.MeshStandardMaterial({ color: '#3d4452', roughness: 0.7, metalness: 0.35 })
  const facade = { lit: 0.4, glow: 0.85 }
  group.add(instances(unit(), facadeMaterial(facade), boxes, true, boxColors))
  if (drums.length) group.add(instances(new THREE.CylinderGeometry(0.5, 0.5, 1, 32), facadeMaterial({ ...facade, round: true }), drums, true, drumColors))
  if (shops.length) group.add(instances(unit(), facadeMaterial({ lit: 1, glow: 1, shop: true }), shops, false, shopColors))
  group.add(instances(unit(), dark, metal, false))
  if (tanks.length) group.add(instances(new THREE.CylinderGeometry(0.5, 0.5, 1, 14), dark, tanks, false))
  group.add(instances(unit(), new THREE.MeshBasicMaterial({ toneMapped: false }), glow, false, glowColors))
  if (signs.length) group.add(addCells(instances(unit(), signMaterial(), signs, false), signCells))
  if (screens.length) group.add(addCells(instances(unit(), screenMaterial(), screens, false), screenCells))

  const xs = track.samples.map(sample => sample.x)
  const zs = track.samples.map(sample => sample.z)
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  group.add(airTraffic({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }, Math.max(maxX - minX, maxZ - minZ) / 2 + 60, random))
  return group
}

/** 간판, 전광판, 하늘길의 시계. 렌더할 때마다 부른다. */
export function animateNeonCity(seconds: number): void {
  cityTime.value = seconds % 3600
}
