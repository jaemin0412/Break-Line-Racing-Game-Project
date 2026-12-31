// frontend/public/models 의 Tripo 원본을 게임용 GLB로 가공한다. 원본을 새로 받았을 때만 실행하면 된다.
// 게임 실행에는 필요 없는 패키지라 의존성에 넣지 않았다. 빈 폴더에 아래 패키지를 설치하고 MODEL_TOOLS 로 넘긴다.
//   npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer
//   $env:MODEL_TOOLS = "C:\경로\node_modules"; node scripts/build-vehicle-models.mjs
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tools = createRequire(join(resolve(process.env.MODEL_TOOLS ?? join(root, 'node_modules')), 'index.js'))
const load = name => import(pathToFileURL(tools.resolve(name)).href)
const { Document, NodeIO } = await load('@gltf-transform/core')
const { ALL_EXTENSIONS, EXTTextureWebP } = await load('@gltf-transform/extensions')
const { dequantize, quantize, prune } = await load('@gltf-transform/functions')
const { MeshoptDecoder, MeshoptSimplifier } = await load('meshoptimizer')
await MeshoptDecoder.ready
await MeshoptSimplifier.ready

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })

/** 원본을 읽어 정점을 월드 좌표로 편다. `turn`은 차 앞쪽이 +Z가 되도록 돌리는 함수다. */
async function readSource(file, turn) {
  const document = await io.read(join(root, 'frontend/public/models', file))
  await document.transform(dequantize())
  const node = document.getRoot().listNodes().find(item => item.getMesh())
  const primitive = node.getMesh().listPrimitives()[0]
  const m = node.getWorldMatrix()
  const read = name => primitive.getAttribute(name)
  const count = read('POSITION').getCount()
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const e = []
  for (let i = 0; i < count; i += 1) {
    read('POSITION').getElement(i, e)
    position.set(turn([0, 1, 2].map(k => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2] + m[12 + k])), i * 3)
    read('NORMAL').getElement(i, e)
    const n = turn([0, 1, 2].map(k => m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2]))
    const length = Math.hypot(...n) || 1
    normal.set(n.map(value => value / length), i * 3)
    read('TEXCOORD_0').getElement(i, e)
    uv.set(e.slice(0, 2), i * 2)
  }
  const material = primitive.getMaterial()
  const texture = item => item && { image: item.getImage(), mime: item.getMimeType() }
  return {
    position, normal, uv, index: Uint32Array.from(primitive.getIndices().getArray()),
    textures: { base: texture(material.getBaseColorTexture()), orm: texture(material.getMetallicRoughnessTexture()), normal: texture(material.getNormalTexture()) },
  }
}

/** 삼각형마다 `pick(중심 x, y, z, 삼각형 번호)`이 돌려준 이름으로 나눈다. null이면 버린다. */
function split(source, pick) {
  const parts = new Map()
  const { index, position } = source
  for (let t = 0; t < index.length; t += 3) {
    const c = [0, 1, 2].map(k => (position[index[t] * 3 + k] + position[index[t + 1] * 3 + k] + position[index[t + 2] * 3 + k]) / 3)
    const name = pick(c[0], c[1], c[2], t / 3)
    if (!name) continue
    if (!parts.has(name)) parts.set(name, [])
    parts.get(name).push(index[t], index[t + 1], index[t + 2])
  }
  return parts
}

/** 연결된 덩어리마다 경계 상자를 구한다. UV 이음매에서 갈라진 정점은 위치로 다시 잇는다. */
function islands({ index, position }) {
  const byPlace = new Map()
  const parent = new Int32Array(position.length / 3)
  for (let i = 0; i < parent.length; i += 1) {
    const key = [0, 1, 2].map(k => Math.round(position[i * 3 + k] * 20000)).join()
    if (!byPlace.has(key)) byPlace.set(key, i)
    parent[i] = byPlace.get(key)
  }
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  for (let t = 0; t < index.length; t += 3) for (const k of [1, 2]) parent[find(index[t + k])] = find(index[t])
  const boxes = new Map()
  return Array.from({ length: index.length / 3 }, (_, t) => {
    const id = find(index[t * 3])
    if (!boxes.has(id)) boxes.set(id, { min: [9, 9, 9], max: [-9, -9, -9] })
    const box = boxes.get(id)
    for (let j = 0; j < 3; j += 1) for (let k = 0; k < 3; k += 1) {
      const value = position[index[t * 3 + j] * 3 + k]
      box.min[k] = Math.min(box.min[k], value)
      box.max[k] = Math.max(box.max[k], value)
    }
    return box
  })
}

/** 부품 하나를 목표 삼각형 수로 줄이고 `origin`이 원점이 되도록 옮긴다. */
function buildPart(source, triangles, target, origin) {
  let index = Uint32Array.from(triangles)
  if (target * 3 < index.length) {
    const attributes = new Float32Array(source.position.length / 3 * 5)
    for (let i = 0; i < source.position.length / 3; i += 1) {
      attributes.set(source.normal.subarray(i * 3, i * 3 + 3), i * 5)
      attributes.set(source.uv.subarray(i * 2, i * 2 + 2), i * 5 + 3)
    }
    ;[index] = MeshoptSimplifier.simplifyWithAttributes(index, source.position, 3, attributes, 5, [0.3, 0.3, 0.3, 3, 3], null, target * 3, 0.05, ['Permissive', 'Prune'])
  }
  const remap = new Map()
  const position = []
  const normal = []
  const uv = []
  const packed = Array.from(index, i => {
    if (!remap.has(i)) {
      remap.set(i, remap.size)
      for (let k = 0; k < 3; k += 1) {
        position.push(source.position[i * 3 + k] - origin[k])
        normal.push(source.normal[i * 3 + k])
      }
      uv.push(source.uv[i * 2], source.uv[i * 2 + 1])
    }
    return remap.get(i)
  })
  return { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), index: new Uint32Array(packed) }
}

/** `layout`: { 노드 이름: { target, origin, parent? } } */
async function write(file, source, parts, layout) {
  const document = new Document()
  document.createExtension(EXTTextureWebP).setRequired(true)
  const buffer = document.createBuffer()
  const scene = document.createScene()
  const texture = (name, item) => item && document.createTexture(name).setImage(item.image).setMimeType(item.mime)
  const orm = texture('orm', source.textures.orm)
  const material = document.createMaterial('livery')
    .setBaseColorTexture(texture('base', source.textures.base) ?? null)
    .setMetallicRoughnessTexture(orm ?? null).setOcclusionTexture(null)
    .setNormalTexture(texture('normal', source.textures.normal) ?? null)
    .setMetallicFactor(orm ? 1 : 0.1).setRoughnessFactor(orm ? 1 : 0.42)
  const nodes = {}
  for (const [name, { target, origin, parent }] of Object.entries(layout)) {
    const part = buildPart(source, parts.get(name), target, origin)
    const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
    const mesh = document.createMesh(name).addPrimitive(document.createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', part.position)).setAttribute('NORMAL', accessor('VEC3', part.normal))
      .setAttribute('TEXCOORD_0', accessor('VEC2', part.uv)).setIndices(accessor('SCALAR', part.index)).setMaterial(material))
    const base = parent ? layout[parent].origin : [0, 0, 0]
    nodes[name] = document.createNode(name).setMesh(mesh).setTranslation(origin.map((value, k) => value - base[k]))
    if (parent) nodes[parent].addChild(nodes[name])
    else scene.addChild(nodes[name])
    console.log(file, name, parts.get(name).length / 3, '->', part.index.length / 3)
  }
  await document.transform(prune(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }))
  await io.write(join(root, 'public/models', file), document)
}

// 바이크: 앞이 +X라 돌린다. 짐칸과 거울을 떼고 바퀴와 조향부(핸들, 포크, 앞 흙받이)를 나눈다.
const bike = await readSource('bike1.glb', ([x, y, z]) => [-z, y, x])
const FRONT_HUB = [0, 0.161, 0.333]
const REAR_HUB = [0, 0.161, -0.294]
const inWheel = (hub, x, y, z) => Math.hypot(y - hub[1], z - hub[2]) < 0.166 && Math.abs(x) < 0.036
const bikeParts = split(bike, (x, y, z) => {
  if (z < -0.3 && y > 0.452) return null
  if (y > 0.545 && Math.abs(x) > 0.06) return null
  if (inWheel(FRONT_HUB, x, y, z)) return 'wheel_front'
  if (inWheel(REAR_HUB, x, y, z)) return 'wheel_rear'
  // 포크와 나란한 선보다 앞쪽이면 조향부다.
  const line = 0.172 + (0.458 - y) * 0.625
  return (z > line && !(y < 0.42 && Math.abs(x) > 0.075)) || (y > 0.485 && z > 0.05) ? 'fork' : 'body'
})
await write('bike.glb', bike, bikeParts, {
  body: { target: 28000, origin: [0, 0, 0] },
  fork: { target: 8000, origin: [0, 0.458, 0.15] },
  wheel_front: { target: 7000, origin: FRONT_HUB, parent: 'fork' },
  wheel_rear: { target: 7500, origin: REAR_HUB },
})

// 슈퍼카: 바퀴와 브레이크 디스크가 이미 떨어진 덩어리라 경계 상자로 고른다.
const car = await readSource('car1.glb', point => point)
const boxes = islands(car)
const carParts = split(car, (x, y, z, t) => {
  const { min, max } = boxes[t]
  const mid = (min[0] + max[0]) / 2
  const round = Math.abs((max[1] - min[1]) - 0.19) < 0.01 || Math.abs((max[1] - min[1]) - 0.099) < 0.004
  if (!round || Math.abs(mid) < 0.2 || min[1] > 0.06) return 'body'
  return `wheel_${min[2] > 0 ? 'front' : 'rear'}_${mid > 0 ? 'l' : 'r'}`
})
const carHub = (side, z) => [side * 0.223, 0.095, z]
await write('supercar.glb', car, carParts, {
  body: { target: 1e6, origin: [0, 0, 0] },
  wheel_front_l: { target: 1e6, origin: carHub(1, 0.258) },
  wheel_front_r: { target: 1e6, origin: carHub(-1, 0.258) },
  wheel_rear_l: { target: 1e6, origin: carHub(1, -0.306) },
  wheel_rear_r: { target: 1e6, origin: carHub(-1, -0.306) },
})
