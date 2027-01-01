import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { NEUTRAL_GRADE, ScenePass, gradeShader, type ColorGrade } from './postfx'
import type { Quality } from './save'

export type { ColorGrade } from './postfx'

type Preset = { pixelRatio: number; shadows: boolean; shadowMap: number; bloom: boolean; antialias: boolean; composerScale: number; samples: number; occlusionTaps: number; particleLimit: number }
export const QUALITY_PRESETS: Record<Quality, Preset> = {
  low: { pixelRatio: 1, shadows: true, shadowMap: 1024, bloom: false, antialias: false, composerScale: 1, samples: 0, occlusionTaps: 0, particleLimit: 14 },
  medium: { pixelRatio: 1.25, shadows: true, shadowMap: 2048, bloom: true, antialias: false, composerScale: 0.85, samples: 2, occlusionTaps: 0, particleLimit: 28 },
  high: { pixelRatio: 1.5, shadows: true, shadowMap: 4096, bloom: true, antialias: false, composerScale: 1, samples: 4, occlusionTaps: 14, particleLimit: 28 },
}

/** Pick a starting quality from device hints; the player can override it in Settings. */
export function suggestQuality(): Quality {
  const coarse = matchMedia('(pointer: coarse)').matches
  const cores = navigator.hardwareConcurrency ?? 4
  if (coarse || cores <= 4) return 'medium'
  return 'high'
}

/**
 * Owns the WebGL renderer, the optional post-processing chain and resize handling.
 * Scenes call `render(scene, camera)`; they never touch the composer directly.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer
  private composer?: EffectComposer
  private bloom?: UnrealBloomPass
  private grade?: ShaderPass
  private preset: Preset
  private scene?: THREE.Scene
  private camera?: THREE.PerspectiveCamera
  private readonly debugStats: boolean
  /** 프레임이 밀리면 1에서 0.6까지 낮추는 해상도 배율. */
  private resolutionScale = 1
  private paceWindow = 0
  private paceFrames = 0
  private pacePenalty = 0
  private statsWindowStart = 0
  private statsFrames = 0
  private lastRenderAt = 0
  private statsFrameTimeTotal = 0
  private statsWorstFrameMs = 0

  constructor(readonly canvas: HTMLCanvasElement, quality: Quality) {
    this.preset = QUALITY_PRESETS[quality]
    this.debugStats = new URLSearchParams(window.location.search).get('renderStats') === '1'
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: this.preset.antialias, powerPreference: 'high-performance' })
    this.gl.info.autoReset = !this.debugStats
    this.statsWindowStart = performance.now()
    this.gl.outputColorSpace = THREE.SRGBColorSpace
    this.gl.toneMapping = THREE.ACESFilmicToneMapping
    this.gl.toneMappingExposure = 1.18
    this.gl.shadowMap.type = THREE.PCFShadowMap
    this.applyQuality(quality)
    window.addEventListener('resize', () => this.resize())
  }

  get shadowMapSize(): number {
    return this.preset.shadowMap
  }

  get particleLimit(): number {
    return this.preset.particleLimit
  }

  applyQuality(quality: Quality): void {
    this.preset = QUALITY_PRESETS[quality]
    this.gl.shadowMap.enabled = this.preset.shadows
    this.resolutionScale = 1
    this.applyPixelRatio()
    this.disposeComposer()
    this.resize()
  }

  private applyPixelRatio(): void {
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, this.preset.pixelRatio) * this.resolutionScale)
  }

  /**
   * 1.5초마다 평균 프레임 시간을 보고 해상도를 한 단계씩 조절한다. 45fps 아래면 낮추고 여유가 있으면 되돌린다.
   * 되돌린 직후 다시 느려지면 그 단계로는 한동안 올리지 않아 화면이 오락가락하지 않는다.
   */
  private pace(now: number): void {
    const elapsed = now - this.paceWindow
    // 탭을 숨겼다 돌아온 구간은 재지 않는다.
    if (document.hidden || elapsed > 6000) {
      this.paceWindow = now
      this.paceFrames = 0
      return
    }
    this.paceFrames += 1
    if (elapsed < 1500) return
    const average = elapsed / this.paceFrames
    this.paceWindow = now
    this.paceFrames = 0
    const before = this.resolutionScale
    if (average > 22 && before > 0.6) {
      this.resolutionScale = Math.max(0.6, before - 0.1)
      this.pacePenalty = 20
    } else if (average < 17.5 && before < 1) {
      if (this.pacePenalty > 0) this.pacePenalty -= 1
      else this.resolutionScale = Math.min(1, before + 0.1)
    }
    if (this.resolutionScale === before) return
    this.applyPixelRatio()
    this.composer?.setPixelRatio(this.preset.composerScale * this.resolutionScale)
    this.resize()
  }

  private disposeComposer(): void {
    for (const pass of this.composer?.passes ?? []) pass.dispose()
    this.composer?.dispose()
    this.composer = undefined
    this.bloom = undefined
    this.grade = undefined
  }

  warmup(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<THREE.Object3D> {
    return this.gl.compileAsync(scene, camera)
  }

  /** 나중에 장면에 나올 물체의 셰이더를 미리 만든다. 후처리 여부에 따라 셰이더가 달라 실제로 그릴 타깃에 맞춘다. */
  async prepare(object: THREE.Object3D, scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<void> {
    const target = this.preset.bloom ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }) : null
    const before = this.gl.getRenderTarget()
    this.gl.setRenderTarget(target)
    const compiled = this.gl.compileAsync(object, camera, scene)
    this.gl.setRenderTarget(before)
    target?.dispose()
    await compiled
  }

  private ensureComposer(scene: THREE.Scene, camera: THREE.PerspectiveCamera): EffectComposer | undefined {
    if (!this.preset.bloom) return undefined
    if (this.composer && this.scene === scene && this.camera === camera) return this.composer
    // 코스가 바뀌면 이전 렌더 타깃을 해제한다. MSAA 버퍼는 커서 누수되면 부담이 크다.
    this.disposeComposer()
    this.scene = scene
    this.camera = camera
    const size = this.gl.getSize(new THREE.Vector2())
    // 후처리를 거치면 캔버스 안티에일리어싱이 적용되지 않으므로 렌더 타깃에서 MSAA를 켠다.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.preset.occlusionTaps ? 0 : this.preset.samples })
    this.composer = new EffectComposer(this.gl, target)
    // 높음에서는 장면을 전용 타깃에 그려 깊이로 접촉 음영을 구한다. MSAA도 그 타깃에서만 켠다.
    this.composer.addPass(this.preset.occlusionTaps ? new ScenePass(scene, camera, this.preset.samples, this.preset.occlusionTaps) : new RenderPass(scene, camera))
    this.bloom = new UnrealBloomPass(size, 0.55, 0.28, 1.25)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    this.grade = new ShaderPass(gradeShader((scene.userData.grade as ColorGrade | undefined) ?? NEUTRAL_GRADE))
    this.composer.addPass(this.grade)
    this.composer.setPixelRatio(this.preset.composerScale * this.resolutionScale)
    this.composer.setSize(size.x, size.y)
    return this.composer
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    this.gl.setSize(w, h, false)
    this.composer?.setSize(w, h)
    if (this.camera) {
      this.camera.aspect = w / h
      this.camera.updateProjectionMatrix()
    }
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.pace(performance.now())
    const frameTimestamp = this.debugStats ? performance.now() : 0
    const frameTimeMs = this.debugStats && this.lastRenderAt > 0 ? frameTimestamp - this.lastRenderAt : 0
    if (this.debugStats) this.lastRenderAt = frameTimestamp
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    if (Math.abs(camera.aspect - w / h) > 1e-3) {
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const composer = this.ensureComposer(scene, camera)
    if (this.debugStats) this.gl.info.reset()
    if (this.grade) this.grade.uniforms.uBoost.value = Number(scene.userData.boost) || 0
    if (composer) composer.render()
    else this.gl.render(scene, camera)
    if (this.debugStats) {
      this.statsFrames += 1
      const now = performance.now()
      const elapsed = now - this.statsWindowStart
      this.statsFrameTimeTotal += frameTimeMs
      this.statsWorstFrameMs = Math.max(this.statsWorstFrameMs, frameTimeMs)
      if (elapsed >= 1000) {
        console.info('[renderStats]', {
          fps: Math.round(this.statsFrames * 1000 / elapsed),
          frameTimeAvgMs: Math.round(this.statsFrameTimeTotal / Math.max(1, this.statsFrames - 1) * 100) / 100,
          frameTimeMaxMs: Math.round(this.statsWorstFrameMs * 100) / 100,
          calls: this.gl.info.render.calls,
          triangles: this.gl.info.render.triangles,
          geometries: this.gl.info.memory.geometries,
          quality: this.preset,
        })
        this.statsFrames = 0
        this.statsFrameTimeTotal = 0
        this.statsWorstFrameMs = 0
        this.statsWindowStart = now
      }
      this.gl.info.reset()
    }
  }
}
