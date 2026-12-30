import * as THREE from 'three'

export interface ContainerPaintTextureOptions {
  /** Main painted container color, e.g. '#d94c35'. */
  color?: string
  /** Decal text shown on the container side, e.g. 'BLXU 204817'. */
  containerNumber?: string
  /** Optional highlight color used by the small decal stripe. */
  accentColor?: string
  /** Stable per-container seed so the generated wear does not change between runs. */
  seed?: number
  /** Canvas edge length. Keep at 512 for normal scenery; use 1024 for close-ups. */
  resolution?: 512 | 1024
}

/**
 * Generate a painted shipping-container side texture with subtle weathering and
 * readable identification decals. Apply it to the two long-side material slots
 * of a BoxGeometry; the end doors and roof should use separate materials.
 *
 * The returned texture is owned by the caller and should be disposed when the
 * corresponding container materials are disposed.
 */
export function createContainerPaintTexture(
  options: ContainerPaintTextureOptions = {},
): THREE.CanvasTexture {
  const {
    color = '#c84b35',
    containerNumber = 'BLXU 204817',
    accentColor = '#e9c45e',
    seed = 1,
    resolution = 512,
  } = options

  const canvas = document.createElement('canvas')
  canvas.width = resolution
  canvas.height = resolution
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Unable to create 2D canvas context for container texture')

  const rand = seededRandom(seed)
  const size = resolution

  // Base paint: a restrained vertical tonal shift helps the ribs catch light.
  ctx.fillStyle = color
  ctx.fillRect(0, 0, size, size)
  const baseShade = ctx.createLinearGradient(0, 0, size, 0)
  baseShade.addColorStop(0, 'rgba(0, 0, 0, 0.15)')
  baseShade.addColorStop(0.12, 'rgba(255, 255, 255, 0.025)')
  baseShade.addColorStop(0.5, 'rgba(255, 255, 255, 0.07)')
  baseShade.addColorStop(0.88, 'rgba(0, 0, 0, 0.035)')
  baseShade.addColorStop(1, 'rgba(0, 0, 0, 0.19)')
  ctx.fillStyle = baseShade
  ctx.fillRect(0, 0, size, size)

  // Faded paint clouds and grime. Small alpha keeps the result from looking noisy.
  for (let i = 0; i < 34; i += 1) {
    const x = rand() * size
    const y = rand() * size
    const rx = size * (0.025 + rand() * 0.09)
    const ry = size * (0.018 + rand() * 0.055)
    const stain = ctx.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry))
    stain.addColorStop(0, rand() > 0.48 ? 'rgba(20, 24, 26, 0.12)' : 'rgba(255, 224, 188, 0.11)')
    stain.addColorStop(1, 'rgba(30, 30, 30, 0)')
    ctx.fillStyle = stain
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, (rand() - 0.5) * 0.45, 0, Math.PI * 2)
    ctx.fill()
  }

  // Rain and rust streaks descend from the top rail and from scattered scratches.
  for (let i = 0; i < 48; i += 1) {
    const x = rand() * size
    const y = rand() * size * 0.72
    const length = size * (0.025 + rand() * 0.17)
    const width = 0.5 + rand() * (size / 420)
    const alpha = 0.025 + rand() * 0.075
    const streak = ctx.createLinearGradient(x, y, x + (rand() - 0.5) * 8, y + length)
    streak.addColorStop(0, `rgba(34, 29, 25, ${alpha})`)
    streak.addColorStop(0.72, `rgba(34, 29, 25, ${alpha * 0.42})`)
    streak.addColorStop(1, 'rgba(34, 29, 25, 0)')
    ctx.strokeStyle = streak
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + (rand() - 0.5) * 3, y + length)
    ctx.stroke()
  }

  // Edge wear: a few fine chips near the lower sill and corners.
  for (let i = 0; i < 92; i += 1) {
    const edge = rand()
    const x = edge < 0.5 ? rand() * size : (rand() < 0.5 ? rand() * size * 0.08 : size * (0.92 + rand() * 0.08))
    const y = edge < 0.5 ? size * (0.91 + rand() * 0.09) : rand() * size
    ctx.fillStyle = rand() > 0.52 ? 'rgba(34, 29, 25, 0.17)' : 'rgba(246, 213, 170, 0.13)'
    ctx.fillRect(x, y, 1 + rand() * (size / 180), 1 + rand() * (size / 240))
  }

  // Identification panel with a simple industrial label hierarchy.
  const panelX = size * 0.075
  const panelY = size * 0.18
  const panelW = size * 0.38
  const panelH = size * 0.23
  ctx.fillStyle = 'rgba(9, 18, 24, 0.76)'
  ctx.fillRect(panelX, panelY, panelW, panelH)
  ctx.strokeStyle = 'rgba(239, 244, 237, 0.72)'
  ctx.lineWidth = Math.max(1, size / 320)
  ctx.strokeRect(panelX, panelY, panelW, panelH)
  ctx.fillStyle = accentColor
  ctx.fillRect(panelX, panelY, Math.max(4, size / 80), panelH)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f5f4e9'
  ctx.font = `700 ${Math.round(size * 0.050)}px system-ui, sans-serif`
  ctx.fillText(containerNumber.toUpperCase().slice(0, 18), panelX + size * 0.027, panelY + size * 0.095, panelW - size * 0.05)

  ctx.fillStyle = 'rgba(240, 244, 235, 0.76)'
  ctx.font = `600 ${Math.round(size * 0.019)}px system-ui, sans-serif`
  ctx.fillText('INTERMODAL  •  28 400 KG', panelX + size * 0.027, panelY + size * 0.145)
  ctx.fillText('PORT / TERMINAL 04', panelX + size * 0.027, panelY + size * 0.195)

  // Small secondary stencil, deliberately offset so stacks do not look identical.
  const stencilX = size * (0.69 + rand() * 0.08)
  const stencilY = size * (0.22 + rand() * 0.38)
  ctx.fillStyle = 'rgba(10, 18, 22, 0.62)'
  ctx.fillRect(stencilX, stencilY, size * 0.17, size * 0.085)
  ctx.fillStyle = '#f1eee0'
  ctx.font = `700 ${Math.round(size * 0.027)}px system-ui, sans-serif`
  ctx.fillText('STACK 04', stencilX + size * 0.012, stencilY + size * 0.055)

  // A low-contrast lower sill stripe adds scale without becoming a bright racing stripe.
  ctx.fillStyle = 'rgba(10, 15, 19, 0.3)'
  ctx.fillRect(0, size * 0.955, size, size * 0.045)
  ctx.fillStyle = 'rgba(240, 236, 220, 0.26)'
  ctx.fillRect(0, size * 0.952, size, Math.max(1, size / 300))

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

export interface ContainerSurfaceMaps {
  roughnessMap: THREE.CanvasTexture
  normalMap: THREE.CanvasTexture
}

/** Generate subtle corrugation normals and painted-metal roughness variation. */
export function createContainerSurfaceMaps(
  seed = 1,
  resolution: 512 | 1024 = 512,
): ContainerSurfaceMaps {
  const random = seededRandom(seed)
  const heightData = new Uint8ClampedArray(resolution * resolution)
  const roughnessData = new Uint8ClampedArray(resolution * resolution)
  const phase = random() * Math.PI * 2
  const weatherPhase = random() * Math.PI * 2

  for (let y = 0; y < resolution; y += 1) {
    const v = y / resolution
    for (let x = 0; x < resolution; x += 1) {
      const u = x / resolution
      const index = y * resolution + x

      // Repeated vertical corrugation with restrained broad dents and grain.
      const ribs = Math.cos(u * Math.PI * 2 * 28 + phase)
      const broadWear = Math.sin((u * 2 + v * 3) * Math.PI * 2 + weatherPhase) * 4
      const heightGrain = (random() - 0.5) * 5
      heightData[index] = clampByte(128 + ribs * 19 + broadWear + heightGrain)

      // Painted steel stays fairly rough; stains add only mild local variation.
      const roughCloud = Math.sin((u * 3 + v * 2) * Math.PI * 2 + weatherPhase) * 11
      const streaks = Math.sin(v * Math.PI * 2 * 9 + phase) * 7
      const roughGrain = (random() - 0.5) * 28
      roughnessData[index] = clampByte(208 + roughCloud + streaks + roughGrain)
    }
  }

  // Convert the periodic height field into tangent-space normals with central differences.
  const normalCanvas = document.createElement('canvas')
  normalCanvas.width = normalCanvas.height = resolution
  const normalContext = normalCanvas.getContext('2d')
  if (!normalContext) throw new Error('Unable to create container normal-map canvas context')
  const normalImage = normalContext.createImageData(resolution, resolution)
  const heightAt = (x: number, y: number): number => {
    const wrappedX = (x + resolution) % resolution
    const wrappedY = (y + resolution) % resolution
    return heightData[wrappedY * resolution + wrappedX] / 255
  }
  const normalStrength = 3.5
  for (let y = 0; y < resolution; y += 1) {
    for (let x = 0; x < resolution; x += 1) {
      const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * normalStrength
      const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * normalStrength
      let nx = -dx
      let ny = -dy
      let nz = 1
      const length = Math.hypot(nx, ny, nz) || 1
      nx /= length
      ny /= length
      nz /= length

      const pixel = (y * resolution + x) * 4
      normalImage.data[pixel] = Math.round((nx * 0.5 + 0.5) * 255)
      normalImage.data[pixel + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      normalImage.data[pixel + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      normalImage.data[pixel + 3] = 255
    }
  }
  normalContext.putImageData(normalImage, 0, 0)

  const roughnessCanvas = document.createElement('canvas')
  roughnessCanvas.width = roughnessCanvas.height = resolution
  const roughnessContext = roughnessCanvas.getContext('2d')
  if (!roughnessContext) throw new Error('Unable to create container roughness-map canvas context')
  const roughnessImage = roughnessContext.createImageData(resolution, resolution)
  for (let i = 0; i < roughnessData.length; i += 1) {
    const pixel = i * 4
    const value = roughnessData[i]
    roughnessImage.data[pixel] = value
    roughnessImage.data[pixel + 1] = value
    roughnessImage.data[pixel + 2] = value
    roughnessImage.data[pixel + 3] = 255
  }
  roughnessContext.putImageData(roughnessImage, 0, 0)

  const normalMap = new THREE.CanvasTexture(normalCanvas)
  normalMap.colorSpace = THREE.NoColorSpace
  normalMap.wrapS = normalMap.wrapT = THREE.ClampToEdgeWrapping
  normalMap.minFilter = THREE.LinearMipmapLinearFilter
  normalMap.magFilter = THREE.LinearFilter
  normalMap.anisotropy = 4
  normalMap.needsUpdate = true

  const roughnessMap = new THREE.CanvasTexture(roughnessCanvas)
  roughnessMap.colorSpace = THREE.NoColorSpace
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter
  roughnessMap.magFilter = THREE.LinearFilter
  roughnessMap.anisotropy = 4
  roughnessMap.needsUpdate = true

  return { roughnessMap, normalMap }
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function seededRandom(initialSeed: number): () => number {
  let state = initialSeed >>> 0
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}
