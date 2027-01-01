// Blender에서 내보낸 모델을 게임용으로 줄인다: 면 수 축소, WebP 텍스처, 좌표 양자화.
// 실행: $env:MODEL_TOOLS = "...\node_modules"; node scripts/blender/pack.mjs 입력.glb 출력.glb '{"body":28000}'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const tools = createRequire(join(resolve(process.env.MODEL_TOOLS ?? 'node_modules'), 'index.js'))
const load = name => import(pathToFileURL(tools.resolve(name)).href)
const { NodeIO } = await load('@gltf-transform/core')
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions')
const { dedup, prune, quantize, simplifyPrimitive, textureCompress, weld } = await load('@gltf-transform/functions')
const { MeshoptSimplifier } = await load('meshoptimizer')
const sharp = (await load('sharp')).default
await MeshoptSimplifier.ready

const [input, output, targets = '{}'] = process.argv.slice(2)
const limits = JSON.parse(targets)
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const document = await io.read(input)
await document.transform(dedup(), weld())
for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
  const before = primitive.getIndices().getCount() / 3
  const limit = limits[mesh.getName()] ?? before
  if (limit < before) simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: limit / before, error: 0.004 })
  console.log(mesh.getName(), before, '->', primitive.getIndices().getCount() / 3)
}
await document.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86 }), prune(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }))
await io.write(output, document)
