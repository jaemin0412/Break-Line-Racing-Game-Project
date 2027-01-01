import type { I18n } from '../engine/i18n'
import { REPLAY_CAMERAS, type ReplayCamera } from '../game/cinematics'

export type ReplayView = { ms: number; durationMs: number; playing: boolean; speed: number; camera: ReplayCamera }
export type ReplayPatch = Partial<Pick<ReplayView, 'ms' | 'playing' | 'speed' | 'camera'>>

const SPEEDS = [0.25, 0.5, 1, 2]
const SEEK_MS = 5000

export const REPLAY_TEMPLATE = /* html */ `
<section class="screen screen-replay" data-screen="replay">
  <div class="replay-badge"><i></i><span data-i18n="replay.title"></span><b class="replay-course"></b></div>
  <div class="replay-bar">
    <button data-nav class="replay-play" type="button" data-action="replay-play">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path class="replay-icon-play" d="M7 4.5v15l12-7.5z" fill="currentColor"/><path class="replay-icon-pause" d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor"/></svg>
    </button>
    <span class="replay-time"></span>
    <input data-nav class="replay-seek" type="range" min="0" max="1" step="0.001" value="0" data-i18n-label="replay.seek">
    <button data-nav class="replay-option" type="button" data-action="replay-speed"></button>
    <button data-nav class="replay-option replay-camera" type="button" data-action="replay-camera"></button>
    <button data-nav class="replay-option" type="button" data-action="replay-close" data-i18n="replay.close"></button>
  </div>
</section>`

/** 리플레이 재생 막대. 재생 자체는 게임이 하고, 여기서는 상태를 보여 주고 조작을 넘긴다. */
export class ReplayPanel {
  private view: ReplayView = { ms: 0, durationMs: 1, playing: false, speed: 1, camera: 'auto' }
  private shown = ''

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, private readonly control: (patch: ReplayPatch) => void, private readonly formatTime: (ms: number) => string) {}

  open(course: string): void {
    this.q('.replay-course').textContent = course
    this.shown = ''
  }

  update(view: ReplayView): void {
    this.view = { ...view }
    const progress = view.ms / Math.max(1, view.durationMs)
    const seek = this.q<HTMLInputElement>('.replay-seek')
    seek.value = String(progress)
    seek.style.setProperty('--fill', `${progress * 100}%`)
    this.q('.replay-time').textContent = `${this.formatTime(view.ms)} / ${this.formatTime(view.durationMs)}`
    const key = `${view.playing}:${view.speed}:${view.camera}`
    if (key === this.shown) return
    this.shown = key
    const play = this.q('.replay-play')
    play.dataset.playing = String(view.playing)
    play.setAttribute('aria-label', this.i18n.t(view.playing ? 'replay.pause' : 'replay.play'))
    this.q('[data-action="replay-speed"]').textContent = this.i18n.t('replay.speed', { speed: view.speed })
    this.q('.replay-camera').textContent = this.i18n.t(`replay.camera.${view.camera}`)
  }

  toggle(): void {
    this.control({ playing: !this.view.playing })
  }

  nextSpeed(): void {
    this.control({ speed: SPEEDS[(SPEEDS.indexOf(this.view.speed) + 1) % SPEEDS.length] })
  }

  nextCamera(): void {
    this.control({ camera: REPLAY_CAMERAS[(REPLAY_CAMERAS.indexOf(this.view.camera) + 1) % REPLAY_CAMERAS.length] })
  }

  skip(direction: number): void {
    this.control({ ms: this.view.ms + direction * SEEK_MS })
  }

  seek(progress: number): void {
    this.control({ ms: progress * this.view.durationMs })
  }

  private q<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(`.screen-replay ${selector}`)!
  }
}
