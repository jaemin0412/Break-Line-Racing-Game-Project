import type { I18n } from '../engine/i18n'
import { AI_LEVELS } from '../game/aiLevels'
import { CornerMap } from '../game/cornerPreview'
import { Track } from '../game/track'
import { themeOf, type TimeAttackTrack } from '../game/tracks'

export type SoloMode = 'time-attack' | 'ai'

export const COURSE_TEMPLATE = /* html */ `
<section class="screen screen-course screen-modal" data-screen="course">
  <div class="modal course-modal">
    <header class="course-head"><h2 class="modal-title" data-i18n="course.title"></h2><p class="course-mode"></p></header>
    <div class="course-body">
      <figure class="course-preview">
        <svg class="course-map" viewBox="0 0 100 100" role="img"></svg>
        <figcaption><b class="course-preview-name"></b><span class="course-stars"></span></figcaption>
        <dl class="course-facts"></dl>
      </figure>
      <div class="course-cards" role="group" data-i18n-label="menu.track"></div>
    </div>
    <div class="course-level"><span data-i18n="menu.aiLevel"></span>
      <div class="seg" data-setting="aiLevel">${AI_LEVELS.map(level => `<button data-nav type="button" data-value="${level}" data-i18n="ai.${level}"></button>`).join('')}</div>
    </div>
    <nav class="menu menu-row">
      <button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button>
      <button data-nav class="btn btn-primary" data-action="course-start"><span data-i18n="course.start"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

type CourseShape = { road: string; shortcuts: string[]; start: string; length: number; corners: number; hard: number }

/** 코스를 100x100 지도에 맞춰 그린 선. 방향은 달리는 중의 미니맵과 같다. */
export function courseShape(data: TimeAttackTrack): CourseShape {
  const track = new Track(data)
  const points = [...track.samples, ...track.shortcuts.flatMap(route => route.samples)]
  const xs = points.map(point => point.x)
  const zs = points.map(point => point.z)
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const scale = 86 / Math.max(maxX - minX, maxZ - minZ, 1)
  // 추적 카메라에서 월드 +X는 화면 왼쪽이라 X를 뒤집는다.
  const at = (x: number, z: number) => `${(50 - (x - (minX + maxX) / 2) * scale).toFixed(1)} ${(50 - (z - (minZ + maxZ) / 2) * scale).toFixed(1)}`
  const line = (samples: readonly { x: number; z: number }[]) => {
    const stride = Math.max(1, Math.ceil(samples.length / 200))
    return `M${samples.filter((_, i) => i % stride === 0 || i === samples.length - 1).map(point => at(point.x, point.z)).join('L')}`
  }
  const start = track.samples[0]
  const reach = 3.4 / scale
  const { corners } = new CornerMap(track)
  return {
    road: `${line(track.samples)}Z`, shortcuts: track.shortcuts.map(route => line(route.samples)),
    start: `M${at(start.x - start.rx * reach, start.z - start.rz * reach)}L${at(start.x + start.rx * reach, start.z + start.rz * reach)}`,
    length: track.length, corners: corners.length, hard: corners.filter(corner => Math.abs(corner.turn) >= 1.35).length,
  }
}

const mapMarkup = (shape: CourseShape, shortcuts: boolean) =>
  `<path class="course-road-edge" d="${shape.road}"/>${shortcuts ? shape.shortcuts.map(d => `<path class="course-shortcut" d="${d}"/>`).join('') : ''}<path class="course-road" d="${shape.road}"/><path class="course-start-line" d="${shape.start}"/>`

export const stars = (difficulty: number): string => `${'★'.repeat(difficulty)}${'☆'.repeat(5 - difficulty)}`

/** 타임어택과 AI 레이스의 코스 선택 화면. */
export class CoursePanel {
  mode: SoloMode = 'time-attack'
  private readonly shapes = new Map<string, CourseShape>()

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, private readonly tracks: readonly TimeAttackTrack[],
    private readonly bestLabel: (trackId: string) => string) {}

  private shape(track: TimeAttackTrack): CourseShape {
    let shape = this.shapes.get(track.id)
    if (!shape) this.shapes.set(track.id, shape = courseShape(track))
    return shape
  }

  /** 한 칸 옆의 코스 id. 끝에서는 반대쪽으로 넘어간다. */
  neighbour(selected: string, direction: number): string {
    const index = this.tracks.findIndex(track => track.id === selected)
    return this.tracks[(index + direction + this.tracks.length) % this.tracks.length].id
  }

  render(selected: string): void {
    const q = (selector: string) => this.root.querySelector<HTMLElement>(`.screen-course ${selector}`)!
    const ai = this.mode === 'ai'
    q('.course-mode').textContent = this.i18n.t(ai ? 'course.mode.ai' : 'course.mode.timeAttack')
    q('.course-level').classList.toggle('is-hidden', !ai)
    const cards = q('.course-cards')
    if (cards.children.length === 0) cards.innerHTML = this.tracks.map((track, i) =>
      `${i === 0 || themeOf(track) !== themeOf(this.tracks[i - 1]) ? `<h3 class="course-theme">${this.i18n.t(`theme.${themeOf(track)}`)}</h3>` : ''}<button data-nav type="button" class="course-card" data-course="${track.id}"><svg viewBox="0 0 100 100" aria-hidden="true">${mapMarkup(this.shape(track), false)}</svg><span><b></b><em>${stars(track.difficulty)}</em><small></small></span></button>`).join('')
    const buttons = cards.querySelectorAll<HTMLElement>('.course-card')
    this.tracks.forEach((track, i) => {
      const card = buttons[i]
      card.setAttribute('aria-pressed', String(track.id === selected))
      if (track.id === selected) card.scrollIntoView({ block: 'nearest' })
      card.querySelector('b')!.textContent = track.name
      card.querySelector('small')!.textContent = this.bestLabel(track.id)
    })
    const track = this.tracks.find(item => item.id === selected) ?? this.tracks[0]
    const shape = this.shape(track)
    const map = q('.course-map')
    map.innerHTML = mapMarkup(shape, true)
    map.setAttribute('aria-label', track.name)
    q('.course-preview-name').textContent = track.name
    const rating = q('.course-stars')
    rating.textContent = stars(track.difficulty)
    rating.setAttribute('aria-label', this.i18n.t('menu.track.stars', { difficulty: track.difficulty }))
    const facts: [string, string][] = [
      ['course.length', this.i18n.t('course.length.value', { km: (shape.length / 1000).toFixed(2), laps: track.laps })],
      ['course.corners', this.i18n.t('course.corners.value', { count: shape.corners, hard: shape.hard })],
      ['course.shortcut', shape.shortcuts.length > 0 ? this.i18n.t('course.shortcut.open', { count: shape.shortcuts.length }) : this.i18n.t('course.shortcut.none')],
      ['course.best', this.bestLabel(track.id)],
    ]
    q('.course-facts').replaceChildren(...facts.map(([label, text]) => {
      const row = document.createElement('div')
      const term = document.createElement('dt')
      term.textContent = this.i18n.t(label)
      const value = document.createElement('dd')
      value.textContent = text
      row.append(term, value)
      return row
    }))
  }
}
