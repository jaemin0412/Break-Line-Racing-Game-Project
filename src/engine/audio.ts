/**
 * Autoplay-safe Web Audio mixer. Loop files in /public/audio are preferred when present;
 * persistent Web Audio synthesis is the local, network-free fallback.
 * File names per role come from /public/audio/manifest.json; see the README there.
 */
import type { Seat, VehicleId } from '../net/protocol'
import { assetUrl } from './assets'
import { Music } from './music'

export type Sfx = 'wall' | 'count' | 'go' | 'lap' | 'finish' | 'join' | 'ui' | 'win' | 'lose'
type LoopKind = 'engine' | 'skid' | 'boost'
type LoopVoice = {
  filter: BiquadFilterNode
  assetInput: GainNode
  synthInput: GainNode
  output: GainNode
  buffer: AudioBuffer | null
  source: AudioBufferSourceNode | null
}

type RemoteVoice = { source: AudioBufferSourceNode; filter: BiquadFilterNode; panner: StereoPannerNode; output: GainNode; buffer: AudioBuffer }
/** 상대 차 한 대의 엔진 상태. `gain`은 거리로 줄인 0~1, `pan`은 화면 왼쪽 -1에서 오른쪽 1. */
export type RemoteEngineState = { seat: Seat; vehicle: VehicleId; rpm: number; gain: number; pan: number }

/** 차종마다 다른 엔진 음색. ATV는 카트 루프를 낮고 둔하게 재생한다. */
const ENGINE_TONES: Record<VehicleId, { rate: number; brightness: number }> = {
  kart: { rate: 1, brightness: 1 },
  formula: { rate: 1.2, brightness: 1.3 },
  aero: { rate: 1.08, brightness: 1.05 },
  turbo: { rate: 1.3, brightness: 1.45 },
  bike: { rate: 1.12, brightness: 1.25 },
  atv: { rate: 0.78, brightness: 0.72 },
  car: { rate: 0.88, brightness: 1.15 },
}
/** 공회전(약 0.16)에서 0.95배, 레드라인에서 2.8배로 재생한다. */
const engineRate = (rpm: number, vehicle: VehicleId): number => (0.6 + clamp01(rpm) * 2.2) * ENGINE_TONES[vehicle].rate

const LOOP_TRIM_SECONDS = 0.06
const LOOP_FADE_SECONDS = 0.12

/** MP3 앞뒤의 무음과 이음매를 없앤다. 끝부분을 앞부분에 겹쳐 등전력으로 넘긴다. */
export function crossfadeLoop(input: Float32Array, trim: number, fade: number): Float32Array<ArrayBuffer> {
  const length = input.length - trim * 2 - fade
  if (length <= fade) return new Float32Array(input)
  const output = new Float32Array(input.subarray(trim, trim + length))
  for (let i = 0; i < fade; i += 1) {
    const angle = (i / fade) * Math.PI / 2
    output[i] = input[trim + i] * Math.sin(angle) + input[trim + length + i] * Math.cos(angle)
  }
  return output
}

function seamlessLoop(context: AudioContext, buffer: AudioBuffer): AudioBuffer {
  const trim = Math.round(LOOP_TRIM_SECONDS * buffer.sampleRate)
  const fade = Math.round(LOOP_FADE_SECONDS * buffer.sampleRate)
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => crossfadeLoop(buffer.getChannelData(i), trim, fade))
  const loop = context.createBuffer(channels.length, channels[0].length, buffer.sampleRate)
  channels.forEach((channel, i) => loop.copyToChannel(channel, i))
  return loop
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))

export class Audio {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private music: GainNode | null = null
  private sfx: GainNode | null = null
  private voices: Partial<Record<LoopKind, LoopVoice>> = {}
  private engineOscA: OscillatorNode | null = null
  private engineOscB: OscillatorNode | null = null
  private musicPlayer: Music | null = null
  private musicDrive = false
  private musicOn = false
  private vehicle: VehicleId = 'kart'
  private engineBuffers: { engine?: AudioBuffer; engineBike?: AudioBuffer } = {}
  private impactBuffer: AudioBuffer | null = null
  private readonly remoteVoices = new Map<Seat, RemoteVoice>()
  private buffers = new Map<string, AudioBuffer>()
  private collisionNoise: AudioBuffer | null = null
  private assetsRequested = false
  private unlocked = false
  private muted = false
  private paused = false
  private hidden = false
  private pauseTimer = 0
  private engineActive = false
  private engineRpm = 0
  private engineShifting = false
  private engineThrottle = 0
  private driftIntensity = 0
  private boostActive = false
  private boostIntensity = 1
  private musicVolume = 0.7
  private sfxVolume = 0.8

  private readonly gestureUnlock = () => this.unlock()
  private readonly visibilityChange = () => {
    this.hidden = document.visibilityState === 'hidden'
    this.syncSuspension()
  }

  constructor() {
    // Do not construct AudioContext until a trusted user gesture reaches one of these listeners.
    this.hidden = document.visibilityState === 'hidden'
    window.addEventListener('pointerdown', this.gestureUnlock, { capture: true })
    window.addEventListener('keydown', this.gestureUnlock, { capture: true })
    document.addEventListener('visibilitychange', this.visibilityChange)
  }

  /** Kept for callers that used the former public context property. Access is intentionally lazy. */
  get ctx(): AudioContext {
    const context = this.ensureContext()
    if (!context) throw new Error('Web Audio API is not available in this browser')
    return context
  }

  unlock(): void {
    this.unlocked = true
    window.removeEventListener('pointerdown', this.gestureUnlock, { capture: true })
    window.removeEventListener('keydown', this.gestureUnlock, { capture: true })
    const context = this.ensureContext()
    if (!context) return
    this.loadLoopAssets()
    this.applyMasterGain()
    this.syncSuspension()
  }

  /** Volumes in 0..1. Values are cached before the first gesture without creating a context. */
  setVolumes(music: number, sfx: number, muted = false): void {
    this.musicVolume = clamp01(music)
    this.sfxVolume = clamp01(sfx)
    this.muted = muted
    const context = this.context
    if (!context || !this.music || !this.sfx) return
    const t = context.currentTime
    this.music.gain.setTargetAtTime(this.musicVolume * 0.85, t, 0.06)
    this.sfx.gain.setTargetAtTime(this.sfxVolume * 0.8, t, 0.06)
    this.applyMasterGain()
  }

  /** Fade and suspend while the in-game menu is open. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    this.syncSuspension()
  }

  async load(url: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(url)
    if (cached) return cached
    const context = this.ensureContext()
    if (!context) throw new Error('Web Audio API is not available in this browser')
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Audio file request failed (${response.status}): ${url}`)
    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    this.buffers.set(url, buffer)
    return buffer
  }

  playBuffer(buffer: AudioBuffer, bus: 'music' | 'sfx' = 'sfx', loop = false): AudioBufferSourceNode {
    const context = this.ensureContext()
    if (!context) throw new Error('Web Audio API is not available in this browser')
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    source.connect(bus === 'music' ? this.music! : this.sfx!)
    source.start()
    return source
  }

  play(name: Sfx): void {
    const context = this.context
    if (!context || context.state !== 'running' || !this.sfx) return
    const t = context.currentTime
    const tone = (freq: number, end: number, dur: number, type: OscillatorType, vol: number, delay = 0) => {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = type
      oscillator.frequency.setValueAtTime(freq, t + delay)
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(end, 20), t + delay + dur)
      gain.gain.setValueAtTime(0.0001, t + delay)
      gain.gain.exponentialRampToValueAtTime(vol, t + delay + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur)
      oscillator.connect(gain).connect(this.sfx!)
      oscillator.start(t + delay)
      oscillator.stop(t + delay + dur + 0.05)
    }
    switch (name) {
      case 'wall': tone(96, 38, 0.22, 'square', 0.34); tone(260, 70, 0.12, 'sawtooth', 0.14); break
      case 'count': tone(520, 520, 0.12, 'triangle', 0.25); break
      case 'go': tone(780, 1040, 0.22, 'triangle', 0.3); break
      case 'lap': tone(880, 880, 0.09, 'triangle', 0.2); tone(1174, 1174, 0.13, 'triangle', 0.18, 0.09); break
      case 'finish': [659, 784, 988, 1319].forEach((f, i) => tone(f, f * 1.01, 0.26, 'triangle', 0.24, i * 0.1)); break
      case 'join': tone(660, 990, 0.14, 'sine', 0.25); tone(990, 1320, 0.16, 'sine', 0.2, 0.08); break
      case 'ui': tone(660, 700, 0.06, 'triangle', 0.18); break
      case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(f, f * 1.01, 0.3, 'triangle', 0.25, i * 0.11)); break
      case 'lose': [392, 330, 262].forEach((f, i) => tone(f, f * 0.98, 0.38, 'sine', 0.25, i * 0.16)); break
    }
  }

  /** A synchronized low punch and filtered metallic scrape, panned from the hit direction. */
  playCollision(severity: number, pan: number, delayMs = 0): void {
    const context = this.context
    if (!context || context.state !== 'running' || !this.sfx) return
    const amount = clamp01(severity)
    if (amount < 0.035) return
    const t = context.currentTime + Math.max(0, Math.min(300, delayMs)) / 1000
    const panner = typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null
    if (panner) panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t)
    const output = panner ?? this.sfx
    if (panner) panner.connect(this.sfx)

    const low = context.createOscillator()
    const lowGain = context.createGain()
    low.type = 'sine'
    low.frequency.setValueAtTime(78 + amount * 42, t)
    low.frequency.exponentialRampToValueAtTime(34 + amount * 12, t + 0.22)
    lowGain.gain.setValueAtTime(0.0001, t)
    lowGain.gain.exponentialRampToValueAtTime(0.035 + amount * 0.22, t + 0.008)
    lowGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26)
    low.connect(lowGain).connect(output)
    low.start(t)
    low.stop(t + 0.29)

    if (!this.collisionNoise) return
    const noise = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const noiseGain = context.createGain()
    noise.buffer = this.collisionNoise
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(900 + amount * 4200, t)
    filter.frequency.exponentialRampToValueAtTime(420 + amount * 520, t + 0.2)
    filter.Q.setValueAtTime(0.8 + amount * 1.1, t)
    noiseGain.gain.setValueAtTime(0.0001, t)
    noiseGain.gain.exponentialRampToValueAtTime(0.018 + amount * 0.15, t + 0.006)
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24)
    noise.connect(filter).connect(noiseGain).connect(output)
    noise.start(t)
    noise.stop(t + 0.27)
  }

  /** Starts (or resumes) the single persistent engine voice. */
  startEngine(): void {
    this.engineActive = true
    const context = this.unlocked ? this.ensureContext() : null
    if (!context) return
    this.applyEngine()
  }

  /** `rpm` is 0..1 of the redline (see `Gearbox`); `throttle` is 0..1. */
  setEngine(rpm: number, throttle: number, shifting = false): void {
    this.engineRpm = clamp01(rpm)
    this.engineShifting = shifting
    this.engineThrottle = clamp01(throttle)
    if (this.context?.state === 'running') this.applyEngine()
  }

  /** 내 차종. 엔진 루프와 음색이 바뀐다. */
  setVehicle(vehicle: VehicleId): void {
    if (this.vehicle === vehicle) return
    this.vehicle = vehicle
    this.selectEngineLoop()
  }

  /** 지금 들리는 상대 차 전부를 매 프레임 넘긴다. 목록에서 빠진 차의 소리는 사라진다. */
  setRemoteEngines(engines: readonly RemoteEngineState[]): void {
    const context = this.context
    if (!context || context.state !== 'running') return
    const t = context.currentTime
    for (const [seat, voice] of this.remoteVoices) {
      if (!engines.some(engine => engine.seat === seat)) voice.output.gain.setTargetAtTime(0, t, 0.12)
    }
    for (const engine of engines) {
      const buffer = this.engineBuffer(engine.vehicle)
      if (!buffer) continue
      const voice = this.remoteVoice(context, engine.seat, buffer)
      const gain = clamp01(engine.gain)
      voice.source.playbackRate.setTargetAtTime(engineRate(engine.rpm, engine.vehicle), t, 0.05)
      // 멀수록 고음부터 사라진다.
      voice.filter.frequency.setTargetAtTime((500 + gain * 4200) * ENGINE_TONES[engine.vehicle].brightness, t, 0.08)
      voice.panner.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, engine.pan)), t, 0.06)
      voice.output.gain.setTargetAtTime(gain * 0.5, t, 0.08)
    }
  }

  private remoteVoice(context: AudioContext, seat: Seat, buffer: AudioBuffer): RemoteVoice {
    const existing = this.remoteVoices.get(seat)
    if (existing?.buffer === buffer) return existing
    if (existing) {
      existing.source.stop()
      existing.output.disconnect()
    }
    const source = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const panner = context.createStereoPanner()
    const output = context.createGain()
    source.buffer = buffer
    source.loop = true
    filter.type = 'lowpass'
    output.gain.value = 0
    source.connect(filter).connect(panner).connect(output).connect(this.sfx!)
    // 같은 루프를 같은 위치에서 재생하면 한 대처럼 들리므로 시작점을 흩어 놓는다.
    source.start(0, Math.random() * buffer.duration)
    const voice = { source, filter, panner, output, buffer }
    this.remoteVoices.set(seat, voice)
    return voice
  }

  /** 벽이나 구조물에 부딪히는 소리. `amount`는 0~1. */
  playImpact(amount: number): void {
    const context = this.context
    if (!context || context.state !== 'running' || !this.sfx) return
    if (!this.impactBuffer) {
      this.play('wall')
      return
    }
    const strength = clamp01(amount)
    const gain = context.createGain()
    gain.gain.value = 0.2 + strength * 0.5
    const source = context.createBufferSource()
    source.buffer = this.impactBuffer
    source.playbackRate.value = 1.15 - strength * 0.3
    source.connect(gain).connect(this.sfx)
    source.start()
  }

  /** `intensity` is a read-only telemetry value in 0..1, not a simulation input. */
  setDrift(intensity: number): void {
    this.driftIntensity = clamp01(intensity)
    const voice = this.voices.skid
    const context = this.context
    if (!voice || !context || context.state !== 'running') return
    const t = context.currentTime
    const amount = this.driftIntensity
    voice.filter.frequency.setTargetAtTime(1200 + amount * 1300, t, 0.08)
    voice.filter.Q.setTargetAtTime(0.7 + amount * 0.9, t, 0.08)
    voice.output.gain.setTargetAtTime(amount * (voice.source ? 1.1 : 0.24), t, 0.09)
    if (voice.source) voice.source.playbackRate.setTargetAtTime(0.82 + amount * 0.4, t, 0.09)
  }

  /** Starts the turbo loop and impact sweep on the rising edge; fades the loop out when spent. */
  setBoost(active: boolean, intensity = 1): void {
    const rising = active && !this.boostActive
    this.boostActive = active
    this.boostIntensity = clamp01(intensity)
    const voice = this.voices.boost
    const context = this.context
    if (voice && context?.state === 'running') {
      const t = context.currentTime
      voice.filter.frequency.setTargetAtTime(900 + this.boostIntensity * 3000, t, 0.07)
      voice.filter.Q.setTargetAtTime(0.45 + this.boostIntensity * 0.6, t, 0.07)
      voice.output.gain.setTargetAtTime(active ? 0.22 + this.boostIntensity * 0.08 : 0, t, active ? 0.045 : 0.18)
      if (voice.source) voice.source.playbackRate.setTargetAtTime(0.9 + this.boostIntensity * 0.35, t, 0.08)
    }
    if (rising) this.playBoostImpact()
  }

  stopEngine(): void {
    this.engineActive = false
    const voice = this.voices.engine
    const context = this.context
    if (voice && context) voice.output.gain.setTargetAtTime(0, context.currentTime, 0.16)
    this.setDrift(0)
    this.setBoost(false)
    this.setRemoteEngines([])
    this.setMusicDrive(false)
  }

  /** 달리는 동안 드럼과 베이스를 넣고, 그 밖에는 패드와 아르페지오만 남긴다. */
  setMusicDrive(driving: boolean): void {
    this.musicDrive = driving
    if (this.musicPlayer) this.musicPlayer.driving = driving
  }

  startMusic(): void {
    this.musicOn = true
    if (!this.context && !this.unlocked) return
    this.ensureContext()
    this.scheduleMusic()
  }

  stopMusic(): void {
    this.musicOn = false
    this.musicPlayer?.stop()
  }

  private ensureContext(): AudioContext | null {
    if (this.context) return this.context
    if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return null
    const context = new window.AudioContext()
    this.context = context
    this.buildGraph(context)
    return context
  }

  private buildGraph(context: AudioContext): void {
    const master = context.createGain()
    const compressor = context.createDynamicsCompressor()
    const music = context.createGain()
    const sfx = context.createGain()
    master.gain.value = 1
    compressor.threshold.value = -18
    compressor.knee.value = 18
    compressor.ratio.value = 5
    compressor.attack.value = 0.004
    compressor.release.value = 0.22
    music.gain.value = this.musicVolume * 0.85
    sfx.gain.value = this.sfxVolume * 0.8
    music.connect(master)
    sfx.connect(master)
    master.connect(compressor).connect(context.destination)
    this.master = master
    this.music = music
    this.sfx = sfx

    const engine = this.createVoice(context, 'lowpass', 680, 1.1)
    const skid = this.createVoice(context, 'bandpass', 1500, 1.1)
    const boost = this.createVoice(context, 'bandpass', 1600, 0.8)
    this.voices = { engine, skid, boost }

    // Persistent, paired detuned oscillators are only made once for the synthesized fallback.
    const engineA = context.createOscillator()
    const engineB = context.createOscillator()
    engineA.type = 'sawtooth'
    engineB.type = 'triangle'
    engineA.frequency.value = 50
    engineB.frequency.value = 50
    engineB.detune.value = 7
    engineA.connect(engine.synthInput)
    engineB.connect(engine.synthInput)
    engineA.start()
    engineB.start()
    this.engineOscA = engineA
    this.engineOscB = engineB

    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
    const channel = noise.getChannelData(0)
    for (let i = 0; i < channel.length; i += 1) channel[i] = Math.random() * 2 - 1
    const collisionNoise = context.createBuffer(1, Math.max(1, Math.floor(context.sampleRate * 0.3)), context.sampleRate)
    const collisionChannel = collisionNoise.getChannelData(0)
    for (let i = 0; i < collisionChannel.length; i += 1) collisionChannel[i] = Math.random() * 2 - 1
    this.collisionNoise = collisionNoise
    this.musicPlayer = new Music(context, music, noise)
    this.musicPlayer.driving = this.musicDrive
    const skidNoise = context.createBufferSource()
    skidNoise.buffer = noise
    skidNoise.loop = true
    skidNoise.connect(skid.synthInput)
    skidNoise.start()
    const boostNoise = context.createBufferSource()
    boostNoise.buffer = noise
    boostNoise.loop = true
    boostNoise.connect(boost.synthInput)
    boostNoise.start()
    this.applyEngine()
    this.setDrift(this.driftIntensity)
    this.setBoost(this.boostActive, this.boostIntensity)
  }

  private createVoice(context: AudioContext, type: BiquadFilterType, frequency: number, q: number): LoopVoice {
    const filter = context.createBiquadFilter()
    const assetInput = context.createGain()
    const synthInput = context.createGain()
    const output = context.createGain()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    assetInput.gain.value = 0
    synthInput.gain.value = 1
    output.gain.value = 0
    assetInput.connect(filter)
    synthInput.connect(filter)
    filter.connect(output).connect(this.sfx!)
    return { filter, assetInput, synthInput, output, buffer: null, source: null }
  }

  private loadLoopAssets(): void {
    const context = this.context
    if (!context || this.assetsRequested) return
    this.assetsRequested = true
    void fetch(assetUrl('audio/manifest.json')).then(response => response.ok ? response.json() : null).then(raw => {
      if (!raw || this.context !== context || typeof raw !== 'object') return
      for (const kind of ['engine', 'engineBike', 'skid', 'boost', 'impact'] as const) {
        const filenames = (raw as Record<string, unknown>)[kind]
        if (!Array.isArray(filenames)) continue
        const safeNames = filenames.filter((name): name is string =>
          typeof name === 'string' && /^[a-z0-9][a-z0-9._-]*\.(mp3|wav)$/i.test(name),
        )
        if (!safeNames.length) continue
        void this.fetchFirstLoop(context, safeNames).then(buffer => {
          if (!buffer || this.context !== context) return
          if (kind === 'impact') {
            this.impactBuffer = buffer
            return
          }
          const loop = seamlessLoop(context, buffer)
          if (kind === 'engine' || kind === 'engineBike') {
            this.engineBuffers[kind] = loop
            this.selectEngineLoop()
            return
          }
          const voice = this.voices[kind]
          if (voice && !voice.buffer) this.attachLoop(context, voice, loop)
        }).catch(() => {
          // Missing/unreadable optional files deliberately select the always-ready synthesized loop.
        })
      }
    }).catch(() => {
      // A missing manifest is treated just like missing loop files: keep the synth fallback.
    })
  }

  private async fetchFirstLoop(context: AudioContext, filenames: string[]): Promise<AudioBuffer | null> {
    for (const filename of filenames) {
      try {
        const response = await fetch(assetUrl(`audio/${filename}`))
        if (!response.ok) continue
        const buffer = await context.decodeAudioData(await response.arrayBuffer())
        return buffer
      } catch {
        // Try the alternate supported local format.
      }
    }
    return null
  }

  private applyEngine(): void {
    const context = this.context
    const voice = this.voices.engine
    if (!context || context.state !== 'running' || !voice) return
    const t = context.currentTime
    const rpm = this.engineRpm
    const throttle = this.engineThrottle
    const tone = ENGINE_TONES[this.vehicle]
    const pitch = (46 + rpm * 150) * tone.rate
    this.engineOscA?.frequency.setTargetAtTime(pitch, t, 0.03)
    this.engineOscB?.frequency.setTargetAtTime(pitch * 1.006, t, 0.03)
    // 가속 페달을 밟으면 배기음이 열리고, 떼면 먹먹해진다.
    voice.filter.frequency.setTargetAtTime((700 + rpm * 3200 + throttle * 2600) * tone.brightness, t, 0.06)
    const load = this.engineShifting ? 0.35 : 0.55 + throttle * 0.45
    // 녹음 루프는 합성 파형보다 평균 음량이 작아서 더 키운다.
    const level = this.engineActive ? (0.16 + rpm * 0.2) * load * (voice.source ? 2.1 : 1) : 0
    voice.output.gain.setTargetAtTime(level, t, this.engineShifting ? 0.02 : 0.06)
    if (voice.source) voice.source.playbackRate.setTargetAtTime(engineRate(rpm, this.vehicle), t, 0.035)
  }

  /** 차종에 맞는 엔진 루프로 바꾼다. 파일이 없으면 합성음이 그대로 울린다. */
  private selectEngineLoop(): void {
    const context = this.context
    const voice = this.voices.engine
    if (!context || !voice) return
    const buffer = this.engineBuffer(this.vehicle)
    if (!buffer || voice.buffer === buffer) return
    voice.source?.stop()
    voice.source?.disconnect()
    this.attachLoop(context, voice, buffer)
    this.applyEngine()
  }

  private engineBuffer(vehicle: VehicleId): AudioBuffer | null {
    return (vehicle === 'bike' ? this.engineBuffers.engineBike : null) ?? this.engineBuffers.engine ?? null
  }

  private attachLoop(context: AudioContext, voice: LoopVoice, buffer: AudioBuffer): void {
    voice.buffer = buffer
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(voice.assetInput)
    source.start()
    voice.source = source
    const t = context.currentTime
    voice.assetInput.gain.setTargetAtTime(1, t, 0.16)
    voice.synthInput.gain.setTargetAtTime(0, t, 0.16)
  }

  private playBoostImpact(): void {
    const context = this.context
    if (!context || context.state !== 'running' || !this.sfx) return
    const t = context.currentTime
    const low = context.createOscillator()
    const lowGain = context.createGain()
    low.type = 'sine'
    low.frequency.setValueAtTime(120, t)
    low.frequency.exponentialRampToValueAtTime(42, t + 0.28)
    lowGain.gain.setValueAtTime(0.0001, t)
    lowGain.gain.exponentialRampToValueAtTime(0.24, t + 0.012)
    lowGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34)
    low.connect(lowGain).connect(this.sfx)
    low.start(t)
    low.stop(t + 0.38)

    const sweep = context.createOscillator()
    const sweepFilter = context.createBiquadFilter()
    const sweepGain = context.createGain()
    sweep.type = 'sawtooth'
    sweep.frequency.setValueAtTime(190, t)
    sweep.frequency.exponentialRampToValueAtTime(1500, t + 0.28)
    sweepFilter.type = 'highpass'
    sweepFilter.frequency.value = 260
    sweepGain.gain.setValueAtTime(0.0001, t)
    sweepGain.gain.exponentialRampToValueAtTime(0.09, t + 0.035)
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32)
    sweep.connect(sweepFilter).connect(sweepGain).connect(this.sfx)
    sweep.start(t)
    sweep.stop(t + 0.36)
  }

  private scheduleMusic(): void {
    if (!this.musicOn || this.paused || this.hidden || !this.context) return
    this.musicPlayer?.start()
  }

  private syncSuspension(): void {
    const context = this.context
    if (!context || !this.unlocked) return
    const shouldSuspend = this.paused || this.hidden
    clearTimeout(this.pauseTimer)
    if (shouldSuspend) {
      this.applyMasterGain()
      this.pauseTimer = window.setTimeout(() => {
        if ((this.paused || this.hidden) && context.state === 'running') void context.suspend().catch(() => {})
      }, 150)
      this.musicPlayer?.stop()
      return
    }
    if (context.state !== 'running') {
      void context.resume().then(() => {
        this.applyMasterGain()
        this.applyStoredTelemetry()
        this.scheduleMusic()
      }).catch(() => {})
    } else {
      this.applyMasterGain()
      this.applyStoredTelemetry()
      this.scheduleMusic()
    }
  }

  private applyMasterGain(): void {
    const context = this.context
    if (!context || !this.master) return
    const suppressed = this.muted || this.paused || this.hidden
    this.master.gain.setTargetAtTime(suppressed ? 0 : 1, context.currentTime, suppressed ? 0.055 : 0.09)
  }

  private applyStoredTelemetry(): void {
    this.applyEngine()
    this.setDrift(this.driftIntensity)
    this.setBoost(this.boostActive, this.boostIntensity)
  }
}

/** Explicit alias for code that prefers the manager name; `Audio` remains the existing API. */
export { Audio as AudioManager }
