import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { Input } from '../engine/input'
import type { Quality, SaveData, SaveStore } from '../engine/save'
import { SEAT_COLORS } from '../game/carView'
import { MAX_BOOST_SLOTS } from '../game/localCar'
import type { TimeAttackTrack } from '../game/tracks'
import { VEHICLES, writeVehiclePreference, type VehicleId } from '../game/vehicles'
import { sanitizeRoom, SEATS, type Role, type RoomState, type Seat } from '../net/protocol'

export type Screen = 'boot' | 'title' | 'hud' | 'menu' | 'settings' | 'results'
/** Connection status shown before the first snapshot or when the service is not usable. */
export type NetStatus = 'connecting' | 'reconnecting' | 'unavailable' | 'update' | 'error' | 'replaced' | 'full' | 'online'

export type UiActions = {
  play(room: string): void
  timeAttack(trackId: string): void
  vehicle(id: VehicleId): void
  /** Open or close the in-match menu. The race keeps running on the server either way. */
  menu(open: boolean): void
  leave(): void
  invite(): void
  settings(patch: Partial<SaveData>): void
}

export type HudView = {
  mode: 'online' | 'time-attack'
  room: string
  role: Role
  status: NetStatus
  state: RoomState | null
  phaseSeconds: number
  /** km/h. */
  speed: number
  lap: number
  laps: number
  place: number
  timeMs: number
  bestLapMs: number
  driftCharge: number
  boostCharge: number
  boostSlots: number
  drifting: boolean
  boosting: boolean
}

const ICON = {
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3v18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M5 4h11l-1.6 3.5L16 11H5z" fill="currentColor"/><path d="M5 12h9l-1.4 3.2L14 18H5z" fill="currentColor" opacity=".55"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="3" rx="1.5" fill="currentColor"/><rect x="4" y="10.5" width="16" height="3" rx="1.5" fill="currentColor"/><rect x="4" y="16" width="16" height="3" rx="1.5" fill="currentColor"/></svg>',
}

/** Glyphs for control hints, per input method. */
const GLYPH = {
  keyboard: { keys: '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>', select: '<kbd>Enter</kbd>', back: '<kbd>Esc</kbd>' },
  gamepad: { keys: '<kbd class="round">L</kbd>', select: '<kbd class="round a">A</kbd>', back: '<kbd class="round b">B</kbd>' },
}

const formatTime = (ms: number): string => {
  const total = Math.max(0, ms)
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const hundredths = Math.floor((total % 1000) / 10)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`
}

/**
 * DOM game UI: title with room code, race HUD, in-match menu and settings as HTML/CSS layered over
 * the canvas. Every screen is keyboard-, gamepad- and touch-navigable; text comes from i18n keys.
 */
export class Ui {
  screen: Screen = 'boot'
  private readonly root: HTMLElement
  private readonly stack: Screen[] = []
  private hudCache = new Map<string, string>()
  private navRepeat = 0
  private lastMethod = ''
  private goUntil = 0
  private launchBoostUntil = 0
  private copiedUntil = 0
  private selectedTrackId = ''
  private selectedVehicleId: VehicleId

  constructor(
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly audio: Audio,
    private readonly input: Input,
    private readonly actions: UiActions,
    private readonly tracks: readonly TimeAttackTrack[],
    initialVehicleId: VehicleId,
  ) {
    this.root = document.getElementById('ui')!
    this.selectedVehicleId = initialVehicleId
    let savedTrack: string | null = null
    try { savedTrack = localStorage.getItem('brakeline.timeAttackTrack') } catch {}
    this.selectedTrackId = tracks.some(track => track.id === savedTrack) ? savedTrack! : tracks[0].id
    this.root.innerHTML = this.template()
    this.renderTrackOptions()
    this.renderVehicleOptions()
    this.root.addEventListener('click', e => this.onClick(e))
    this.root.addEventListener('input', e => this.onInput(e))
    this.root.addEventListener('focusin', e => {
      if ((e.target as HTMLElement).matches('.btn, .seg button, .toggle')) this.audio.play('ui')
    })
    window.addEventListener('keydown', e => this.onKey(e))
    i18n.onChange(() => this.translate())
    this.translate()
    this.refreshSettings()
  }

  // ─── screens ────────────────────────────────────────────────────────────

  show(screen: Screen): void {
    this.stack.length = 0
    this.setScreen(screen)
  }

  /** Open an overlay screen (settings) that returns to the current one on Back. */
  push(screen: Screen): void {
    this.stack.push(this.screen)
    this.setScreen(screen)
  }

  back(): void {
    const prev = this.stack.pop()
    if (prev) this.setScreen(prev)
    else if (this.screen === 'menu') this.actions.menu(false)
  }

  private setScreen(screen: Screen): void {
    this.screen = screen
    const overHud = screen === 'menu' || (screen === 'settings' && this.stack.includes('menu'))
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-screen]')) {
      const active = el.dataset.screen === screen || (el.dataset.screen === 'hud' && overHud)
      el.classList.toggle('is-active', active)
      el.setAttribute('aria-hidden', String(!active))
    }
    this.root.dataset.activeScreen = screen
    // Focus the first control so keyboard and gamepad players can act immediately.
    requestAnimationFrame(() => {
      const first = this.navItems()[0]
      if (first && this.input.method !== 'touch') first.focus({ preventScroll: true })
      else (document.activeElement as HTMLElement | null)?.blur?.()
    })
  }

  setBootProgress(progress: number): void {
    const bar = this.q<HTMLElement>('.boot-bar i')
    bar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, progress))})`
  }

  setRoom(room: string): void {
    this.q<HTMLInputElement>('.room-input').value = room
  }

  /** A short "GO!" after the race starts. */
  go(): void {
    this.goUntil = performance.now() + 800
  }

  launchBoost(): void {
    this.launchBoostUntil = performance.now() + 1000
    this.audio.play('go')
  }

  copied(): void {
    this.copiedUntil = performance.now() + 1500
  }

  showTimeAttackResults(trackId: string, totalMs: number, bestLapMs: number): void {
    const track = this.tracks.find(item => item.id === trackId) ?? this.tracks[0]
    this.selectedTrackId = track.id
    this.q('.result-track').textContent = track.name
    this.q('.result-stars').textContent = `${'★'.repeat(track.difficulty)}${'☆'.repeat(5 - track.difficulty)}`
    this.set('result-total', formatTime(totalMs))
    this.set('result-best', bestLapMs > 0 ? formatTime(bestLapMs) : this.i18n.t('hud.noBest'))
    this.show('results')
  }

  // ─── HUD ────────────────────────────────────────────────────────────────

  updateHud(view: HudView): void {
    const { role, state } = view
    const t = (key: string, vars?: Record<string, string | number>) => this.i18n.t(key, vars)
    const name = (seat: Seat) => t(seat === role ? 'hud.you' : `hud.${seat}`)
    const timeAttack = view.mode === 'time-attack'
    this.q<HTMLElement>('.screen-hud').dataset.mode = view.mode
    this.set('room', timeAttack ? t('hud.timeAttack') : t('hud.room', { room: view.room }))
    this.set('invite', t(performance.now() < this.copiedUntil ? 'hud.copied' : 'hud.invite'))
    this.set('lap', t(timeAttack ? 'hud.lap.solo' : 'hud.lap', { lap: view.lap, laps: view.laps }))
    this.set('time', formatTime(view.timeMs))
    this.set('best', timeAttack ? t('hud.best', { time: view.bestLapMs > 0 ? formatTime(view.bestLapMs) : t('hud.noBest') }) : '')
    const driftState = view.boosting ? 'boosting' : view.drifting || view.boostCharge > 0 ? 'charging' : view.boostSlots > 0 ? 'ready' : 'idle'
    this.q<HTMLElement>('.hud-drift').dataset.state = driftState
    this.set('drift-label', t(view.boosting ? 'hud.boost' : view.drifting ? 'hud.drifting' : view.boostCharge > 0 ? 'hud.boost.charging' : view.boostSlots > 0 ? 'hud.boost.ready' : 'hud.drift'))
    this.q<HTMLElement>('.drift-fill').style.transform = `scaleX(${view.drifting ? view.driftCharge : view.boostCharge})`
    this.set('boost-count', `${view.boostSlots}/${MAX_BOOST_SLOTS}`)
    this.q<HTMLElement>('.boost-slots').setAttribute('aria-label', t('hud.boost.slots', { count: view.boostSlots, max: MAX_BOOST_SLOTS }))
    this.qa<HTMLElement>('.boost-slot').forEach((slot, index) => {
      const fill = index < view.boostSlots ? 1 : index === view.boostSlots ? view.boostCharge : 0
      slot.querySelector<HTMLElement>('i')!.style.transform = `scaleX(${fill})`
    })
    this.set('place', view.place > 0 ? t('hud.place', { place: view.place }) : '')
    this.set('speed', String(Math.round(view.speed)))
    this.q<HTMLElement>('.speed-fill').style.transform = `scaleX(${Math.min(1, view.speed / 180)})`

    for (const seat of SEATS) {
      this.set(`name-${seat}`, name(seat))
      const value = state?.seats[seat]
      this.set(`lap-${seat}`, value && value.playing ? `${Math.min(view.laps, Math.max(1, value.lap))}/${view.laps}` : '—')
      const row = this.q(`.hud-driver-${seat}`)
      row.classList.toggle('is-away', !!value && !value.connected)
      row.classList.toggle('is-finished', !!value && value.finished)
    }
    this.q('.hud-status').dataset.status = timeAttack ? 'live' : view.status === 'online' ? (state?.phase ?? 'waiting') : 'offline'

    let banner = ''
    let sub = ''
    if (performance.now() < this.launchBoostUntil) banner = t('status.launchBoost')
    else if (timeAttack && view.phaseSeconds > 0) banner = String(Math.max(1, Math.ceil(view.phaseSeconds)))
    else if (timeAttack && performance.now() < this.goUntil) banner = t('status.go')
    else if (timeAttack) banner = ''
    else if (view.status !== 'online') banner = t(`status.${view.status}`)
    else if (!state) banner = t('status.connecting')
    else if (state.phase === 'waiting') {
      banner = t(role === 'spectator' ? 'status.watching' : 'status.waiting')
      if (role !== 'spectator') sub = t('status.waiting.sub')
    } else if (state.phase === 'countdown') banner = String(Math.max(1, Math.ceil(view.phaseSeconds)))
    else if (state.phase === 'live' && performance.now() < this.goUntil) banner = t('status.go')
    else if (state.phase === 'live' && role !== 'spectator' && state.seats[role].finished) banner = t('status.finish')
    else if (state.phase === 'finished') {
      banner = role === 'spectator' ? t('status.raceover') : state.winner === role ? t('status.won') : t('status.lost')
      sub = t('status.next', { s: Math.ceil(view.phaseSeconds) })
    }
    this.set('banner', banner)
    this.set('banner-sub', sub)
    this.q('.hud-banner').classList.toggle('is-active', banner !== '')
    const showHint = timeAttack || (role !== 'spectator' && view.status === 'online' && (!state || state.phase === 'waiting' || state.phase === 'countdown'))
    this.q('.hint').classList.toggle('is-active', showHint)
  }

  private renderHint(): void {
    const method = this.input.method
    const glyph = method === 'gamepad' ? GLYPH.gamepad : GLYPH.keyboard
    this.q('.hint span').innerHTML = this.i18n.t('hint.move', { keys: glyph.keys })
  }

  // ─── settings ───────────────────────────────────────────────────────────

  /** Re-read the save into the Settings controls (call after changing settings outside the UI). */
  refreshSettings(): void {
    const d = this.save.data
    this.q<HTMLInputElement>('[name="musicVolume"]').value = String(d.musicVolume)
    this.q<HTMLInputElement>('[name="sfxVolume"]').value = String(d.sfxVolume)
    for (const t of this.qa<HTMLButtonElement>('.toggle')) {
      const on = d[t.dataset.setting as 'muted' | 'reducedMotion'] === true
      t.setAttribute('aria-pressed', String(on))
      t.querySelector('span')!.setAttribute('data-i18n', on ? 'settings.on' : 'settings.off')
    }
    for (const b of this.qa<HTMLButtonElement>('.seg button')) {
      const key = b.parentElement!.dataset.setting as 'quality'
      const current = key === 'quality' ? d.quality : ''
      b.setAttribute('aria-pressed', String(b.dataset.value === current))
    }
    for (const r of this.qa<HTMLInputElement>('input[type="range"]')) r.style.setProperty('--fill', `${((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100}%`)
    this.translate()
  }

  // ─── events ─────────────────────────────────────────────────────────────

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], .toggle, .seg button')
    if (!target) return
    this.audio.unlock()
    if (target.matches('.toggle')) {
      const key = target.dataset.setting as 'muted' | 'reducedMotion'
      this.actions.settings({ [key]: !this.save.data[key] })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    if (target.matches('.seg button')) {
      const key = target.parentElement!.dataset.setting
      if (key === 'quality') this.actions.settings({ quality: target.dataset.value as Quality })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    switch (target.dataset.action) {
      case 'play': this.play(); break
      case 'time-attack': this.actions.timeAttack(this.selectedTrackId); break
      case 'retry': this.actions.timeAttack(this.selectedTrackId); break
      case 'menu': this.actions.menu(true); break
      case 'close-menu': this.actions.menu(false); break
      case 'leave': this.actions.leave(); break
      case 'invite': this.actions.invite(); break
      case 'settings': this.push('settings'); break
      case 'back': this.back(); break
    }
  }

  private play(): void {
    const field = this.q<HTMLInputElement>('.room-input')
    const room = sanitizeRoom(field.value)
    field.value = room
    field.classList.toggle('is-invalid', room.length > 0 && room.length < 4)
    if (room.length > 0 && room.length < 4) return
    this.actions.play(room)
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement
    if (el.matches('.track-select')) {
      this.selectedTrackId = el.value
      try { localStorage.setItem('brakeline.timeAttackTrack', this.selectedTrackId) } catch {}
      this.renderTrackMeta()
      return
    }
    if (el.matches('.vehicle-select')) {
      const choice = VEHICLES.find(vehicle => vehicle.id === el.value)
      if (!choice) return
      this.selectedVehicleId = choice.id
      writeVehiclePreference(choice.id)
      this.actions.vehicle(choice.id)
      this.renderVehicleMeta()
      return
    }
    if (el.matches('.room-input')) {
      el.value = sanitizeRoom(el.value)
      el.classList.remove('is-invalid')
      return
    }
    if (el.type !== 'range') return
    el.style.setProperty('--fill', `${((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`)
    this.actions.settings({ [el.name]: Number(el.value) } as Partial<SaveData>)
  }

  private onKey(e: KeyboardEvent): void {
    if (this.screen === 'hud' || this.screen === 'boot') return
    if ((e.target as HTMLElement).matches('.track-select, .vehicle-select') && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) return
    const typing = (e.target as HTMLElement).matches?.('input[type="text"]')
    if (typing && e.code === 'Enter' && this.screen === 'title') {
      e.preventDefault()
      this.play()
      return
    }
    if ((e.code === 'Escape' || (e.code === 'Backspace' && !typing)) && this.screen !== 'title') {
      // The menu toggle in main.ts owns Escape on the menu screen itself.
      if (this.screen !== 'menu') {
        e.preventDefault()
        // Escape is also the menu toggle; consume it so leaving Settings doesn't close the menu.
        this.input.consume('pause')
        this.back()
      }
      return
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault()
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1)
    }
  }

  /** Per-frame gamepad menu navigation (keyboard uses native focus + onKey). */
  frame(frameSeconds: number): void {
    if (this.input.method !== this.lastMethod) {
      this.lastMethod = this.input.method
      this.renderPrompts()
      this.renderHint()
    }
    if (this.screen === 'hud' || this.screen === 'boot') return
    if (this.input.method !== 'gamepad') {
      this.input.consume('confirm')
      this.input.consume('back')
      return
    }
    const y = this.input.move.y
    const x = this.input.move.x
    this.navRepeat = Math.max(0, this.navRepeat - frameSeconds)
    const active = document.activeElement as HTMLElement | null
    if (Math.abs(y) > 0.6 && this.navRepeat <= 0) {
      this.moveFocus(y < 0 ? 1 : -1)
      this.navRepeat = 0.22
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.matches('.track-select, .vehicle-select')) {
      const select = active as HTMLSelectElement
      const count = select.options.length
      select.selectedIndex = (select.selectedIndex + Math.sign(x) + count) % count
      select.dispatchEvent(new Event('input', { bubbles: true }))
      this.navRepeat = 0.22
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.matches('input[type="range"]')) {
      const r = active as HTMLInputElement
      r.value = String(Number(r.value) + Math.sign(x) * Number(r.step || 0.1))
      r.dispatchEvent(new Event('input', { bubbles: true }))
      this.navRepeat = 0.12
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.parentElement?.matches('.seg')) {
      const sib = (Math.sign(x) > 0 ? active.nextElementSibling : active.previousElementSibling) as HTMLElement | null
      sib?.focus()
      this.navRepeat = 0.22
    } else if (Math.abs(y) < 0.3 && Math.abs(x) < 0.3) {
      this.navRepeat = 0
    }
    if (this.input.consume('confirm') && !active?.matches('.track-select, .vehicle-select')) active?.click()
    if (this.input.consume('back') && this.screen !== 'title') this.back()
  }

  private navItems(): HTMLElement[] {
    const screen = this.q(`[data-screen="${this.screen}"]`)
    return [...screen.querySelectorAll<HTMLElement>('[data-nav]')].filter(el => el.offsetParent !== null && !el.closest('.is-hidden'))
  }

  private moveFocus(dir: 1 | -1): void {
    const items = this.navItems()
    if (items.length === 0) return
    // Buttons inside one segmented control count as a single row.
    const rows: HTMLElement[][] = []
    for (const el of items) {
      const seg = el.parentElement?.matches('.seg') ? el.parentElement : null
      const last = rows[rows.length - 1]
      if (seg && last && last[0].parentElement === seg) last.push(el)
      else rows.push([el])
    }
    const current = rows.findIndex(r => r.includes(document.activeElement as HTMLElement))
    const next = rows[(current + dir + rows.length) % rows.length]
    ;(next.find(el => el.getAttribute('aria-pressed') === 'true') ?? next[0]).focus()
  }

  // ─── helpers ────────────────────────────────────────────────────────────

  private translate(): void {
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = this.i18n.t(el.dataset.i18n!)
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n-label]')) el.setAttribute('aria-label', this.i18n.t(el.dataset.i18nLabel!))
    for (const el of this.root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) el.placeholder = this.i18n.t(el.dataset.i18nPlaceholder!)
    this.renderPrompts()
    this.renderHint()
    this.renderTrackMeta()
    this.renderVehicleOptions()
    this.hudCache.clear()
    document.title = this.i18n.t('game.title')
  }

  /** Bottom-bar button prompts follow the active input method. */
  renderPrompts(): void {
    const g = this.input.method === 'gamepad' ? GLYPH.gamepad : GLYPH.keyboard
    const html = this.input.method === 'touch' ? '' : `<span>${g.select} ${this.i18n.t('prompt.select')}</span><span>${g.back} ${this.i18n.t('prompt.back')}</span>`
    for (const el of this.qa('.prompts')) el.innerHTML = html
  }

  private renderTrackOptions(): void {
    const select = this.q<HTMLSelectElement>('.track-select')
    select.replaceChildren(...this.tracks.map(track => {
      const option = document.createElement('option')
      option.value = track.id
      option.textContent = track.name
      return option
    }))
    select.value = this.selectedTrackId
    this.renderTrackMeta()
  }

  private renderVehicleOptions(): void {
    const select = this.q<HTMLSelectElement>('.vehicle-select')
    select.replaceChildren(...VEHICLES.map(vehicle => {
      const option = document.createElement('option')
      option.value = vehicle.id
      option.textContent = this.i18n.t(vehicle.label)
      return option
    }))
    select.value = this.selectedVehicleId
    this.renderVehicleMeta()
  }

  private renderVehicleMeta(): void {
    const vehicle = VEHICLES.find(item => item.id === this.selectedVehicleId) ?? VEHICLES[0]
    this.q('.vehicle-description').textContent = this.i18n.t(vehicle.description)
  }

  private renderTrackMeta(): void {
    const track = this.tracks.find(item => item.id === this.selectedTrackId) ?? this.tracks[0]
    if (!track || !this.root.querySelector('.track-stars')) return
    const stars = `${'★'.repeat(track.difficulty)}${'☆'.repeat(5 - track.difficulty)}`
    this.q('.track-stars').textContent = stars
    this.q('.track-stars').setAttribute('aria-label', this.i18n.t('menu.track.stars', { difficulty: track.difficulty }))
    this.q('.track-difficulty').textContent = `${track.difficulty}/5`
  }

  /** Update a HUD text slot only when it changed. Values are plain text, never HTML. */
  private set(slot: string, text: string): void {
    if (this.hudCache.get(slot) === text) return
    this.hudCache.set(slot, text)
    const el = this.q(`[data-slot="${slot}"]`)
    if (el) el.textContent = text
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.root.querySelector<T>(sel)!
  }

  private qa<T extends HTMLElement = HTMLElement>(sel: string): T[] {
    return [...this.root.querySelectorAll<T>(sel)]
  }

  private template(): string {
    const range = (name: string, label: string, min: number, max: number, step: number) =>
      `<label class="row"><span data-i18n="${label}"></span><input data-nav type="range" name="${name}" min="${min}" max="${max}" step="${step}"></label>`
    const toggle = (setting: string, label: string) =>
      `<div class="row"><span data-i18n="${label}"></span><button data-nav class="toggle" data-setting="${setting}" aria-pressed="false"><i></i><span></span></button></div>`
    const driver = (seat: Seat) =>
      `<div class="hud-driver hud-driver-${seat}" style="--seat:${SEAT_COLORS[seat]}"><i></i><span data-slot="name-${seat}"></span><b data-slot="lap-${seat}"></b></div>`
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot">
  <div class="boot-logo" data-i18n="game.title"></div>
  <div class="boot-bar"><i></i></div>
  <div class="boot-label" data-i18n="boot.loading"></div>
</section>

<section class="screen screen-title" data-screen="title">
  <div class="title-vignette"></div>
  <div class="title-block">
    <div class="logo">
      <span class="logo-gem">${ICON.flag}</span>
      <h1 class="logo-text" data-i18n="game.title"></h1>
    </div>
    <p class="tagline" data-i18n="game.tagline"></p>
    <label class="room-row"><span data-i18n="menu.room"></span>
      <input data-nav class="room-input" type="text" maxlength="8" autocomplete="off" spellcheck="false" autocapitalize="characters" data-i18n-placeholder="menu.room.placeholder">
    </label>
    <div class="vehicle-picker">
      <label id="vehicle-select-label" for="vehicle-select" data-i18n="menu.vehicle"></label>
      <select data-nav class="vehicle-select" id="vehicle-select" aria-labelledby="vehicle-select-label"></select>
      <p class="vehicle-description"></p>
    </div>
    <div class="track-picker">
      <label for="track-select" data-i18n="menu.track"></label>
      <select data-nav class="track-select" id="track-select" aria-label="타임어택 코스"></select>
      <div class="track-picker-meta"><b class="track-stars"></b><span class="track-difficulty"></span><span data-i18n="menu.lapGuide"></span></div>
    </div>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="play"><span data-i18n="menu.play"></span></button>
      <button data-nav class="btn" data-action="time-attack"><span data-i18n="menu.timeAttack"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
    </nav>
    <p class="title-note" data-i18n="menu.note"></p>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div><small data-i18n="credits.fonts"></small></footer>
</section>

<section class="screen screen-results screen-modal" data-screen="results">
  <div class="modal result-panel">
    <p class="result-eyebrow" data-i18n="result.complete"></p>
    <h2 class="modal-title" data-i18n="result.title"></h2>
    <p class="result-track"></p>
    <p class="result-stars"></p>
    <div class="result-times">
      <div><span data-i18n="result.total"></span><b data-slot="result-total"></b></div>
      <div><span data-i18n="result.bestLap"></span><b data-slot="result-best"></b></div>
    </div>
    <nav class="menu menu-row">
      <button data-nav class="btn btn-primary" data-action="retry"><span data-i18n="result.retry"></span></button>
      <button data-nav class="btn" data-action="leave"><span data-i18n="menu.back"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-hud" data-screen="hud">
  <div class="hud-top-left">
    <div class="hud-panel hud-room"><span class="hud-status" data-status="offline"></span><b data-slot="room"></b></div>
    <button class="btn btn-small hud-invite" data-action="invite"><span data-slot="invite"></span></button>
  </div>
  <div class="hud-top-center">
    <div class="hud-lap" data-slot="lap"></div>
    <div class="hud-time" data-slot="time"></div>
    <div class="hud-best" data-slot="best"></div>
  </div>
  <div class="hud-top-right">
    <div class="hud-place" data-slot="place"></div>
    <button class="hud-pause" data-action="menu" data-i18n-label="menu.title">${ICON.menu}</button>
  </div>
  <div class="hud-standings">${SEATS.map(driver).join('')}</div>
  <div class="hud-speed"><b data-slot="speed">0</b><span data-i18n="hud.speed"></span><div class="speed-bar"><i class="speed-fill"></i></div></div>
  <div class="hud-drift" data-state="idle"><b data-slot="drift-label"></b><div class="boost-slots" aria-label="">
    ${Array.from({ length: MAX_BOOST_SLOTS }, () => '<span class="boost-slot"><i></i></span>').join('')}<b data-slot="boost-count">0/3</b>
  </div><i><span class="drift-fill"></span></i></div>
  <div class="hud-banner"><b data-slot="banner"></b><span data-slot="banner-sub"></span></div>
  <div class="hint"><span></span></div>
</section>

<section class="screen screen-menu screen-modal" data-screen="menu">
  <div class="modal">
    <h2 class="modal-title" data-i18n="menu.title"></h2>
    <p class="modal-note" data-i18n="menu.live"></p>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="close-menu"><span data-i18n="menu.continue"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
      <button data-nav class="btn" data-action="leave"><span data-i18n="menu.leave"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-settings screen-modal" data-screen="settings">
  <div class="modal modal-wide">
    <h2 class="modal-title" data-i18n="settings.title"></h2>
    <div class="settings-grid">
      <fieldset><legend data-i18n="settings.audio"></legend>
        ${range('musicVolume', 'settings.music', 0, 1, 0.05)}
        ${range('sfxVolume', 'settings.sfx', 0, 1, 0.05)}
        ${toggle('muted', 'settings.mute')}
      </fieldset>
      <fieldset><legend data-i18n="settings.display"></legend>
        <div class="row"><span data-i18n="settings.quality"></span><div class="seg" data-setting="quality">
          <button data-nav data-value="low" data-i18n="settings.quality.low"></button><button data-nav data-value="medium" data-i18n="settings.quality.medium"></button><button data-nav data-value="high" data-i18n="settings.quality.high"></button>
        </div></div>
        ${toggle('reducedMotion', 'settings.reducedMotion')}
      </fieldset>
    </div>
    <nav class="menu menu-row"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`
  }
}
