// Tripo에서 생성한 원본(atv, bike, supercar, driver.glb)을 게임용 GLB로 가공한다. 원본을 새로 받았을 때만 실행하면 된다.
// 원본은 합쳐서 50MB가 넘어 저장소에 넣지 않는다. 기본으로 frontend/public/models 를 읽고, 다른 곳이면 MODEL_SOURCES 로 넘긴다.
// 게임 실행에는 필요 없는 패키지라 의존성에 넣지 않았다. 빈 폴더에 아래 패키지를 설치하고 MODEL_TOOLS 로 넘긴다.
//   npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer sharp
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
const sharp = (await load('sharp')).default
await MeshoptDecoder.ready
await MeshoptSimplifier.ready

const sources = resolve(process.env.MODEL_SOURCES ?? join(root, 'frontend/public/models'))
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })

/** 원본을 읽어 정점을 월드 좌표로 편다. `turn`은 차 앞쪽이 +Z가 되도록 돌리는 함수다. */
async function readSource(file, turn) {
  const document = await io.read(join(sources, file))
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
  // 게임 화면에서 차가 차지하는 크기에 맞춰 줄인다.
  const texture = async (item, size) => item && { image: await sharp(item.getImage()).resize(size, size, { withoutEnlargement: true }).webp({ quality: 88 }).toBuffer(), mime: 'image/webp' }
  return {
    position, normal, uv, index: Uint32Array.from(primitive.getIndices().getArray()),
    textures: { base: await texture(material.getBaseColorTexture(), 2048), orm: await texture(material.getMetallicRoughnessTexture(), 1024), normal: await texture(material.getNormalTexture(), 1024) },
  }
}

/** 삼각형 가운데의 원본 색 [R, G, B] (0~255)을 읽는 함수를 만든다. */
async function colourReader({ textures, uv, index }) {
  const { data, info } = await sharp(textures.base.image).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const wrap = (value, size) => Math.min(size - 1, Math.floor((value - Math.floor(value)) * size))
  return triangle => {
    const mean = k => [0, 1, 2].reduce((sum, i) => sum + uv[index[triangle * 3 + i] * 2 + k], 0) / 3
    const at = (wrap(mean(1), info.height) * info.width + wrap(mean(0), info.width)) * 3
    return [data[at], data[at + 1], data[at + 2]]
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

/** 텍스처와 재질을 담은 빈 문서를 만든다. */
function startDocument(source) {
  const document = new Document()
  document.createExtension(EXTTextureWebP).setRequired(true)
  const texture = (name, item) => (item ? document.createTexture(name).setImage(item.image).setMimeType(item.mime) : null)
  const orm = texture('orm', source.textures.orm)
  const material = document.createMaterial('livery')
    .setBaseColorTexture(texture('base', source.textures.base))
    .setMetallicRoughnessTexture(orm)
    .setNormalTexture(texture('normal', source.textures.normal))
    .setMetallicFactor(orm ? 1 : 0.1).setRoughnessFactor(orm ? 1 : 0.42)
  const buffer = document.createBuffer()
  const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const primitive = part => document.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', part.position)).setAttribute('NORMAL', accessor('VEC3', part.normal))
    .setAttribute('TEXCOORD_0', accessor('VEC2', part.uv)).setIndices(accessor('SCALAR', part.index)).setMaterial(material)
  return { document, scene: document.createScene(), accessor, primitive }
}

/** `layout`: { 노드 이름: { target, origin, parent? } } */
async function write(file, source, parts, layout) {
  const { document, scene, primitive } = startDocument(source)
  const nodes = {}
  for (const [name, { target, origin, parent }] of Object.entries(layout)) {
    const part = buildPart(source, parts.get(name), target, origin)
    const base = parent ? layout[parent].origin : [0, 0, 0]
    nodes[name] = document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive(part))).setTranslation(origin.map((value, k) => value - base[k]))
    if (parent) nodes[parent].addChild(nodes[name])
    else scene.addChild(nodes[name])
    console.log(file, name, parts.get(name).length / 3, '->', part.index.length / 3)
  }
  await document.transform(prune(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }))
  await io.write(join(root, 'public/models', file), document)
}

const near = (hub, radius, y, z) => Math.hypot(y - hub[1], z - hub[2]) < radius

// ATV: 바퀴 네 개와 핸들바를 나눈다.
const atv = await readSource('atv.glb', point => point)
const atvHub = (side, front) => (front ? [side * 0.247, 0.159, 0.338] : [side * 0.243, 0.164, -0.3295])
const atvParts = split(atv, (x, y, z) => {
  const side = x > 0 ? 1 : -1
  if (Math.abs(x) > (z > 0 ? 0.192 : 0.182) && near(atvHub(side, z > 0), 0.175, y, z)) return `wheel_${z > 0 ? 'front' : 'rear'}_${side > 0 ? 'l' : 'r'}`
  return y > 0.55 && z > 0.12 ? 'handlebar' : 'body'
})
await write('atv.glb', atv, atvParts, {
  body: { target: 26000, origin: [0, 0, 0] },
  handlebar: { target: 4000, origin: [0, 0.55, 0.25] },
  wheel_front_l: { target: 4500, origin: atvHub(1, true) },
  wheel_front_r: { target: 4500, origin: atvHub(-1, true) },
  wheel_rear_l: { target: 4500, origin: atvHub(1, false) },
  wheel_rear_r: { target: 4500, origin: atvHub(-1, false) },
})

// 바이크: 앞이 +X라 돌린다. 바퀴와 조향부(핸들, 포크, 앞 흙받이)를 나눈다.
const bike = await readSource('bike.glb', ([x, y, z]) => [-z, y, x])
const FRONT_HUB = [0, 0.158, 0.3405]
const REAR_HUB = [0, 0.162, -0.3345]
const bikeParts = split(bike, (x, y, z) => {
  if (Math.abs(x) < 0.036 && near(FRONT_HUB, 0.168, y, z)) return 'wheel_front'
  if (Math.abs(x) < 0.036 && near(REAR_HUB, 0.17, y, z)) return 'wheel_rear'
  // 포크와 나란한 선보다 앞쪽이면 조향부다. 옆으로 벌어진 라디에이터 덮개는 차체에 남긴다.
  const line = 0.183 + (0.533 - y) * 0.354
  return (z > line && !(y > 0.26 && y < 0.47 && Math.abs(x) > 0.068)) || (y > 0.515 && z > 0.08) ? 'fork' : 'body'
})
await write('bike.glb', bike, bikeParts, {
  body: { target: 24000, origin: [0, 0, 0] },
  fork: { target: 9000, origin: [0, 0.533, 0.207] },
  wheel_front: { target: 8000, origin: FRONT_HUB, parent: 'fork' },
  wheel_rear: { target: 8000, origin: REAR_HUB },
})

// 슈퍼카: 휠 하우스 안쪽을 원통으로 잘라 바퀴를 나눈다.
const car = await readSource('supercar.glb', point => point)
const carHub = (side, front) => front ? [side * 0.19, 0.0833, 0.2685] : [side * 0.19, 0.0855, -0.2715]
const carColour = await colourReader(car)
const carParts = split(car, (x, y, z, triangle) => {
  const side = x > 0 ? 1 : -1
  const [red, green, blue] = carColour(triangle)
  const hub = carHub(side, z > 0)
  // 타이어에 붙은 밝은 조각은 휠 아치의 자투리라 버리고, 림 안쪽의 붉은 캘리퍼는 돌지 않게 차체에 남긴다.
  if (Math.abs(x) > 0.14 && near(hub, z > 0 ? 0.0845 : 0.0868, y, z) && !near(hub, 0.077, y, z) && Math.max(red, green, blue) > 110) return null
  if (z < 0 && Math.abs(x) < 0.215 && near(hub, 0.062, y, z) && red > 90 && red > green * 2.2) return 'body'
  if (Math.abs(x) > 0.14 && near(carHub(side, z > 0), z > 0 ? 0.0845 : 0.0868, y, z)) return `wheel_${z > 0 ? 'front' : 'rear'}_${side > 0 ? 'l' : 'r'}`
  return 'body'
})
await write('supercar.glb', car, carParts, {
  body: { target: 40000, origin: [0, 0, 0] },
  wheel_front_l: { target: 4500, origin: carHub(1, true) },
  wheel_front_r: { target: 4500, origin: carHub(-1, true) },
  wheel_rear_l: { target: 4500, origin: carHub(1, false) },
  wheel_rear_r: { target: 4500, origin: carHub(-1, false) },
})

// 드라이버: 원본에 뼈대가 없어 T자 자세의 관절 위치로 뼈와 가중치를 만든다. 키가 1이고 앞이 +Z다.
// 뼈는 서로 매달지 않고 나란히 둔다. 자세는 src/game/rider.ts 의 IK가 뼈마다 정한다. +Y가 뼈 끝, +Z가 관절이 꺾여 나오는 쪽이다.
const ramp = (from, to, value) => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t) }
const JOINTS = { shoulder: [0.118, 0.782, -0.034], elbow: [0.262, 0.773, -0.034], wrist: [0.405, 0.763, -0.026], knuckle: [0.442, 0.757, -0.022], hip: [0.055, 0.495, -0.008], knee: [0.086, 0.275, -0.018], ankle: [0.104, 0.062, -0.034] }
const bones = [
  { name: 'pelvis', at: [0, 0.5, -0.008], up: [0, 1, 0], front: [0, 0, 1] },
  { name: 'chest', at: [0, 0.6, -0.01], up: [0, 1, 0], front: [0, 0, 1] },
  { name: 'head', at: [0, 0.845, -0.01], up: [0, 1, 0], front: [0, 0, 1] },
]
for (const [suffix, side] of [['l', 1], ['r', -1]]) {
  const joint = name => [JOINTS[name][0] * side, JOINTS[name][1], JOINTS[name][2]]
  const bone = (name, from, to, front) => bones.push({ name: `${name}_${suffix}`, at: joint(from), up: to.map((value, k) => value - joint(from)[k]), front })
  bone('upperarm', 'shoulder', joint('elbow'), [0, 0, -1])
  bone('forearm', 'elbow', joint('wrist'), [0, 0, -1])
  bone('fingers', 'knuckle', [side, 0.75, -0.02], [0, 0, -1])
  bone('thigh', 'hip', joint('knee'), [0, 0, 1])
  bone('shin', 'knee', joint('ankle'), [0, 0, 1])
  bone('boot', 'ankle', [JOINTS.ankle[0] * side, JOINTS.ankle[1], 1], [0, -1, 0])
}
const boneIndex = Object.fromEntries(bones.map(({ name }, i) => [name, i]))

function driverWeights(x, y) {
  const side = x >= 0 ? 'l' : 'r'
  const reach = Math.abs(x)
  const arm = y > 0.66 ? ramp(0.098, 0.146, reach) : 0
  const elbow = ramp(0.238, 0.286, reach)
  const fingers = ramp(0.432, 0.452, reach)
  const head = arm > 0 ? 0 : ramp(0.832, 0.852, y)
  const chest = ramp(0.53, 0.65, y)
  const leg = ramp(0.535, 0.435, y)
  const knee = ramp(0.312, 0.238, y)
  const ankle = ramp(0.088, 0.055, y)
  const trunk = 1 - arm
  // 두 다리가 만나는 가운데는 양쪽 허벅지가 나눠 갖는다.
  const share = 0.5 + 0.5 * ramp(0, 0.018, reach)
  const other = side === 'l' ? 'r' : 'l'
  return [
    [`upperarm_${side}`, arm * (1 - elbow)], [`forearm_${side}`, arm * elbow * (1 - fingers)], [`fingers_${side}`, arm * elbow * fingers],
    ['head', trunk * head], ['chest', trunk * (1 - head) * chest], ['pelvis', trunk * (1 - head) * (1 - chest) * (1 - leg)],
    [`thigh_${side}`, trunk * (1 - chest) * leg * (1 - knee) * share], [`thigh_${other}`, trunk * (1 - chest) * leg * (1 - knee) * (1 - share)],
    [`shin_${side}`, trunk * (1 - chest) * leg * knee * (1 - ankle)], [`boot_${side}`, trunk * (1 - chest) * leg * knee * ankle],
  ].filter(([, weight]) => weight > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4)
}

const unit = v => { const length = Math.hypot(...v); return v.map(value => value / length) }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const driver = await readSource('driver.glb', point => point)
{
  const { document, scene, accessor, primitive } = startDocument(driver)
  const part = buildPart(driver, driver.index, 18000, [0, 0, 0])
  const count = part.position.length / 3
  const joints = new Uint8Array(count * 4)
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i += 1) {
    const list = driverWeights(part.position[i * 3], part.position[i * 3 + 1])
    const total = list.reduce((sum, [, weight]) => sum + weight, 0)
    list.forEach(([name, weight], k) => { joints[i * 4 + k] = boneIndex[name]; weights[i * 4 + k] = weight / total })
  }
  const skin = document.createSkin('driver')
  const inverse = new Float32Array(bones.length * 16)
  const rootNode = document.createNode('driver')
  bones.forEach(({ name, at, up, front }, i) => {
    const y = unit(up)
    const z = unit(front.map((value, k) => value - y[k] * dot(front, y)))
    const x = cross(y, z)
    inverse.set([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, at), -dot(y, at), -dot(z, at), 1], i * 16)
    const node = document.createNode(name).setMatrix([...x, 0, ...y, 0, ...z, 0, ...at, 1])
    rootNode.addChild(node)
    skin.addJoint(node)
  })
  skin.setInverseBindMatrices(accessor('MAT4', inverse))
  const mesh = document.createMesh('driver_suit').addPrimitive(primitive(part).setAttribute('JOINTS_0', accessor('VEC4', joints)).setAttribute('WEIGHTS_0', accessor('VEC4', weights)))
  rootNode.addChild(document.createNode('driver_suit').setMesh(mesh).setSkin(skin))
  scene.addChild(rootNode)
  console.log('driver.glb', driver.index.length / 3, '->', part.index.length / 3)
  // 위치를 양자화하면 뼈대 기준 좌표가 어긋나므로 법선과 UV만 줄인다.
  await document.transform(prune(), quantize({ pattern: /^(NORMAL|TEXCOORD_0|WEIGHTS_0)$/, quantizeNormal: 10, quantizeTexcoord: 12 }))
  await io.write(join(root, 'public/models/driver.glb'), document)
}
