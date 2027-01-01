// 기본 드라이버의 몸과 뼈대에 새 슈트 텍스처와 머리를 입혀 다른 드라이버를 만든다.
// 실행: $env:MODEL_TOOLS = "...\node_modules"; node scripts/blender/dress-driver.mjs <driver_*.py 결과 폴더> 출력.glb
// 폴더에는 suit-base.png, suit-orm.png, (있으면) suit-glow.png과 suit-normal.png, helmet.glb 가 있어야 한다.
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tools = createRequire(join(resolve(process.env.MODEL_TOOLS ?? 'node_modules'), 'index.js'))
const load = name => import(pathToFileURL(tools.resolve(name)).href)
const { NodeIO } = await load('@gltf-transform/core')
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions')
const { mergeDocuments, prune, quantize, simplifyPrimitive, unpartition, weld } = await load('@gltf-transform/functions')
const { MeshoptSimplifier } = await load('meshoptimizer')
const sharp = (await load('sharp')).default
await MeshoptSimplifier.ready

const [folder, output] = process.argv.slice(2)
// 이 높이(키 1 기준) 위의 몸은 새 머리로 바뀐다. 깃은 남긴다.
const NECK = 0.852
const HELMET_TRIANGLES = 9000
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const document = await io.read(join(root, 'public/models/driver.glb'))
const find = name => document.getRoot().listNodes().find(node => node.getName() === name)

const primitive = find('driver_suit').getMesh().listPrimitives()[0]
const position = primitive.getAttribute('POSITION')
const index = primitive.getIndices()
const height = i => position.getElement(i, [])[1]
const source = index.getArray()
const kept = []
for (let t = 0; t < source.length; t += 3) if (Math.min(height(source[t]), height(source[t + 1]), height(source[t + 2])) < NECK) kept.push(source[t], source[t + 1], source[t + 2])
index.setArray(new source.constructor(kept))

const webp = (file, size) => sharp(readFileSync(join(folder, file))).resize(size, size).webp({ quality: 86 }).toBuffer()
const suit = primitive.getMaterial()
suit.getBaseColorTexture().setImage(await webp('suit-base.png', 2048)).setMimeType('image/webp')
suit.getMetallicRoughnessTexture().setImage(await webp('suit-orm.png', 1024)).setMimeType('image/webp')
if (existsSync(join(folder, 'suit-normal.png'))) suit.getNormalTexture().setImage(await webp('suit-normal.png', 1024)).setMimeType('image/webp')
if (existsSync(join(folder, 'suit-glow.png'))) suit.setEmissiveTexture(document.createTexture('glow').setImage(await webp('suit-glow.png', 2048)).setMimeType('image/webp')).setEmissiveFactor([1, 1, 1])

const other = await io.read(join(folder, 'helmet.glb'))
await other.transform(weld())
const scene = document.getRoot().listScenes()[0]
mergeDocuments(document, other)
const helmet = find('helmet')
for (const item of helmet.getMesh().listPrimitives()) {
  const count = item.getIndices().getCount() / 3
  if (count > HELMET_TRIANGLES) simplifyPrimitive(item, { simplifier: MeshoptSimplifier, ratio: HELMET_TRIANGLES / count, error: 0.003 })
}
for (const texture of document.getRoot().listTextures()) if (texture.getMimeType() !== 'image/webp') texture.setImage(await sharp(texture.getImage()).webp({ quality: 86 }).toBuffer()).setMimeType('image/webp')
// 머리는 머리뼈에 매달려 함께 돈다.
const at = find('head').getTranslation()
helmet.setTranslation(helmet.getTranslation().map((value, k) => value - at[k]))
find('head').addChild(helmet)
for (const extra of document.getRoot().listScenes()) if (extra !== scene) extra.dispose()
document.getRoot().setDefaultScene(scene)
await document.transform(unpartition(), prune(), quantize({ pattern: /^(NORMAL|TEXCOORD_0|WEIGHTS_0)$/, quantizeNormal: 10, quantizeTexcoord: 12 }))
await io.write(output, document)
console.log(output, 'body', kept.length / 3, 'helmet', helmet.getMesh().listPrimitives()[0].getIndices().getCount() / 3)
