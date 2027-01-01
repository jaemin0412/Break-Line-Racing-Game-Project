import type { I18n } from '../engine/i18n'
import { VEHICLES } from '../game/vehicles'
import type { Leaderboard, RankRow } from '../net/account'

export const RANKING_TEMPLATE = /* html */ `
<section class="screen screen-ranking screen-modal" data-screen="ranking">
  <div class="modal ranking-modal">
    <h2 class="modal-title" data-i18n="ranking.title"></h2>
    <select data-nav class="track-select ranking-select" data-i18n-label="menu.track"></select>
    <table class="race-table ranking-table">
      <thead><tr><th data-i18n="race.place"></th><th data-i18n="race.driver"></th><th data-i18n="race.vehicle"></th><th data-i18n="race.time"></th></tr></thead>
      <tbody></tbody>
    </table>
    <p class="ranking-note" role="status"></p>
    <nav class="menu menu-row"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

/** 코스별 순위표. 서버에서 상위 기록과 내 순위를 받아 보여 준다. */
export class RankingPanel {
  private readonly select: HTMLSelectElement
  private request = 0

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, courses: readonly { id: string; name: string }[],
    private readonly load: (course: string) => Promise<Leaderboard | null>, private readonly formatTime: (ms: number) => string, private readonly loggedIn: () => boolean) {
    this.select = root.querySelector('.ranking-select')!
    this.select.replaceChildren(...courses.map(course => new Option(course.name, course.id)))
  }

  /** 코스를 열고 새로 불러온다. 늦게 온 이전 코스의 응답은 버린다. */
  async open(course: string): Promise<void> {
    this.select.value = course
    const request = this.request += 1
    this.render([], 'ranking.loading')
    const board = await this.load(course)
    if (request !== this.request) return
    if (!board) { this.render([], 'ranking.unavailable'); return }
    const rows = board.mine && !board.top.some(row => row.own) ? [...board.top, board.mine] : board.top
    this.render(rows, board.top.length === 0 ? 'ranking.empty' : this.loggedIn() ? board.mine ? 'ranking.note' : 'ranking.none' : 'ranking.guest')
  }

  private render(rows: readonly RankRow[], note: string): void {
    this.root.querySelector('.ranking-note')!.textContent = this.i18n.t(note)
    this.root.querySelector('.ranking-table')!.classList.toggle('is-hidden', rows.length === 0)
    this.root.querySelector('.ranking-table tbody')!.replaceChildren(...rows.map((row, i) => {
      const line = document.createElement('tr')
      line.classList.toggle('is-own', row.own)
      // 10위 밖의 내 기록은 사이가 비었다는 것을 선으로 보여 준다.
      line.classList.toggle('is-apart', i > 0 && row.rank > rows[i - 1].rank + 1)
      const vehicle = VEHICLES.find(item => item.id === row.vehicle)
      line.append(...[String(row.rank), row.nickname, vehicle ? this.i18n.t(vehicle.label) : '', this.formatTime(row.totalMs)].map(text => {
        const cell = document.createElement('td')
        cell.textContent = text
        return cell
      }))
      return line
    }))
  }
}
