import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js'

/** 코스별 색보정. 세 값 배열은 RGB 배율이고 1이 원본이다. */
export type ColorGrade = { shadows: [number, number, number]; highlights: [number, number, number]; saturation: number; contrast: number; vignette: number }
export const NEUTRAL_GRADE: ColorGrade = { shadows: [1, 1, 1], highlights: [1, 1, 1], saturation: 1, contrast: 1, vignette: 0 }

/** 장면의 `userData.motion`으로 넘기는 모션 블러 정보. `movers`는 카메라와 함께 달리는 차량이다. */
export type MotionInfo = { enabled: boolean; movers: readonly THREE.Object3D[] }
const MAX_MOVERS = 4

const FULLSCREEN_VERTEX = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }`

/**
 * 장면을 깊이와 함께 그리고, 깊이만으로 구석과 접촉면의 음영(AO)을 구해 곱한다.
 * 장면을 두 번 그리지 않으며 AO는 절반 해상도로 계산한다.
 * 같은 깊이로 직전 프레임의 화면 위치를 되짚어 카메라가 움직인 만큼 배경을 흐린다. 차는 자기 속도로 계산해 또렷하게 남긴다.
 */
export class ScenePass extends Pass {
  private readonly target: THREE.WebGLRenderTarget
  private readonly occlusion: THREE.WebGLRenderTarget
  private readonly occlusionMaterial: THREE.ShaderMaterial
  private readonly composite: THREE.ShaderMaterial
  private readonly velocity: THREE.WebGLRenderTarget
  private readonly velocityMaterial: THREE.ShaderMaterial
  private readonly blurMaterial: THREE.ShaderMaterial
  private readonly previousView = new THREE.Matrix4()
  private readonly previousEye = new THREE.Vector3()
  private readonly previousMovers = new Map<THREE.Object3D, THREE.Vector3>()
  private readonly eye = new THREE.Vector3()
  private lastFrame = 0
  private readonly quad = new FullScreenQuad()

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, samples: number, taps: number) {
    super()
    this.needsSwap = false
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) })
    this.occlusion = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
    this.occlusionMaterial = new THREE.ShaderMaterial({
      defines: { TAPS: taps },
      uniforms: { tDepth: { value: this.target.depthTexture }, uTexel: { value: new THREE.Vector2() }, uProjection: { value: new THREE.Matrix4() }, uInverse: { value: new THREE.Matrix4() } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tDepth; uniform vec2 uTexel; uniform mat4 uProjection; uniform mat4 uInverse;
        vec3 viewAt(vec2 uv) {
          vec4 p = uInverse * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0);
          return p.xyz / p.w;
        }
        void main() {
          // 절반 해상도의 중심은 원본 픽셀의 모서리에 걸리므로 픽셀 중심으로 옮겨야 줄무늬가 생기지 않는다.
          vec2 base = (floor(vUv / uTexel) + 0.5) * uTexel;
          if (texture2D(tDepth, base).r >= 0.99999) { gl_FragColor = vec4(1.0); return; }
          vec3 p = viewAt(base);
          float distanceFade = 1.0 - smoothstep(45.0, 90.0, -p.z);
          if (distanceFade <= 0.0) { gl_FragColor = vec4(1.0); return; }
          // 깊이가 끊기는 가장자리에서는 차이가 작은 쪽 이웃으로 법선을 구한다.
          vec3 r = viewAt(base + vec2(uTexel.x, 0.0)) - p; vec3 l = p - viewAt(base - vec2(uTexel.x, 0.0));
          vec3 u = viewAt(base + vec2(0.0, uTexel.y)) - p; vec3 d = p - viewAt(base - vec2(0.0, uTexel.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float radius = 0.9 + min(1.6, -p.z * 0.03);
          vec2 reach = min(vec2(uProjection[0][0], uProjection[1][1]) * radius * 0.5 / -p.z, vec2(0.16));
          float sum = 0.0;
          for (int i = 0; i < TAPS; i++) {
            float a = (float(i) + noise) * 2.39996;
            float s = sqrt((float(i) + 0.5) / float(TAPS));
            vec2 at = base + vec2(cos(a), sin(a)) * s * reach;
            // 화면 밖 깊이는 알 수 없으므로 가려지지 않은 것으로 본다.
            if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) continue;
            vec3 v = viewAt(at) - p;
            float len = length(v);
            sum += max(0.0, dot(n, v) / max(len, 1e-4) - 0.12) * (1.0 - smoothstep(radius * 0.6, radius * 1.5, len));
          }
          gl_FragColor = vec4(vec3(1.0 - clamp(sum * 1.9 / float(TAPS), 0.0, 0.85) * distanceFade), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
    this.composite = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: this.target.texture }, tDepth: { value: this.target.depthTexture }, tOcclusion: { value: this.occlusion.texture }, uTexel: { value: new THREE.Vector2() }, uRange: { value: new THREE.Vector2() } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tOcclusion; uniform vec2 uTexel; uniform vec2 uRange;
        float linearDepth(vec2 uv) { float z = texture2D(tDepth, uv).r * 2.0 - 1.0; return 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x)); }
        void main() {
          vec4 color = texture2D(tColor, vUv);
          // 도장면에 맺힌 해처럼 지나치게 밝은 점이 블룸으로 화면을 덮지 않게 한다.
          color.rgb = min(color.rgb, vec3(5.0));
          float centre = linearDepth(vUv);
          float sum = 0.0; float weight = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 at = vUv + vec2(float(x), float(y)) * uTexel * 1.4;
            float w = 1.0 / (0.02 + abs(linearDepth(at) - centre) / centre * 12.0);
            sum += texture2D(tOcclusion, at).r * w; weight += w;
          }
          // 밝은 광원까지 어두워지지 않게 한다.
          float glow = smoothstep(1.0, 2.5, max(color.r, max(color.g, color.b)));
          gl_FragColor = vec4(color.rgb * mix(sum / weight, 1.0, glow), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
    this.velocity = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
    this.velocityMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: this.target.depthTexture }, uWorld: { value: new THREE.Matrix4() }, uPrevious: { value: new THREE.Matrix4() }, uShutter: { value: 0 },
        uMovers: { value: Array.from({ length: MAX_MOVERS }, () => new THREE.Vector4()) }, uShifts: { value: Array.from({ length: MAX_MOVERS }, () => new THREE.Vector3()) },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tDepth; uniform mat4 uWorld; uniform mat4 uPrevious; uniform float uShutter;
        uniform vec4 uMovers[${MAX_MOVERS}]; uniform vec3 uShifts[${MAX_MOVERS}];
        void main() {
          vec4 p = uWorld * vec4(vec3(vUv, texture2D(tDepth, vUv).r) * 2.0 - 1.0, 1.0);
          vec3 world = p.xyz / p.w;
          float car = 0.0;
          for (int i = 0; i < ${MAX_MOVERS}; i++) {
            vec3 local = world - uMovers[i].xyz;
            // 차 아래 노면은 배경으로 남긴다.
            if (uMovers[i].w > 0.0 && local.y > 0.09 && dot(local, local) < uMovers[i].w * uMovers[i].w) { world -= uShifts[i]; car = 1.0; break; }
          }
          vec4 before = uPrevious * vec4(world, 1.0);
          vec2 shift = before.w > 0.01 ? (vUv - (before.xy / before.w * 0.5 + 0.5)) * uShutter : vec2(0.0);
          shift *= min(1.0, 0.045 / max(length(shift), 1e-5));
          gl_FragColor = vec4(shift, car, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
    this.blurMaterial = new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tVelocity: { value: this.velocity.texture } },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tColor; uniform sampler2D tVelocity;
        void main() {
          vec4 motion = texture2D(tVelocity, vUv);
          vec3 sharp = texture2D(tColor, vUv).rgb;
          if (dot(motion.xy, motion.xy) < 1e-7) { gl_FragColor = vec4(sharp, 1.0); return; }
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
          vec3 sum = sharp; float weight = 1.0;
          for (int i = 0; i < 10; i++) {
            vec2 at = vUv + motion.xy * ((float(i) + 0.5 + jitter) / 10.0 - 0.5);
            // 또렷한 차의 색이 흐려진 배경으로 번지지 않게 서로 섞지 않는다.
            float same = 1.0 - abs(texture2D(tVelocity, at).z - motion.z);
            sum += texture2D(tColor, at).rgb * same; weight += same;
          }
          gl_FragColor = vec4(sum / weight, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
  }

  /** 직전 프레임과의 차이를 유니폼에 담는다. 순간 이동이나 멈춘 화면이면 false. */
  private trackMotion(): boolean {
    const motion = this.scene.userData.motion as MotionInfo | undefined
    const now = performance.now()
    const seconds = (now - this.lastFrame) / 1000
    this.lastFrame = now
    const view = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
    this.eye.setFromMatrixPosition(this.camera.matrixWorld)
    const uniforms = this.velocityMaterial.uniforms
    let continuous = seconds < 0.12 && this.eye.distanceTo(this.previousEye) < 6
    const places = uniforms.uMovers.value as THREE.Vector4[]
    const shifts = uniforms.uShifts.value as THREE.Vector3[]
    for (let i = 0; i < MAX_MOVERS; i += 1) {
      const mover = motion?.movers[i]
      places[i].w = 0
      if (!mover?.visible) continue
      let before = this.previousMovers.get(mover)
      if (!before) {
        before = mover.position.clone()
        this.previousMovers.set(mover, before)
      }
      shifts[i].subVectors(mover.position, before)
      if (shifts[i].length() > 6) shifts[i].set(0, 0, 0)
      places[i].set(mover.position.x, mover.position.y, mover.position.z, 3.3)
      before.copy(mover.position)
    }
    uniforms.uPrevious.value.copy(this.previousView)
    uniforms.uWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse)
    // 셔터 시간을 60fps 기준으로 맞춰 주사율이 달라도 흐림의 길이가 같다.
    uniforms.uShutter.value = 0.62 * Math.min(1.5, 1 / 60 / Math.max(seconds, 1e-3))
    this.previousView.copy(view)
    this.previousEye.copy(this.eye)
    if (!motion?.enabled) continuous = false
    return continuous
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    this.target.setSize(w, h)
    this.velocity.setSize(w, h)
    this.occlusion.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1))
    this.occlusionMaterial.uniforms.uTexel.value.set(1 / w, 1 / h)
    this.composite.uniforms.uTexel.value.set(2 / w, 2 / h)
  }

  override render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target)
    renderer.clear()
    renderer.render(this.scene, this.camera)
    this.occlusionMaterial.uniforms.uProjection.value.copy(this.camera.projectionMatrix)
    this.occlusionMaterial.uniforms.uInverse.value.copy(this.camera.projectionMatrixInverse)
    this.composite.uniforms.uRange.value.set(this.camera.near, this.camera.far)
    this.draw(renderer, this.occlusionMaterial, this.occlusion)
    if (!this.trackMotion()) {
      this.draw(renderer, this.composite, read)
      return
    }
    this.draw(renderer, this.composite, write)
    this.draw(renderer, this.velocityMaterial, this.velocity)
    this.blurMaterial.uniforms.tColor.value = write.texture
    this.draw(renderer, this.blurMaterial, read)
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.quad.material = material
    renderer.setRenderTarget(target)
    this.quad.render(renderer)
  }

  override dispose(): void {
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.occlusion.dispose()
    this.occlusionMaterial.dispose()
    this.composite.dispose()
    this.velocity.dispose()
    this.velocityMaterial.dispose()
    this.blurMaterial.dispose()
    this.quad.dispose()
  }
}

/** 화면용 색으로 바뀐 뒤 적용하는 색보정과 비네트. */
export function gradeShader(grade: ColorGrade) {
  return {
    name: 'GradeShader',
    uniforms: {
      tDiffuse: { value: null },
      uShadows: { value: new THREE.Vector3(...grade.shadows) },
      uHighlights: { value: new THREE.Vector3(...grade.highlights) },
      uBoost: { value: 0 },
      uAdjust: { value: new THREE.Vector3(grade.saturation, grade.contrast, grade.vignette) },
    },
    vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      uniform sampler2D tDiffuse; uniform vec3 uShadows; uniform vec3 uHighlights; uniform vec3 uAdjust; uniform float uBoost;
      void main() {
        vec3 color = texture2D(tDiffuse, vUv).rgb;
        if (uBoost > 0.01) {
          // 부스터: 가장자리만 바깥으로 번지고 색이 살짝 갈라진다. 가운데 차와 앞길은 또렷하다.
          vec2 away = vUv - vec2(0.5, 0.46);
          float edge = smoothstep(0.24, 0.72, length(away)) * uBoost;
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 sum = vec3(0.0);
          for (int i = 0; i < 8; i++) {
            float t = (float(i) + jitter) / 8.0 * edge * 0.09;
            sum += vec3(texture2D(tDiffuse, vUv - away * (t + edge * 0.007)).r, texture2D(tDiffuse, vUv - away * t).g, texture2D(tDiffuse, vUv - away * max(0.0, t - edge * 0.007)).b);
          }
          color = mix(color, sum / 8.0 * (1.0 + edge * 0.12), smoothstep(0.0, 0.12, edge));
        }
        float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color *= mix(uShadows, uHighlights, smoothstep(0.08, 0.75, luma));
        color = mix(vec3(luma), color, uAdjust.x);
        color = (color - 0.45) * uAdjust.y + 0.45;
        vec2 centred = vUv - 0.5;
        color *= 1.0 - uAdjust.z * smoothstep(0.18, 0.62, dot(centred, centred) * 1.6);
        // 하늘처럼 완만한 색에서 띠가 보이지 않도록 아주 약한 디더를 더한다.
        float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
        gl_FragColor = vec4(clamp(color, 0.0, 1.0) + dither / 255.0, 1.0);
      }`,
  }
}
