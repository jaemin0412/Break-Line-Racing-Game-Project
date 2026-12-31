/**
 * 파일 없이 만드는 배경 음악. 메뉴와 카운트다운에서는 패드와 아르페지오만, 달리는 동안에는
 * 드럼과 베이스가 더해진다. 음표는 16분음표 단위로 조금씩 앞서 예약한다.
 */
export const BPM = 132
export const STEPS_PER_BAR = 16
const STEP_SECONDS = 60 / BPM / 4
const LOOKAHEAD_SECONDS = 0.35
const TICK_MS = 90

type Bar = { root: number; chord: number[] }
/** Am – F – C – G. 근음은 베이스, 화음은 패드와 아르페지오가 쓴다(Hz). */
const BARS: readonly Bar[] = [
  { root: 55, chord: [220, 261.63, 329.63] },
  { root: 43.65, chord: [174.61, 220, 261.63] },
  { root: 65.41, chord: [196, 261.63, 329.63] },
  { root: 49, chord: [196, 246.94, 293.66] },
]
const BASS = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 2, 0]
const ARP = [0, 1, 2, 1, 0, 2, 1, 2]

export type MusicStep = { kick: boolean; snare: boolean; hat: 0 | 1 | 2; bass: number; arp: number; pad: number[] | null }

/** 한 스텝에서 울릴 음. `step`은 음악이 시작된 뒤의 16분음표 번호다. */
export function musicStep(step: number, driving: boolean): MusicStep {
  const inBar = step % STEPS_PER_BAR
  const barIndex = Math.floor(step / STEPS_PER_BAR)
  const bar = BARS[barIndex % BARS.length]
  // 네 마디마다 마지막에 드럼을 채워 반복이 덜 지루하게 한다.
  const fill = driving && barIndex % 4 === 3 && inBar >= 12
  return {
    kick: driving && inBar % 4 === 0,
    snare: driving && (inBar === 4 || inBar === 12 || (fill && inBar % 2 === 1)),
    hat: !driving ? 0 : inBar % 4 === 2 ? 2 : 1,
    bass: driving ? bar.root * BASS[inBar] : 0,
    arp: driving || inBar % 2 === 0 ? bar.chord[ARP[inBar % ARP.length]] * (driving && barIndex % 8 >= 4 ? 2 : 1) : 0,
    pad: inBar === 0 ? bar.chord : null,
  }
}

export class Music {
  driving = false
  private timer = 0
  private step = 0
  private nextAt = 0
  private readonly lowpass: BiquadFilterNode

  constructor(private readonly context: AudioContext, private readonly output: AudioNode, private readonly noise: AudioBuffer) {
    this.lowpass = context.createBiquadFilter()
    this.lowpass.type = 'lowpass'
    this.lowpass.frequency.value = 1500
    this.lowpass.Q.value = 0.8
    this.lowpass.connect(output)
  }

  /** 이미 재생 중이면 그대로 둔다. 멈췄다가 다시 부르면 이어서 재생한다. */
  start(): void {
    if (this.timer) return
    this.nextAt = this.context.currentTime + 0.05
    this.tick()
  }

  stop(): void {
    clearTimeout(this.timer)
    this.timer = 0
  }

  private readonly tick = (): void => {
    const now = this.context.currentTime
    // 탭이 느려져 밀린 음은 한꺼번에 울리지 않고 건너뛴다.
    if (this.nextAt < now) this.nextAt = now + 0.02
    while (this.nextAt < now + LOOKAHEAD_SECONDS) {
      this.schedule(musicStep(this.step, this.driving), this.nextAt)
      this.step += 1
      this.nextAt += STEP_SECONDS
    }
    this.timer = setTimeout(this.tick, TICK_MS) as unknown as number
  }

  private schedule(notes: MusicStep, at: number): void {
    if (notes.kick) this.kick(at)
    if (notes.snare) this.hit(at, 1900, 0.13, 0.16, 'bandpass')
    if (notes.hat) this.hit(at, 7800, notes.hat === 2 ? 0.075 : 0.03, notes.hat === 2 ? 0.055 : 0.04, 'highpass')
    if (notes.bass) this.tone(at, notes.bass, STEP_SECONDS * 0.95, 'sawtooth', 0.2, 0.006)
    if (notes.arp) this.tone(at, notes.arp * 2, STEP_SECONDS * 1.6, 'triangle', this.driving ? 0.055 : 0.04, 0.008)
    if (notes.pad) for (const frequency of notes.pad) for (const detune of [-7, 7]) this.tone(at, frequency, STEP_SECONDS * STEPS_PER_BAR * 1.05, 'sawtooth', 0.016, 0.35, detune)
  }

  private tone(at: number, frequency: number, duration: number, type: OscillatorType, level: number, attack: number, detune = 0): void {
    const oscillator = this.context.createOscillator()
    const gain = this.context.createGain()
    oscillator.type = type
    oscillator.frequency.value = frequency
    oscillator.detune.value = detune
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.linearRampToValueAtTime(level, at + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    oscillator.connect(gain).connect(this.lowpass)
    oscillator.start(at)
    oscillator.stop(at + duration + 0.02)
  }

  private kick(at: number): void {
    const oscillator = this.context.createOscillator()
    const gain = this.context.createGain()
    oscillator.frequency.setValueAtTime(135, at)
    oscillator.frequency.exponentialRampToValueAtTime(44, at + 0.11)
    gain.gain.setValueAtTime(0.42, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2)
    oscillator.connect(gain).connect(this.output)
    oscillator.start(at)
    oscillator.stop(at + 0.22)
  }

  private hit(at: number, frequency: number, level: number, duration: number, type: BiquadFilterType): void {
    const source = this.context.createBufferSource()
    const filter = this.context.createBiquadFilter()
    const gain = this.context.createGain()
    source.buffer = this.noise
    filter.type = type
    filter.frequency.value = frequency
    gain.gain.setValueAtTime(level, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    source.connect(filter).connect(gain).connect(this.output)
    source.start(at)
    source.stop(at + duration + 0.02)
  }
}
