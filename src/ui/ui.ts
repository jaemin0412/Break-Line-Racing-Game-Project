import LOGO from './logo.svg?raw'
import { canLockKeys, toggleFullscreen } from '../engine/fullscreen'
import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { Input } from '../engine/input'
import type { Quality, SaveData, SaveStore } from '../engine/save'
import { SEAT_COLORS } from '../game/carView'
import { MAX_BOOST_SLOTS } from '../game/localCar'
import type { CornerPreview } from '../game/cornerPreview'
import type { Track } from '../game/track'
import { readBestTotal } from '../game/timeAttackRecord'
import type { AiLevel } from '../game/aiLevels'
import type { TimeAttackTrack } from '../game/tracks'
import { VEHICLES, type VehicleId } from '../game/vehicles'
import type { DriverId } from '../game/drivers'
import type { Wallet } from '../game/shop'
import type { VehiclePaints } from '../game/paint'
import { NO_SERVICE, type AccountState, type Leaderboard, type ServiceInfo } from '../net/account'
import { sanitizeRoom, SEATS, type Role, type RoomState, type Seat } from '../net/protocol'
import { ACCOUNT_TEMPLATE, AccountPanel, type AccountActions } from './accountPanel'
import { MEMBER_TEMPLATE, MemberPanel, type MemberActions } from './memberPanel'
import { COURSE_TEMPLATE, CoursePanel, stars, type SoloMode } from './coursePanel'
import { ordinal } from '../game/standings'
import { CAMERA_VIEWS, type CameraViewId } from '../game/cameraViews'
import { RANKING_TEMPLATE, RankingPanel } from './rankingPanel'
import { REPLAY_TEMPLATE, ReplayPanel, type ReplayPatch, type ReplayView } from './replayPanel'
import { TOUCH_TEMPLATE, TouchControls } from './touchControls'
import { PRIVACY_TEMPLATE, renderPrivacy } from './privacyPanel'
import { GARAGE_TEMPLATE, GaragePanel } from './garagePanel'

export type Screen = 'boot' | 'title' | 'hud' | 'menu' | 'settings' | 'results' | 'garage' | 'account' | 'member' | 'privacy' | 'ranking' | 'course' | 'replay'
/** Connection status shown before the first snapshot or when the service is not usable. */
export type NetStatus = 'connecting' | 'reconnecting' | 'unavailable' | 'update' | 'error' | 'replaced' | 'full' | 'room-not-found' | 'room-exists' | 'online'

export type HudMapView = {
  track: Track
  localSeat: Seat | null
  players: Record<Seat, { x: number; z: number; yaw: number } | null>
}

export type UiActions = AccountActions & MemberActions & {
  play(room: string, action?: 'auto' | 'room:create' | 'room:join'): void
  ready(ready: boolean): void
  startRace(): void
  /** 대기실에서 방장이 코스를 바꾼다. */
  course(id: string): void
  /** `intro`가 참이면 출발 전에 코스를 훑어 보여 준다. */
  timeAttack(trackId: string, intro: boolean): void
  /** AI 세 대와 달린다. */
  aiRace(trackId: string, intro: boolean): void
  /** 방금 끝낸 경주의 리플레이를 열고 닫는다. */
  replay(open: boolean): void
  replayControl(patch: ReplayPatch): void
  leaderboard(trackId: string): Promise<Leaderboard | null>
  vehicle(id: VehicleId): void
  /** 코인으로 차를 산다. */
  buy(id: VehicleId): Promise<void>
  /** 차체 색 변경. null이면 기본색. */
  paint(id: VehicleId, color: string | null): void
  driver(id: DriverId): void
  /** Open or close the in-match menu. The race keeps running on the server either way. */
  menu(open: boolean): void
  leave(): void
  invite(): void
  settings(patch: Partial<SaveData>): void
}

export type HudView = {
  mode: 'online' | 'time-attack' | 'ai'
  room: string
  role: Role
  status: NetStatus
  state: RoomState | null
  phaseSeconds: number
  /** km/h. */
  speed: number
  /** 지금 차의 최고 속도(km/h). 속도계 눈금의 끝. */
  topSpeed: number
  gear: number
  /** 0~1. */
  rpm: number
  corner: CornerPreview | null
  lap: number
  laps: number
  place: number
  timeMs: number
  /** 끝낸 랩의 기록(ms). 알 수 없는 랩은 0. */
  lapTimes: number[]
  /** 지금 랩이 시작된 경주 시간(ms). 모르면 -1. */
  lapStartMs: number
  bestTotalMs: number
  driftCharge: number
  /** 드리프트가 꺾이는 세기(0~1). 키를 누르고 있을수록 커진다. */
  driftStrength: number
  boostCharge: number
  boostSlots: number
  drifting: boolean
  /** 드리프트가 풀리자마자 다시 건 직후. */
  redrift: boolean
  links: number
  boosting: boolean
  /** 드리프트가 풀린 직후 반대로 꺾어 빨리 빠져나왔다(커팅). */
  cut: boolean
  /** 방금 쓴 톡톡이나 숏드리프트. */
  technique: 'tap' | 'short' | 'double' | null
  /** 점프 지름길을 건너려면 부스터를 켜야 한다. 부스터가 없으면 `empty`. */
  jumpCall: 'boost' | 'empty' | null
  /** 지금 가속 키를 다시 누르면 순간 부스터가 나간다. */
  instantReady: boolean
  /** 순간 부스터로 밀리는 중. */
  turbo: boolean
  /** 앞차의 바람길을 타는 정도(0~1). */
  draft: number
  wrongWay: boolean
  /** 가속해도 나아가지 못하는 중. */
  stuck: boolean
  /** 멈췄다가 다시 달리기 전의 3, 2, 1. 세는 중이 아니면 0. */
  resumeCount: number
  /** 다른 차와의 시간 차(초). 앞이면 양수, 뒤면 음수, 모르면 null. */
  gapTo(seat: Seat): number | null
  /** 코스 소개나 결승 장면이 나오는 중이면 그 이름. 그동안 계기판을 숨긴다. */
  cinematic: 'intro' | 'finish' | null
  net: { rttMs: number; packetGapMs: number; packets: number }
  map: HudMapView
}

const ICON = {
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="3" rx="1.5" fill="currentColor"/><rect x="4" y="10.5" width="16" height="3" rx="1.5" fill="currentColor"/><rect x="4" y="16" width="16" height="3" rx="1.5" fill="currentColor"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  keys: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 10h1.5M10 10h1.5M14 10h1.5M17.5 10h.5M6 14h1M9.5 14h5M17 14h1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
}

/** 드리프트 세기를 세 단계로 나누는 경계. */
const DRIFT_STAGES = [0.5, 0.85]
const driftStage = (strength: number): 1 | 2 | 3 => strength < DRIFT_STAGES[0] ? 1 : strength < DRIFT_STAGES[1] ? 2 : 3
/** 추월하거나 추월당했을 때 새 순위를 크게 보여 주는 시간. */
const PLACE_POP_MS = 1400
/** 출발 직후 자리다툼은 크게 알리지 않는다. */
const PLACE_POP_AFTER_MS = 2500

/** 숫자가 깜빡이지 않도록 앞뒤 차와의 시간 차를 바꾸는 간격. */
const GAP_UPDATE_MS = 250
/** 이만큼 바람길에 들어와야 슬립스트림이라고 알려 준다. */
const DRAFT_SHOWN = 0.45

/** 안내 한 줄을 보여 주는 시간. */
const TOAST_MS = 3200
/** 구간 기록 차이를 보여 주는 시간. */
const SPLIT_VISIBLE_MS = 2600
/** 출발하고 이 시간이 지나면 조작 안내를 치워 화면을 비운다. */
const HINT_RACE_MS = 4000

/** Glyphs for control hints, per input method. */
const GLYPH = {
  keyboard: { keys: '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>', select: '<kbd>Enter</kbd>', back: '<kbd>Esc</kbd>' },
  gamepad: { keys: '<kbd class="round">L</kbd>', select: '<kbd class="round a">A</kbd>', back: '<kbd class="round b">B</kbd>' },
}

/** 키 가이드 창의 줄. [키보드, 게임패드, 설명]. 빈 칸이면 그 입력 방식에서는 보이지 않는다. */
const GUIDE_ROWS: [string[], string[], string][] = [
  [['W', '↑'], ['RT'], 'guide.accelerate'],
  [['S', '↓'], ['LT'], 'guide.brake'],
  [['A', 'D', '←', '→'], ['L←', 'L→'], 'guide.steer'],
  [['Shift'], ['A', 'LB'], 'guide.drift'],
  [['Ctrl'], ['RB'], 'guide.boost'],
  [['R'], ['Y'], 'guide.reset'],
  [['V'], ['↑'], 'guide.camera'],
  [['C'], ['R3'], 'guide.lookBack'],
  [['F'], [], 'guide.fullscreen'],
  [['Esc'], ['Start'], 'guide.menu'],
  [['H'], ['Back'], 'guide.toggle'],
]

/** 경주 결과표. 대기실로 돌아가면 서버가 기록을 지우므로 끝난 순간의 값을 복사해 둔다. */
type ResultRow = { seat: Seat; own: boolean; name: string; vehicle: string; timeMs: number; bestLapMs: number }
type RaceResult = { room: string; round: number; course: string; rows: ResultRow[] }

const formatTime = (ms: number): string => {
  const total = Math.max(0, ms)
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const hundredths = Math.floor((total % 1000) / 10)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`
}

/** 온라인 코스 선택 상자의 항목. 테마끼리 묶는다. */
function courseOptions(courses: readonly { id: string; name: string; theme: string }[], label: (theme: string) => string): HTMLElement[] {
  return [...new Set(courses.map(course => course.theme))].map(theme => {
    const group = document.createElement('optgroup')
    group.label = label(theme)
    group.append(...courses.filter(course => course.theme === theme).map(course => new Option(course.name, course.id)))
    return group
  })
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
  private splitUntil = 0
  private standingOrder = ''
  private gapShownAt = 0
  private shownPlace = 0
  private placePop = { text: '', until: 0 }
  private splitDelta = 0
  private copiedUntil = 0
  /** 키 가이드를 직접 열거나 닫았으면 그 상태를 따르고, 아니면 출발 전후에만 보여 준다. */
  private guideChoice: boolean | null = null
  private guideShown = false
  private noticeUntil = 0
  private noticeKey = ''
  private selectedTrackId = ''
  private selectedVehicleId: VehicleId
  private readonly garage: GaragePanel
  private readonly account: AccountPanel
  private readonly member: MemberPanel
  private nickname: string | null = null
  private service: ServiceInfo = NO_SERVICE
  /** 가입할 때 적은 주소가 인증을 기다리는지. */
  private emailPending = false
  private toastTimer = 0
  private miniMapTrack: Track | null = null
  private raceResult: RaceResult | null = null
  private resultClosed = false
  /** 마지막으로 끝낸 것이 AI 레이스인지. 다시 달리기가 같은 방식으로 시작한다. */
  private aiResult = false
  private aiResultKey = ''
  private readonly ranking: RankingPanel
  private readonly course: CoursePanel
  private readonly replay: ReplayPanel
  private readonly touch: TouchControls
  /** 계정에 저장된 코스별 최고 기록(ms). */
  private accountBest: ReadonlyMap<string, number> = new Map()
  private resultShown = false
  private miniMapBounds: { cx: number; cz: number; size: number } | null = null
  private miniMapLast = 0

  constructor(
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly audio: Audio,
    private readonly input: Input,
    private readonly actions: UiActions,
    private readonly tracks: readonly TimeAttackTrack[],
    private readonly courses: readonly { id: string; name: string; theme: string }[],
    initialVehicleId: VehicleId,
    initialPaints: VehiclePaints,
    initialDriver: DriverId,
    initialWallet: Wallet,
  ) {
    this.root = document.getElementById('ui')!
    this.selectedVehicleId = initialVehicleId
    let savedTrack: string | null = null
    try { savedTrack = localStorage.getItem('brakeline.timeAttackTrack') } catch {}
    this.selectedTrackId = tracks.some(track => track.id === savedTrack) ? savedTrack! : tracks[0].id
    this.root.innerHTML = this.template()
    this.garage = new GaragePanel(this.root, i18n, initialVehicleId, initialPaints, initialDriver, initialWallet)
    this.account = new AccountPanel(this.root, i18n, actions, () => {
      this.back()
      if (this.emailPending) this.openMember()
    })
    this.member = new MemberPanel(this.root, i18n, actions, key => this.toast(key), () => { if (this.screen === 'member') this.back() })
    this.ranking = new RankingPanel(this.root, i18n, tracks, id => actions.leaderboard(id), formatTime, () => this.nickname !== null)
    this.course = new CoursePanel(this.root, i18n, tracks, id => this.bestLabel(id))
    this.replay = new ReplayPanel(this.root, i18n, patch => actions.replayControl(patch), formatTime)
    this.touch = new TouchControls(this.root, input)
    this.renderTrackRecordBoard()
    this.renderVehicle()
    this.renderCoins(initialWallet)
    this.q<HTMLSelectElement>('.course-select').replaceChildren(...courseOptions(courses, theme => i18n.t(`theme.${theme}`)))
    this.root.addEventListener('click', e => this.onClick(e))
    this.root.addEventListener('input', e => this.onInput(e))
    this.root.addEventListener('focusin', e => {
      if ((e.target as HTMLElement).matches('.btn, .seg button, .toggle, .garage-card, .driver-card, .paint-swatch, .course-card')) this.audio.play('ui')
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
    else if (this.screen === 'replay') this.actions.replay(false)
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
    this.touch.release()
    if (screen === 'menu') {
      // 서버 없이 달리는 경주는 메뉴를 여는 동안 멈춘다.
      const note = this.q('.screen-menu .modal-note')
      const online = this.q('.screen-hud').dataset.mode === 'online'
      this.q('.menu-restart').classList.toggle('is-hidden', online)
      note.dataset.i18n = online ? 'menu.live' : 'menu.paused'
      note.textContent = this.i18n.t(note.dataset.i18n)
    }
    // Focus the first control so keyboard and gamepad players can act immediately.
    requestAnimationFrame(() => {
      const items = this.navItems()
      const first = items.find(item => item.dataset.action === 'course-start') ?? items[0]
      // 리플레이는 키보드 단축키로 다루므로 버튼에 포커스를 주지 않는다.
      const focusable = this.input.method === 'gamepad' || (this.input.method === 'keyboard' && screen !== 'replay')
      if (first && focusable) first.focus({ preventScroll: true })
      else (document.activeElement as HTMLElement | null)?.blur?.()
    })
  }

  /** 차고가 열려 있으면 지금 미리 보는 차. */
  get garageVehicle(): VehicleId | null {
    return this.screen === 'garage' ? this.garage.preview : null
  }

  setVehicle(id: VehicleId): void {
    this.selectedVehicleId = id
    this.garage.setSelected(id)
    this.renderVehicle()
  }

  setDriver(driver: DriverId): void {
    this.garage.setDriver(driver)
  }

  setPaints(paints: VehiclePaints): void {
    this.garage.setPaints(paints)
  }

  setAccount(state: AccountState): void {
    this.nickname = state.user?.nickname ?? null
    this.garage.setOwner(this.nickname)
    this.service = state.service
    this.emailPending = state.service.mail && Boolean(state.user?.pendingEmail)
    this.account.setState(state)
    this.member.setState(state)
    renderPrivacy(this.root, this.i18n, state.service)
    this.renderAccountBar()
  }

  setWallet(wallet: Wallet): void {
    this.garage.setWallet(wallet)
    this.renderCoins(wallet)
  }

  private renderCoins({ coins }: Wallet): void {
    this.q('.title-coins b').textContent = coins.toLocaleString('ko-KR')
  }

  /** 결과 화면에 이번 경주로 얻은 코인을 보여 준다. */
  setRunCoins(earned: number, balance: number): void {
    const text = this.i18n.t('result.coins', { earned: earned.toLocaleString('ko-KR'), balance: balance.toLocaleString('ko-KR') })
    for (const line of this.qa('.run-coins span')) line.textContent = text
  }

  /** 화면 위쪽에 잠깐 뜨는 안내. */
  toast(key: string, vars?: Record<string, string>): void {
    const element = this.q('.toast')
    element.textContent = this.i18n.t(key, vars)
    element.classList.add('is-active')
    window.clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => element.classList.remove('is-active'), TOAST_MS)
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

  toggleGuide(open = !this.guideShown): void {
    this.guideChoice = open
    this.audio.play('ui')
  }

  /** 최고 기록과의 구간 차이(ms). 음수면 앞서고 있다. */
  split(deltaMs: number): void {
    this.splitDelta = deltaMs
    this.splitUntil = performance.now() + SPLIT_VISIBLE_MS
  }

  /** 서버가 준비나 시작 요청을 거절한 이유를 잠깐 보여 준다. */
  notify(code: 'not_host' | 'not_ready' | 'room_locked'): void {
    this.noticeKey = `notice.${code}`
    this.noticeUntil = performance.now() + 2500
  }

  copied(): void {
    this.copiedUntil = performance.now() + 1500
  }

  /** 로그인한 회원의 기록. 로그아웃하면 빈 목록을 준다. */
  setAccountRecords(records: ReadonlyMap<string, number>): void {
    this.accountBest = records
    this.refreshTrackRecords()
  }

  /** 이 브라우저와 계정의 기록 중 빠른 쪽. 없으면 0. */
  bestTotal(trackId: string): number {
    const local = readBestTotal(trackId)
    const account = this.accountBest.get(trackId) ?? 0
    return local > 0 && account > 0 ? Math.min(local, account) : local || account
  }

  /** 완주 기록을 서버에 올린 결과 한 줄. */
  setRecordStatus(key: string, vars?: Record<string, string | number>): void {
    this.q('.result-server').textContent = this.i18n.t(key, vars)
  }

  private showResults(track: TimeAttackTrack, ai: boolean): void {
    this.aiResult = ai
    this.selectedTrackId = track.id
    this.q('.result-track').textContent = track.name
    this.q('.result-stars').textContent = stars(track.difficulty)
    this.q('.result-panel').dataset.kind = ai ? 'ai' : 'time-attack'
    this.q('.result-eyebrow').textContent = this.i18n.t(ai ? 'result.aiComplete' : 'result.complete')
    this.show('results')
  }

  showAiResults(trackId: string, state: RoomState): void {
    this.aiResultKey = ''
    this.showResults(this.tracks.find(item => item.id === trackId) ?? this.tracks[0], true)
    this.updateAiResults(state)
  }

  /** 남은 AI가 들어올 때마다 표를 고친다. */
  updateAiResults(state: RoomState): void {
    const order = [...SEATS].sort((a, b) => state.seats[a].place - state.seats[b].place)
    const key = order.map(seat => `${seat}:${state.seats[seat].time_ms}`).join()
    if (key === this.aiResultKey) return
    this.aiResultKey = key
    const place = state.seats.p1.place
    this.q('.result-title').textContent = place === 1 ? this.i18n.t('status.won') : this.i18n.t('status.place', { place })
    this.fillResult('.result-standings tbody', order.map(seat => {
      const { vehicle, time_ms: timeMs, best_lap_ms: bestLapMs = 0 } = state.seats[seat]
      return { seat, own: seat === 'p1', name: seat === 'p1' ? this.i18n.t('hud.you') : this.rivalName(seat), vehicle: vehicle ? this.i18n.t(`vehicle.${vehicle}`) : '', timeMs, bestLapMs }
    }), 'race.running')
  }

  private rivalName(seat: Seat): string {
    return this.i18n.t('ai.rival', { number: SEATS.indexOf(seat) })
  }

  showTimeAttackResults(trackId: string, totalMs: number, bestTotalMs: number, lapTimes: readonly number[]): void {
    const track = this.tracks.find(item => item.id === trackId) ?? this.tracks[0]
    this.q('.result-title').textContent = this.i18n.t('result.title')
    this.set('result-total', formatTime(Math.round(totalMs)))
    this.set('result-best', bestTotalMs > 0 ? formatTime(bestTotalMs) : this.i18n.t('hud.noBest'))
    const fastest = Math.min(...lapTimes)
    this.q('.result-laps').replaceChildren(...lapTimes.map((time, i) => {
      const row = document.createElement('li')
      row.classList.toggle('is-fastest', time === fastest)
      const label = document.createElement('span')
      label.textContent = this.i18n.t('hud.lap.row', { lap: i + 1 })
      const value = document.createElement('b')
      value.textContent = formatTime(time)
      row.append(label, value)
      return row
    }))
    this.showResults(track, false)
  }

  refreshTrackRecords(): void {
    this.renderTrackRecordBoard()
    if (this.screen === 'course') this.course.render(this.selectedTrackId)
  }

  openReplay(): void {
    this.replay.open(this.trackName(this.selectedTrackId))
    this.show('replay')
  }

  updateReplay(view: ReplayView): void {
    this.replay.update(view)
  }

  /** 휴대폰을 세로로 들고 달리려 하는지. 안내를 띄우고, 혼자 하는 경주는 멈춰 둔다. */
  get needsRotation(): boolean {
    return this.screen === 'hud' && this.input.method === 'touch' && matchMedia('(orientation: portrait)').matches
  }

  // ─── HUD ────────────────────────────────────────────────────────────────

  private mapCoordinate(x: number, z: number): [number, number] {
    const bounds = this.miniMapBounds!
    const scale = 82 / bounds.size
    // 추적 카메라에서 월드 +X는 화면 왼쪽이므로 X를 뒤집어야 지도와 조향 방향이 일치한다.
    return [50 - (x - bounds.cx) * scale, 50 - (z - bounds.cz) * scale]
  }

  private updateMiniMap(map: HudMapView): void {
    const screen = this.q<HTMLElement>('.screen-hud')
    screen.dataset.trackTheme = map.track.theme === 'neon-jetty' ? 'cyberpunk' : 'circuit'
    if (map.track !== this.miniMapTrack || !this.miniMapBounds) {
      const routes = [
        { id: map.track.id, samples: map.track.samples, closed: true, shortcut: false },
        ...map.track.shortcuts.map(shortcut => ({ id: shortcut.id, samples: shortcut.samples, closed: false, shortcut: true })),
      ].map(route => ({ ...route, averageY: route.samples.reduce((sum, point) => sum + point.y, 0) / route.samples.length }))
      let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity
      for (const route of routes) for (const point of route.samples) {
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x)
        minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z)
      }
      this.miniMapBounds = { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ, 1) }
      const minimumY = Math.min(...routes.map(route => route.averageY))
      const routeLayer = this.root.querySelector<SVGGElement>('.minimap-routes')!
      const routeElements: SVGElement[] = []
      for (const route of routes.sort((a, b) => a.averageY - b.averageY)) {
        const stride = Math.max(1, Math.ceil(route.samples.length / 220))
        let d = ''
        for (let i = 0; i < route.samples.length; i += stride) {
          const [x, y] = this.mapCoordinate(route.samples[i].x, route.samples[i].z)
          d += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)} `
        }
        if (route.closed) d += 'Z'
        const elevated = route.averageY > minimumY + 1.1
        if (elevated) {
          const casing = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          casing.setAttribute('d', d)
          casing.setAttribute('class', 'minimap-casing')
          routeElements.push(casing)
        }
        const element = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        element.setAttribute('d', d)
        element.setAttribute('class', route.shortcut ? 'minimap-shortcut' : 'minimap-track')
        routeElements.push(element)

        const arrowSamples = route.samples
        const directionD: string[] = []
        const arrowCount = Math.min(5, Math.max(2, Math.floor(arrowSamples.length / 22)))
        for (let arrow = 1; arrow <= arrowCount; arrow += 1) {
          const point = arrowSamples[Math.floor((arrow / (arrowCount + 1)) * (arrowSamples.length - 1))]
          const [cx, cy] = this.mapCoordinate(point.x, point.z)
          const scale = 1.15
          const fx = -point.tx * scale
          const fy = -point.tz * scale
          const px = -fy * 0.58
          const py = fx * 0.58
          directionD.push(`M${(cx + fx).toFixed(2)} ${(cy + fy).toFixed(2)}L${(cx - fx + px).toFixed(2)} ${(cy - fy + py).toFixed(2)}L${(cx - fx - px).toFixed(2)} ${(cy - fy - py).toFixed(2)}Z`)
        }
        if (directionD.length) {
          const arrows = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          arrows.setAttribute('d', directionD.join(''))
          arrows.setAttribute('class', route.shortcut ? 'minimap-arrow minimap-arrow-shortcut' : 'minimap-arrow')
          routeElements.push(arrows)
        }
      }
      routeLayer.replaceChildren(...routeElements)

      const start = map.track.samples[0]
      const left = this.mapCoordinate(start.x - start.rx * map.track.halfWidth, start.z - start.rz * map.track.halfWidth)
      const right = this.mapCoordinate(start.x + start.rx * map.track.halfWidth, start.z + start.rz * map.track.halfWidth)
      const finishD = `M${left[0].toFixed(2)} ${left[1].toFixed(2)}L${right[0].toFixed(2)} ${right[1].toFixed(2)}`
      this.root.querySelector<SVGPathElement>('.minimap-finish-casing')!.setAttribute('d', finishD)
      this.root.querySelector<SVGPathElement>('.minimap-finish')!.setAttribute('d', finishD)
      this.miniMapTrack = map.track
    }

    const placeMarker = (selector: string, pose: { x: number; z: number; yaw: number } | null) => {
      const marker = this.root.querySelector<SVGGElement>(selector)!
      marker.style.display = pose ? '' : 'none'
      if (!pose) return
      const [x, y] = this.mapCoordinate(pose.x, pose.z)
    marker.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(-pose.yaw * 180 / Math.PI).toFixed(1)})`)
    }
    for (const seat of SEATS) placeMarker(`.map-seat-${seat}`, map.players[seat])
    this.q<HTMLElement>('.hud-minimap').dataset.localSeat = map.localSeat ?? ''
  }

  updateHud(view: HudView): void {
    const { role, state } = view
    const t = (key: string, vars?: Record<string, string | number>) => this.i18n.t(key, vars)
      const name = (seat: Seat) => {
        if (view.mode === 'ai') return seat === role ? t('hud.you') : this.rivalName(seat)
        const nickname = state?.seats[seat].name
        if (seat !== role) return nickname ?? t(`hud.${seat}`)
        return nickname ? t('hud.youNamed', { name: nickname }) : t('hud.you')
      }
    // 혼자 하는 두 모드는 서버 없이 달린다.
    const timeAttack = view.mode !== 'online'
    const hud = this.q<HTMLElement>('.screen-hud')
    hud.dataset.mode = view.mode
    hud.dataset.phase = timeAttack ? 'live' : state?.phase ?? 'waiting'
    hud.dataset.drifting = String(view.drifting)
    hud.dataset.boosting = String(view.boosting)
    hud.dataset.turbo = String(view.turbo)
    hud.dataset.draft = String(view.draft > DRAFT_SHOWN)
    hud.dataset.cinematic = view.cinematic ?? ''
    if (view.cinematic === 'intro') {
      const track = this.tracks.find(item => item.id === view.map.track.id)
      this.set('intro-name', view.map.track.name)
      this.set('intro-stars', track ? stars(track.difficulty) : '')
      this.set('intro-facts', t('course.length.value', { km: (view.map.track.length / 1000).toFixed(2), laps: view.laps }))
      this.set('intro-skip', t(this.input.method === 'touch' ? 'course.skip.touch' : 'course.skip'))
    }
    const wrongWayAlert = this.q<HTMLElement>('.hud-wrong-way')
    const alert = view.wrongWay || view.stuck
    wrongWayAlert.classList.toggle('is-active', alert)
    wrongWayAlert.setAttribute('aria-hidden', String(!alert))
    if (alert) {
      this.set('alert', t(view.wrongWay ? 'status.wrongWay' : 'status.stuck'))
      this.set('alert-sub', this.input.method === 'touch' ? t('status.reset.touch') : t('status.reset', { key: this.input.method === 'gamepad' ? 'Y' : 'R' }))
    }
    this.set('room', timeAttack ? t(view.mode === 'ai' ? 'hud.aiRace' : 'hud.timeAttack') : t('hud.room', { room: view.room }))
    this.set('invite', t(performance.now() < this.copiedUntil ? 'hud.copied' : 'hud.invite'))
    this.set('lap', t('hud.lap', { lap: view.lap, laps: view.laps }))
    this.set('time', formatTime(view.timeMs))
    this.updateLaps(view)
    const splitVisible = timeAttack && performance.now() < this.splitUntil
    this.set('best', splitVisible ? `${this.splitDelta < 0 ? '−' : '+'}${(Math.abs(this.splitDelta) / 1000).toFixed(2)}`
      : view.mode === 'time-attack' ? t('hud.best', { time: view.bestTotalMs > 0 ? formatTime(view.bestTotalMs) : t('hud.noBest') }) : '')
    this.q<HTMLElement>('.hud-best').dataset.split = splitVisible ? (this.splitDelta < 0 ? 'ahead' : 'behind') : ''
    this.updateCorner(view.corner)
    const instantText = view.instantReady ? this.input.method === 'touch' ? t('hud.instant.ready.touch') : t('hud.instant.ready', { key: this.input.method === 'gamepad' ? 'RT' : 'W' }) : ''
    const driftState = view.boosting ? 'boosting' : view.drifting || view.boostCharge > 0 ? 'charging' : view.boostSlots > 0 ? 'ready' : 'idle'
    const stage = driftStage(view.driftStrength)
    // 지금 드리프트로 모으는 양까지 더해, 놓으면 얼마나 차는지 미리 보여 준다.
    const packsFull = view.boostSlots >= MAX_BOOST_SLOTS
    const pending = packsFull ? 1 : Math.min(1, view.boostCharge + view.driftCharge)
    const packReady = view.drifting && !packsFull && pending >= 1
    const boostPanel = this.q<HTMLElement>('.hud-boost')
    boostPanel.dataset.state = packReady ? 'full' : driftState
    boostPanel.dataset.depth = view.drifting ? String(stage) : ''
    const boostKey = this.input.method === 'gamepad' ? 'RB' : 'Ctrl'
    this.set('drift-label', view.boosting ? t('hud.boost') : view.turbo ? t('hud.turbo') : packReady ? t('hud.boost.release') : view.drifting ? t(`hud.drifting.${stage}`)
      : view.boostSlots > 0 ? this.input.method === 'touch' ? t('hud.boost.ready.touch') : t('hud.boost.ready', { key: boostKey }) : t(view.boostCharge > 0 ? 'hud.boost.charging' : 'hud.drift'))
    this.q<HTMLElement>('.boost-pending').style.transform = `scaleX(${pending})`
    this.q<HTMLElement>('.boost-stored').style.transform = `scaleX(${packsFull ? 1 : view.boostCharge})`
    const touchBoost = this.q<HTMLElement>('.touch-boost')
    touchBoost.dataset.state = driftState
    touchBoost.style.setProperty('--charge', String(view.boostSlots >= MAX_BOOST_SLOTS ? 1 : view.boostCharge))
    this.set('touch-slots', String(view.boostSlots))
    this.q<HTMLElement>('.boost-packs').setAttribute('aria-label', t('hud.boost.slots', { count: view.boostSlots, max: MAX_BOOST_SLOTS }))
    this.qa<HTMLElement>('.boost-pack').forEach((pack, index) => {
      const filled = String(index < view.boostSlots)
      if (pack.dataset.filled !== filled) pack.dataset.filled = filled
    })
    this.updateStandings(view, name)
    this.set('speed', String(Math.round(view.speed)))
    const speedRatio = Math.min(1, view.speed / Math.max(1, view.topSpeed))
    // 막대는 회전수다. 끝까지 차면 다음 단으로 넘어간다.
    this.q<HTMLElement>('.speed-fill').style.transform = `scaleX(${view.rpm.toFixed(3)})`
    this.root.querySelector<SVGPathElement>('.speed-arc-fill')!.style.strokeDashoffset = String(107 * (1 - speedRatio))
    this.q<HTMLElement>('.hud-speed').dataset.speedZone = speedRatio > 0.82 ? 'red' : speedRatio > 0.52 ? 'yellow' : 'cyan'
    this.set('gear', String(view.gear))
    if (performance.now() - this.miniMapLast >= 80) {
      this.updateMiniMap(view.map)
      // 타임어택에서 p2 표시는 고스트다.
      this.q<HTMLElement>('.hud-minimap').dataset.ghost = String(view.mode === 'time-attack')
      this.miniMapLast = performance.now()
    }

    const controls = this.q<HTMLElement>('.hud-room-controls')
    const lobby = !timeAttack && view.status === 'online' && state?.phase === 'waiting' && role !== 'spectator'
    controls.classList.toggle('is-hidden', !lobby)
    this.updateCourse(view, lobby)
    this.updateRaceResult(view, name)
    const ready = state?.seats[role as Seat]?.ready ?? false
    const readyButton = this.q<HTMLButtonElement>('[data-action="ready"]')
    readyButton.dataset.ready = String(ready)
    readyButton.textContent = t(ready ? 'room.unready' : 'room.ready')
    const connected = state ? SEATS.filter(seat => state.seats[seat].connected) : []
    const allReady = connected.length >= 2 && connected.every(seat => state!.seats[seat].ready)
    const startButton = this.q<HTMLButtonElement>('[data-action="start-race"]')
    startButton.classList.toggle('is-hidden', !lobby || state?.host !== role)
    startButton.disabled = !allReady
    this.q<HTMLElement>('.hud-debug').textContent = `RTT ${view.net.rttMs < 0 ? '—' : Math.round(view.net.rttMs)} ms · Δ ${view.net.packetGapMs < 0 ? '—' : Math.round(view.net.packetGapMs)} ms · RX ${view.net.packets}`
    this.q('.hud-status').dataset.status = timeAttack ? 'live' : view.status === 'online' ? (state?.phase ?? 'waiting') : 'offline'

    let banner = ''
    let sub = ''
    if (view.cinematic === 'finish') {
      banner = view.mode === 'ai' ? view.place === 1 ? t('status.won') : t('status.place', { place: view.place }) : t('status.finish')
      const record = view.mode === 'time-attack' && view.bestTotalMs > 0 && Math.round(view.timeMs) <= view.bestTotalMs
      sub = `${formatTime(Math.round(view.timeMs))}${record ? ` · ${t('status.newRecord')}` : ''}`
    } else if (view.cinematic === 'intro') banner = ''
    else if (performance.now() < this.launchBoostUntil) banner = t('status.launchBoost')
    else if (timeAttack && view.phaseSeconds > 0) banner = String(Math.max(1, Math.ceil(view.phaseSeconds)))
    else if (view.resumeCount > 0) banner = String(view.resumeCount)
    else if (timeAttack && performance.now() < this.goUntil) banner = t('status.go')
    else if (timeAttack) banner = ''
    else if (view.status !== 'online') banner = t(`status.${view.status}`)
    else if (!state) banner = t('status.connecting')
    else if (state.phase === 'waiting') {
      const alone = connected.length < 2
      banner = t(role === 'spectator' ? 'status.watching' : alone ? 'status.waiting' : allReady ? 'status.allReady' : 'status.getReady')
      if (role !== 'spectator') sub = t(alone ? 'status.waiting.sub' : allReady ? 'status.allReady.sub' : 'status.getReady.sub')
    } else if (state.phase === 'countdown') banner = String(Math.max(1, Math.ceil(view.phaseSeconds)))
    else if (state.phase === 'live' && performance.now() < this.goUntil) banner = t('status.go')
    else if (state.phase === 'live' && role !== 'spectator' && state.seats[role].finished) banner = t('status.finish')
    else if (state.phase === 'finished') {
      banner = role === 'spectator' ? t('status.raceover') : state.winner === role ? t('status.won') : t('status.place', { place: state.seats[role].place })
      sub = t('status.next', { s: Math.ceil(view.phaseSeconds) })
    }
    if (view.status === 'online' && !timeAttack && performance.now() < this.noticeUntil) sub = t(this.noticeKey)
    this.set('banner', banner)
    this.set('banner-sub', sub)
    this.q('.hud-banner').classList.toggle('is-active', banner !== '' || sub !== '')
    // 가운데 배너가 떠 있을 때는 같은 내용을 두 번 띄우지 않는다.
    const jumpText = view.jumpCall === 'empty' ? t('hud.jump.empty') : view.jumpCall ? this.input.method === 'touch' ? t('hud.jump.boost.touch') : t('hud.jump.boost', { key: boostKey }) : ''
    const arcadeText = banner !== '' ? '' : jumpText !== '' ? jumpText : this.placePop.until > 0 ? this.placePop.text : view.technique === 'double' ? t('hud.double') : view.redrift ? (view.links > 1 ? t('hud.link', { count: view.links }) : t('hud.redrift')) : view.technique === 'tap' ? t('hud.tap') : view.instantReady ? instantText : view.cut ? t('hud.cut') : view.technique === 'short' ? t('hud.shortDrift') : view.turbo ? t('hud.turbo') : view.boosting ? t('hud.boost') : view.drifting ? t(`hud.drifting.${stage}`) : view.draft > DRAFT_SHOWN ? t('hud.draft') : ''
    this.set('arcade-pop', arcadeText)
    this.q('.hud-arcade-pop').classList.toggle('is-active', arcadeText !== '')
    this.q<HTMLElement>('.hud-arcade-pop').dataset.tone = jumpText !== '' ? 'jump' : this.placePop.until > 0 ? this.q<HTMLElement>('.hud-place').dataset.change ?? '' : view.redrift ? 'redrift' : view.technique === 'tap' || view.technique === 'double' ? 'redrift' : view.instantReady ? 'instant' : view.cut || view.technique === 'short' ? 'cut' : view.boosting || view.turbo ? '' : view.drifting ? `drift-${stage}` : view.draft > DRAFT_SHOWN ? 'draft' : ''
    const autoGuide = (timeAttack && view.timeMs < HINT_RACE_MS) || (role !== 'spectator' && view.status === 'online' && !this.resultShown && (!state || state.phase === 'waiting' || state.phase === 'countdown'))
    this.guideShown = this.guideChoice ?? autoGuide
    this.q('.key-guide').classList.toggle('is-active', this.guideShown)
    this.q('[data-action="guide"]').setAttribute('aria-pressed', String(this.guideShown))
  }

  /** 왼쪽 순위표와 오른쪽 위의 내 순위. 추월하면 줄이 자리를 바꾸고 새 순위를 잠깐 크게 띄운다. */
  private updateStandings(view: HudView, name: (seat: Seat) => string): void {
    const { state, role } = view
    const ranked = state !== null && state.phase !== 'waiting' && SEATS.some(seat => state.seats[seat].playing && state.seats[seat].place > 0)
    const board = this.q<HTMLElement>('.hud-standings')
    board.dataset.ranked = String(ranked)
    const order = ranked ? SEATS.filter(seat => state.seats[seat].playing).sort((a, b) => state.seats[a].place - state.seats[b].place) : [...SEATS]
    const showGaps = performance.now() - this.gapShownAt >= GAP_UPDATE_MS
    if (showGaps) this.gapShownAt = performance.now()
    for (const seat of SEATS) {
      const value = state?.seats[seat]
      if (showGaps) {
        const gap = ranked ? view.gapTo(seat) : null
        this.set(`gap-${seat}`, gap === null ? '' : `${gap > 0 ? '−' : '+'}${Math.min(99.9, Math.abs(gap)).toFixed(1)}`)
      }
      const row = this.q<HTMLElement>(`.hud-driver-${seat}`)
      this.set(`name-${seat}`, name(seat))
      this.set(`lap-${seat}`, value?.finished ? (value.time_ms > 0 ? formatTime(value.time_ms) : this.i18n.t('race.dnf')) : value && value.playing ? `${Math.min(view.laps, Math.max(1, value.lap))}/${view.laps}` : '—')
      this.set(`rank-${seat}`, ranked && value && value.place > 0 ? ordinal(value.place) : '')
      row.classList.toggle('is-away', !!value && !value.connected)
      row.classList.toggle('is-finished', !!value && value.finished)
      row.classList.toggle('is-own', seat === role)
      row.classList.toggle('is-hidden', !order.includes(seat))
    }
    const key = order.join()
    if (key !== this.standingOrder) {
      const before = new Map(order.map(seat => [seat, this.q<HTMLElement>(`.hud-driver-${seat}`).offsetTop]))
      order.forEach((seat, i) => { this.q<HTMLElement>(`.hud-driver-${seat}`).style.order = String(i) })
      // 경주 중에 순서가 바뀔 때만 줄이 미끄러지며 자리를 바꾼다.
      if (ranked && this.standingOrder !== '' && !this.save.data.reducedMotion) for (const seat of order) {
        const row = this.q<HTMLElement>(`.hud-driver-${seat}`)
        const moved = before.get(seat)! - row.offsetTop
        if (moved !== 0) row.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' })
      }
      this.standingOrder = key
    }

    const place = this.q<HTMLElement>('.hud-place')
    this.set('place', view.place > 0 ? ordinal(view.place) : '')
    const racing = ranked && state.phase === 'live' && role !== 'spectator' && !state.seats[role].finished && view.timeMs > PLACE_POP_AFTER_MS
    if (view.place !== this.shownPlace) {
      if (racing && this.shownPlace > 0 && view.place > 0) {
        this.placePop = { text: `${view.place < this.shownPlace ? '▲' : '▼'} ${ordinal(view.place)}`, until: performance.now() + PLACE_POP_MS }
        place.dataset.change = view.place < this.shownPlace ? 'up' : 'down'
      }
      this.shownPlace = view.place
    }
    if (!racing || performance.now() >= this.placePop.until) {
      this.placePop.until = 0
      place.dataset.change = ''
    }
  }

  private courseName(id: string | undefined): string {
    return this.courses.find(course => course.id === id)?.name ?? ''
  }

  /** 대기실의 코스 줄. 방장은 고르고, 나머지는 이름만 본다. */
  private updateCourse({ mode, status, state, role }: HudView, lobby: boolean): void {
    const host = lobby && state?.host === role
    const select = this.q<HTMLSelectElement>('.course-select')
    select.classList.toggle('is-hidden', !host)
    // 목록을 펼친 동안 값을 되돌리면 고르던 항목이 바뀐다.
    if (state && document.activeElement !== select && select.value !== state.course) select.value = state.course
    this.q('.course-name').classList.toggle('is-hidden', host)
    this.set('course', this.courseName(state?.course))
    this.q('.hud-course').classList.toggle('is-hidden', mode !== 'online' || status !== 'online' || state?.phase !== 'waiting')
  }

  /** 경주가 끝나면 모두의 순위와 기록을 보여 주고, 대기실에서도 준비하거나 닫을 때까지 남겨 둔다. */
  private updateRaceResult(view: HudView, name: (seat: Seat) => string): void {
    const { state, role } = view
    const online = view.mode === 'online' && state !== null
    if (!online || state.phase === 'countdown' || state.phase === 'live' || this.raceResult?.room !== view.room) this.raceResult = null
    if (online && state.phase === 'finished' && this.raceResult?.round !== state.round) {
      const rows = SEATS.filter(seat => state.seats[seat].playing && state.seats[seat].place > 0)
        .sort((a, b) => state.seats[a].place - state.seats[b].place)
        .map(seat => {
          const { vehicle, time_ms: timeMs, best_lap_ms: bestLapMs = 0 } = state.seats[seat]
          return { seat, own: seat === role, name: name(seat), vehicle: vehicle ? this.i18n.t(`vehicle.${vehicle}`) : '', timeMs, bestLapMs }
        })
      this.raceResult = { room: view.room, round: state.round, course: this.courseName(state.course), rows }
      this.resultClosed = false
      this.renderRaceResult(this.raceResult)
    }
    const ownReady = online && role !== 'spectator' && state.seats[role].ready && state.phase === 'waiting'
    this.resultShown = this.raceResult !== null && !this.resultClosed && !ownReady && view.status === 'online'
    this.q('.race-result').classList.toggle('is-active', this.resultShown)
  }

  private renderRaceResult(result: RaceResult): void {
    this.set('race-course', result.course)
    this.fillResult('.race-result tbody', result.rows, 'race.dnf')
  }

  /** `missing`은 기록이 없는 사람에게 보여 줄 말이다. */
  private fillResult(body: string, rows: readonly ResultRow[], missing: string): void {
    const fastest = Math.min(...rows.map(row => row.bestLapMs || Infinity))
    const first = rows[0]?.timeMs ?? 0
    this.q(body).replaceChildren(...rows.map((row, i) => {
      const line = document.createElement('tr')
      line.classList.toggle('is-own', row.own)
      line.style.setProperty('--seat', SEAT_COLORS[row.seat])
      const gap = i > 0 && row.timeMs > 0 && first > 0 ? `+${((row.timeMs - first) / 1000).toFixed(2)}` : ''
      const cells = [String(i + 1), row.name, row.vehicle, row.timeMs > 0 ? formatTime(row.timeMs) : this.i18n.t(missing), gap, row.bestLapMs > 0 ? formatTime(row.bestLapMs) : '-']
      line.append(...cells.map((text, column) => {
        const cell = document.createElement('td')
        cell.textContent = text
        cell.classList.toggle('is-fastest', column === 5 && row.bestLapMs === fastest)
        return cell
      }))
      return line
    }))
  }

  /** 끝낸 랩은 기록으로 굳히고, 달리는 랩은 계속 올라가는 시간을 보여 준다. */
  private updateLaps(view: HudView): void {
    const list = this.q('.hud-laps')
    if (list.children.length !== view.laps) {
      list.innerHTML = Array.from({ length: view.laps }, (_, i) => `<li><span data-slot="lap-name-${i}"></span><b data-slot="lap-time-${i}"></b></li>`).join('')
      for (let i = 0; i < view.laps; i += 1) for (const slot of [`lap-name-${i}`, `lap-time-${i}`]) this.hudCache.delete(slot)
    }
    const done = view.lapTimes.filter(time => time > 0)
    const fastest = done.length > 1 ? Math.min(...done) : 0
    for (let i = 0; i < view.laps; i += 1) {
      const time = view.lapTimes[i] ?? 0
      const current = i === view.lap - 1 && i >= view.lapTimes.length && view.lapStartMs >= 0
      this.set(`lap-name-${i}`, this.i18n.t('hud.lap.row', { lap: i + 1 }))
      this.set(`lap-time-${i}`, time > 0 ? formatTime(time) : current ? formatTime(view.timeMs - view.lapStartMs) : '-:--.--')
      const row = list.children[i]
      row.classList.toggle('is-done', time > 0)
      row.classList.toggle('is-current', current)
      row.classList.toggle('is-fastest', time > 0 && time === fastest)
    }
  }

  private updateCorner(corner: CornerPreview | null): void {
    const element = this.q<HTMLElement>('.hud-corner')
    element.classList.toggle('is-active', corner !== null)
    if (!corner) return
    element.dataset.direction = corner.direction
    element.dataset.severity = String(corner.severity)
    // 1m 단위로 바뀌면 읽기 어려워서 10m 단위로 보여 준다.
    this.set('corner', `${Math.max(10, Math.round(corner.distance / 10) * 10)} m`)
  }

  private renderGuide(): void {
    const pad = this.input.method === 'gamepad'
    this.q('.key-guide ul').innerHTML = GUIDE_ROWS.filter(([, buttons]) => !pad || buttons.length > 0).map(([keys, buttons, label]) =>
      `<li><span>${(pad ? buttons : keys).map(key => `<kbd>${key}</kbd>`).join('')}</span><em>${this.i18n.t(label)}</em></li>`).join('')
  }

  // ─── settings ───────────────────────────────────────────────────────────

  /** Re-read the save into the Settings controls (call after changing settings outside the UI). */
  refreshSettings(): void {
    const d = this.save.data
    this.q<HTMLInputElement>('[name="musicVolume"]').value = String(d.musicVolume)
    this.q<HTMLInputElement>('[name="sfxVolume"]').value = String(d.sfxVolume)
    for (const t of this.qa<HTMLButtonElement>('.toggle')) {
      const on = d[t.dataset.setting as 'muted' | 'reducedMotion' | 'ghost' | 'autoThrottle'] === true
      t.setAttribute('aria-pressed', String(on))
      t.querySelector('span')!.setAttribute('data-i18n', on ? 'settings.on' : 'settings.off')
    }
    for (const b of this.qa<HTMLButtonElement>('.seg button')) {
      const key = b.parentElement!.dataset.setting as 'quality' | 'aiLevel' | 'cameraView'
      b.setAttribute('aria-pressed', String(b.dataset.value === d[key]))
    }
    for (const r of this.qa<HTMLInputElement>('input[type="range"]')) r.style.setProperty('--fill', `${((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100}%`)
    this.root.dataset.autoThrottle = String(d.autoThrottle)
    const muteButton = this.q<HTMLButtonElement>('.audio-toggle')
    const muteLabel = this.i18n.t(d.muted ? 'audio.unmute' : 'audio.mute')
    muteButton.classList.toggle('is-muted', d.muted)
    muteButton.setAttribute('aria-pressed', String(d.muted))
    muteButton.setAttribute('aria-label', muteLabel)
    muteButton.title = muteLabel
    this.translate()
  }

  // ─── events ─────────────────────────────────────────────────────────────

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], [data-garage-vehicle], [data-driver], [data-paint], [data-course], .toggle, .seg button')
    if (!target) return
    this.audio.unlock()
    if (target.matches('.toggle')) {
      const key = target.dataset.setting as 'muted' | 'reducedMotion' | 'ghost' | 'autoThrottle'
      this.actions.settings({ [key]: !this.save.data[key] })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    if (target.matches('.seg button')) {
      const key = target.parentElement!.dataset.setting
      if (key === 'quality') this.actions.settings({ quality: target.dataset.value as Quality })
      if (key === 'cameraView') this.actions.settings({ cameraView: target.dataset.value as CameraViewId })
      if (key === 'aiLevel') this.actions.settings({ aiLevel: target.dataset.value as AiLevel })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    if (target.dataset.garageVehicle) {
      this.garage.show(target.dataset.garageVehicle as VehicleId)
      this.audio.play('ui')
      return
    }
    if (target.dataset.driver) {
      this.actions.driver(target.dataset.driver)
      this.audio.play('ui')
      return
    }
    if (target.dataset.course) {
      this.selectTrack(target.dataset.course)
      this.audio.play('ui')
      return
    }
    if (target.dataset.paint !== undefined) {
      this.actions.paint(this.garage.preview, target.dataset.paint || null)
      this.audio.play('ui')
      return
    }
    switch (target.dataset.action) {
      case 'audio-mute':
        this.actions.settings({ muted: !this.save.data.muted })
        this.refreshSettings()
        this.audio.play('ui')
        break
      case 'play': this.play('auto'); break
      case 'room-create': this.play('room:create'); break
      case 'room-join': this.play('room:join'); break
      case 'ready': this.actions.ready(target.dataset.ready !== 'true'); break
      case 'race-result-close':
        this.resultClosed = true
        this.audio.play('ui')
        break
      case 'start-race': this.actions.startRace(); break
      case 'time-attack': this.openCourse('time-attack'); break
      case 'ai-race': this.openCourse('ai'); break
      case 'course-start': this.startCourse(this.course.mode, true); break
      case 'retry': this.startCourse(this.aiResult ? 'ai' : 'time-attack', false); break
      case 'restart': this.startCourse(this.q('.screen-hud').dataset.mode === 'ai' ? 'ai' : 'time-attack', false); break
      case 'replay': this.actions.replay(true); break
      case 'replay-close': this.actions.replay(false); break
      case 'replay-play': this.replay.toggle(); break
      case 'replay-speed': this.replay.nextSpeed(); break
      case 'replay-camera': this.replay.nextCamera(); break
      case 'reset-car': this.input.press('reset'); break
      case 'ranking':
        this.push('ranking')
        void this.ranking.open(this.selectedTrackId)
        break
      case 'menu': this.actions.menu(true); break
      case 'guide': this.toggleGuide(); break
      case 'fullscreen': void toggleFullscreen(); break
      case 'guide-close': this.toggleGuide(false); break
      case 'close-menu': this.actions.menu(false); break
      case 'leave': this.actions.leave(); break
      case 'invite': this.actions.invite(); break
      case 'settings': this.push('settings'); break
      case 'back': this.back(); break
      case 'online': this.openOnline(true); break
      case 'online-close': this.openOnline(false); break
      case 'garage':
        this.garage.setSelected(this.selectedVehicleId)
        this.push('garage')
        break
      case 'garage-select':
        if (this.garage.canBuy) {
          this.garage.setBusy(true)
          void this.actions.buy(this.garage.preview).finally(() => this.garage.setBusy(false))
          break
        }
        if (!this.garage.canSelect) break
        this.actions.vehicle(this.garage.preview)
        this.back()
        break
      case 'account-login': this.openAccount('login'); break
      case 'account-signup': this.openAccount('signup'); break
      case 'account-reveal': this.account.reveal(); break
      case 'account-switch': this.account.toggle(); break
      case 'account-forgot': this.account.forgot(); break
      case 'member': this.openMember(); break
      case 'privacy': this.push('privacy'); break
      case 'account-logout': this.actions.logout(); break
    }
  }

  /** 시작 화면의 메뉴 자리에 방 코드 입력을 펼치거나 접는다. */
  openOnline(open: boolean): void {
    this.q('.title-block').dataset.panel = open ? 'online' : 'main'
    if (this.screen === 'title' && this.input.method !== 'touch') this.q(open ? '[data-action="room-create"]' : '[data-action="online"]').focus({ preventScroll: true })
  }

  private get onlineOpen(): boolean {
    return this.q('.title-block').dataset.panel === 'online'
  }

  private openCourse(mode: SoloMode): void {
    this.course.mode = mode
    this.course.render(this.selectedTrackId)
    this.push('course')
  }

  private startCourse(mode: SoloMode, intro: boolean): void {
    if (mode === 'ai') this.actions.aiRace(this.selectedTrackId, intro)
    else this.actions.timeAttack(this.selectedTrackId, intro)
  }

  private selectTrack(id: string): void {
    this.selectedTrackId = id
    try { localStorage.setItem('brakeline.timeAttackTrack', id) } catch {}
    this.course.render(id)
    this.renderTrackRecordBoard()
  }

  /** 좌우 입력. 난이도 줄에 있으면 난이도 사이를, 아니면 코스를 옮긴다. */
  private courseSide(direction: 1 | -1): void {
    const active = document.activeElement as HTMLElement | null
    if (active?.parentElement?.matches('.seg')) {
      ((direction > 0 ? active.nextElementSibling : active.previousElementSibling) as HTMLElement | null)?.focus()
      return
    }
    const id = this.course.neighbour(this.selectedTrackId, direction)
    this.selectTrack(id)
    if (active?.matches('.course-card')) this.q(`.course-card[data-course="${id}"]`).focus()
    this.audio.play('ui')
  }

  private openMember(): void {
    this.member.open()
    this.push('member')
  }

  private openAccount(mode: 'login' | 'signup'): void {
    this.account.open(mode)
    this.push('account')
  }

  private play(action: 'auto' | 'room:create' | 'room:join' = 'auto'): void {
    const field = this.q<HTMLInputElement>('.room-input')
    const room = sanitizeRoom(field.value)
    field.value = room
    const invalid = (room.length > 0 && room.length < 4) || (action === 'room:join' && room.length < 4)
    field.classList.toggle('is-invalid', invalid)
    field.setAttribute('aria-invalid', String(invalid))
    if (invalid) { field.focus(); return }
    this.actions.play(room, action)
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement
    if (el.matches('.ranking-select')) {
      void this.ranking.open(el.value)
      return
    }
    if (el.matches('.replay-seek')) {
      this.replay.seek(Number(el.value))
      return
    }
    if (el.matches('.course-select')) {
      this.actions.course(el.value)
      // 포커스가 남아 있으면 주행 키가 목록을 움직인다.
      el.blur()
      return
    }
    if (el.matches('.room-input')) {
      el.value = sanitizeRoom(el.value)
      el.classList.remove('is-invalid')
      el.setAttribute('aria-invalid', 'false')
      return
    }
    if (el.matches('.paint-custom input')) {
      this.actions.paint(this.garage.preview, el.value.toLowerCase())
      return
    }
    if (el.type !== 'range') return
    el.style.setProperty('--fill', `${((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`)
    this.actions.settings({ [el.name]: Number(el.value) } as Partial<SaveData>)
  }

  private onKey(e: KeyboardEvent): void {
    if (e.code === 'F3') {
      e.preventDefault()
      this.root.querySelector<HTMLElement>('.screen-hud')?.classList.toggle('show-net-debug')
      return
    }
    if (this.screen === 'hud' || this.screen === 'boot') return
    if ((e.target as HTMLElement).matches('.ranking-select') && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) return
    const typing = (e.target as HTMLElement).matches?.('input[type="text"], input[type="password"], input[type="email"]')
    if (typing && e.code === 'Enter' && this.screen === 'title') {
      e.preventDefault()
      this.play((e.target as HTMLInputElement).value ? 'room:join' : 'room:create')
      return
    }
    if (e.code === 'Escape' && this.screen === 'title' && this.onlineOpen) {
      e.preventDefault()
      this.openOnline(false)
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
    if (this.screen === 'course' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault()
      this.courseSide(e.code === 'ArrowRight' ? 1 : -1)
      return
    }
    if (this.screen === 'replay') {
      const keys: Record<string, () => void> = {
        Space: () => this.replay.toggle(), ArrowLeft: () => this.replay.skip(-1), ArrowRight: () => this.replay.skip(1), KeyC: () => this.replay.nextCamera(),
      }
      if (!keys[e.code]) return
      e.preventDefault()
      // 포커스된 버튼이 같은 키로 한 번 더 눌리지 않게 한다.
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      keys[e.code]()
      return
    }
    if (this.screen === 'garage' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault()
      this.garageSide(e.code === 'ArrowRight' ? 1 : -1)
      return
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault()
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1)
    }
  }

  /** 좌우 입력. 색이나 드라이버 줄에 있으면 그 안에서, 아니면 차량을 옮긴다. */
  private garageSide(direction: 1 | -1): void {
    const active = document.activeElement as HTMLElement | null
    for (const group of ['.paint-swatch', '.driver-card']) if (active?.matches(group)) {
      const items = this.qa(group)
      items[(items.indexOf(active) + direction + items.length) % items.length].focus()
      return
    }
    this.garage.cycle(direction)
    this.audio.play('ui')
  }

  /** Per-frame gamepad menu navigation (keyboard uses native focus + onKey). */
  frame(frameSeconds: number): void {
    if (this.input.method !== this.lastMethod) {
      this.lastMethod = this.input.method
      this.renderPrompts()
      this.renderGuide()
      this.root.dataset.input = this.input.method
      if (this.input.method !== 'touch') this.touch.release()
    }
    this.q('.rotate-hint').classList.toggle('is-active', this.needsRotation)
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
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && this.screen === 'garage') {
      this.garageSide(x > 0 ? 1 : -1)
      this.navRepeat = 0.28
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && this.screen === 'course') {
      this.courseSide(x > 0 ? 1 : -1)
      this.navRepeat = 0.28
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.matches('.track-select')) {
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
    if (this.input.consume('confirm') && !active?.matches('.track-select')) active?.click()
    if (this.input.consume('back')) {
      if (this.screen !== 'title') this.back()
      else if (this.onlineOpen) this.openOnline(false)
    }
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
      const seg = el.parentElement?.matches('.seg, .driver-cards, .paint-swatches, .course-cards') ? el.parentElement : null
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
    this.renderGuide()
    this.renderTrackRecordBoard()
    this.course.render(this.selectedTrackId)
    this.renderVehicle()
    this.garage.render()
    this.account.render()
    this.member.render()
    renderPrivacy(this.root, this.i18n, this.service)
    this.renderAccountBar()
    this.hudCache.clear()
    document.title = this.i18n.t('game.title')
  }

  /** Bottom-bar button prompts follow the active input method. */
  renderPrompts(): void {
    const g = this.input.method === 'gamepad' ? GLYPH.gamepad : GLYPH.keyboard
    const html = this.input.method === 'touch' ? '' : `<span>${g.select} ${this.i18n.t('prompt.select')}</span><span>${g.back} ${this.i18n.t('prompt.back')}</span>`
    for (const el of this.qa('.prompts')) el.innerHTML = html
  }

  private trackName(id: string): string {
    return this.tracks.find(track => track.id === id)?.name ?? ''
  }

  private bestLabel(trackId: string): string {
    const bestTotalMs = this.bestTotal(trackId)
    return bestTotalMs > 0 ? formatTime(bestTotalMs) : this.i18n.t('menu.track.noBest')
  }

  private renderVehicle(): void {
    const vehicle = VEHICLES.find(item => item.id === this.selectedVehicleId) ?? VEHICLES[0]
    this.q('.vehicle-name').textContent = this.i18n.t(vehicle.label)
  }

  private renderAccountBar(): void {
    const button = (action: string, key: string) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.dataset.action = action
      element.dataset.nav = ''
      element.textContent = this.i18n.t(key)
      return element
    }
    const bar = this.q('.account-bar')
    if (!this.nickname) {
      bar.replaceChildren(button('account-login', 'account.login'), button('account-signup', 'account.signup'))
      return
    }
    const name = button('member', 'member.title')
    name.className = 'account-name'
    name.textContent = this.nickname
    name.setAttribute('aria-label', this.i18n.t('member.open', { nickname: this.nickname }))
    bar.replaceChildren(name, button('account-logout', 'account.logout'))
  }

  private renderTrackRecordBoard(): void {
    for (const list of this.qa<HTMLUListElement>('.track-record-list')) {
      list.replaceChildren(...this.tracks.map(track => {
        const item = document.createElement('li')
        item.dataset.trackId = track.id
        item.classList.toggle('is-current', track.id === this.selectedTrackId)
        const name = document.createElement('span')
        name.textContent = track.name
        const time = document.createElement('b')
        time.textContent = this.bestLabel(track.id)
        item.append(name, time)
        return item
      }))
    }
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
    const mode = (action: string, label: string) =>
      `<button data-nav class="title-mode" data-action="${action}"><b data-i18n="${label}"></b><small data-i18n="${label}.note"></small></button>`
    const driver = (seat: Seat) =>
      `<div class="hud-driver hud-driver-${seat}" style="--seat:${SEAT_COLORS[seat]}"><em data-slot="rank-${seat}"></em><i></i><span data-slot="name-${seat}"></span><small data-slot="gap-${seat}"></small><b data-slot="lap-${seat}"></b></div>`
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot">
  <div class="boot-logo">${LOGO}</div>
  <div class="boot-bar"><i></i></div>
  <div class="boot-label" data-i18n="boot.loading"></div>
</section>

<section class="screen screen-title" data-screen="title">
  <div class="title-shade"></div>
  <h1 class="title-logo">${LOGO}</h1>
  <div class="title-block" data-panel="main">
    <p class="tagline" data-i18n="game.tagline"></p>
    <nav class="title-menu title-main">
      ${mode('ai-race', 'menu.aiRace')}
      ${mode('time-attack', 'menu.timeAttack')}
      ${mode('online', 'menu.online')}
      <div class="title-sub">
        <button data-nav data-action="ranking" data-i18n="ranking.title"></button>
        <button data-nav data-action="settings" data-i18n="menu.settings"></button>
      </div>
    </nav>
    <div class="title-online">
      <h2 data-i18n="menu.online"></h2>
      <label class="room-row" id="room-code-label"><span data-i18n="menu.room"></span>
        <input data-nav class="room-input" id="room-code" type="text" maxlength="8" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="characters" inputmode="text" aria-labelledby="room-code-label" aria-describedby="room-code-help" aria-invalid="false" data-i18n-placeholder="menu.room.placeholder">
      </label>
      <p class="room-help" id="room-code-help" data-i18n="menu.room.help"></p>
      <nav class="menu">
        <button data-nav class="btn btn-primary" data-action="room-create"><span data-i18n="menu.createRoom"></span></button>
        <button data-nav class="btn" data-action="room-join"><span data-i18n="menu.joinRoom"></span></button>
        <button data-nav class="btn" data-action="online-close"><span data-i18n="menu.back"></span></button>
      </nav>
    </div>
  </div>
  <div class="vehicle-card">
    <div class="vehicle-card-text"><span data-i18n="menu.vehicle"></span><b class="vehicle-name"></b></div>
    <p class="title-coins"><i class="coin" aria-hidden="true"></i><span class="audio-sr-only" data-i18n="menu.coins"></span><b></b></p>
    <button data-nav class="btn" data-action="garage"><span data-i18n="garage.open"></span></button>
  </div>
  <div class="account-bar"></div>
  <footer class="bottom-bar"><div class="prompts"></div><button class="privacy-link" type="button" data-action="privacy" data-i18n="privacy.title"></button><small data-i18n="credits.fonts"></small></footer>
</section>

${GARAGE_TEMPLATE}
${ACCOUNT_TEMPLATE}
${MEMBER_TEMPLATE}
${PRIVACY_TEMPLATE}
${RANKING_TEMPLATE}
${COURSE_TEMPLATE}
${REPLAY_TEMPLATE}
<div class="toast" role="status"></div>

<section class="screen screen-results screen-modal" data-screen="results">
  <div class="modal result-panel">
    <p class="result-eyebrow"></p>
    <h2 class="modal-title result-title"></h2>
    <p class="result-track"></p>
    <p class="result-stars"></p>
    <div class="result-times">
      <div><span data-i18n="result.total"></span><b data-slot="result-total"></b></div>
      <div><span data-i18n="result.bestTotal"></span><b data-slot="result-best"></b></div>
    </div>
    <ol class="result-laps"></ol>
    <p class="run-coins"><i class="coin" aria-hidden="true"></i><span></span></p>
    <p class="result-server" role="status"></p>
    <table class="race-table result-standings">
      <thead><tr><th data-i18n="race.place"></th><th data-i18n="race.driver"></th><th data-i18n="race.vehicle"></th><th data-i18n="race.time"></th><th data-i18n="race.gap"></th><th data-i18n="race.bestLap"></th></tr></thead>
      <tbody></tbody>
    </table>
    <section class="track-record-board result-record-board" aria-labelledby="result-track-records-heading">
      <h2 id="result-track-records-heading" data-i18n="menu.track.records"></h2>
      <ul class="track-record-list result-record-list"></ul>
    </section>
    <nav class="menu menu-row">
      <button data-nav class="btn btn-primary" data-action="retry"><span data-i18n="result.retry"></span></button>
      <button data-nav class="btn result-replay" data-action="replay"><span data-i18n="replay.open"></span></button>
      <button data-nav class="btn result-ranking" data-action="ranking"><span data-i18n="ranking.title"></span></button>
      <button data-nav class="btn" data-action="leave"><span data-i18n="menu.back"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-hud" data-screen="hud">
  <div class="hud-top-left">
    <div class="hud-room-row">
      <div class="hud-panel hud-room"><span class="hud-status" data-status="offline"></span><b data-slot="room"></b></div>
      <button class="btn btn-small hud-invite" data-action="invite"><span data-slot="invite"></span></button>
    </div>
    <div class="hud-times">
      <div class="hud-lap" data-slot="lap"></div>
      <div class="hud-time" data-slot="time"></div>
      <ol class="hud-laps"></ol>
      <div class="hud-best" data-slot="best"></div>
    </div>
    <div class="hud-standings">${SEATS.map(driver).join('')}</div>
  </div>
  <div class="hud-corner" data-direction="left" data-severity="1" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M19 20v-6a5 5 0 0 0-5-5H6m5-5L6 9l5 5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg><b data-slot="corner"></b>
  </div>
  <div class="hud-top-right">
    <div class="hud-place" data-slot="place"></div>
    <button class="hud-pause hud-guide" data-action="guide" aria-pressed="false" data-i18n-label="guide.title">${ICON.keys}</button>
    <button class="hud-pause hud-fullscreen" data-action="fullscreen" data-i18n-label="guide.fullscreen">${ICON.fullscreen}</button>
    <button class="hud-pause" data-action="menu" data-i18n-label="menu.title">${ICON.menu}</button>
  </div>
  <div class="hud-minimap" aria-label="Track minimap">
    <svg viewBox="0 0 100 100" role="img" aria-hidden="true">
      <g class="minimap-routes"></g><path class="minimap-finish-casing" d=""></path><path class="minimap-finish" d=""></path>
      ${SEATS.map(seat => `<g class="map-seat-${seat}" style="display:none" fill="${SEAT_COLORS[seat]}"><path d="M0 -3.8 L2.55 2.8 L0 1.6 L-2.55 2.8 Z"></path></g>`).join('')}
    </svg><span class="minimap-label">TRACK</span>
  </div>
  <div class="hud-room-controls">
    <button data-action="ready" data-ready="false" class="btn btn-small" data-i18n="room.ready"></button>
    <button data-action="start-race" class="btn btn-small btn-primary" data-i18n="room.start"></button>
  </div>
  <label class="hud-course is-hidden"><span data-i18n="room.course"></span><select class="course-select"></select><b class="course-name" data-slot="course"></b></label>
  <section class="race-result" aria-labelledby="race-result-title">
    <header><b id="race-result-title" data-i18n="race.result"></b><span data-slot="race-course"></span><button type="button" data-action="race-result-close" data-i18n-label="race.close">×</button></header>
    <table class="race-table">
      <thead><tr><th data-i18n="race.place"></th><th data-i18n="race.driver"></th><th data-i18n="race.vehicle"></th><th data-i18n="race.time"></th><th data-i18n="race.gap"></th><th data-i18n="race.bestLap"></th></tr></thead>
      <tbody></tbody>
    </table>
    <p class="run-coins"><i class="coin" aria-hidden="true"></i><span></span></p>
  </section>
  <div class="hud-debug" aria-live="polite"></div>
  <div class="hud-intro"><small data-i18n="course.intro"></small><b data-slot="intro-name"></b><span><em data-slot="intro-stars"></em><i data-slot="intro-facts"></i></span><p data-slot="intro-skip"></p></div>
  ${TOUCH_TEMPLATE}
  <div class="hud-dash">
  <div class="hud-speed" data-speed-zone="cyan">
    <svg class="speed-arc" viewBox="6 34 88 48" aria-hidden="true">
      <defs><linearGradient id="speedArcGradient" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#00f0ff"/><stop offset="52%" stop-color="#ffd84a"/><stop offset="100%" stop-color="#ff365f"/></linearGradient></defs>
      <path class="speed-arc-track" d="M14 76 A36 36 0 0 1 86 76"></path>
      <path class="speed-arc-fill" d="M14 76 A36 36 0 0 1 86 76" pathLength="107" stroke-dasharray="107 107" stroke-dashoffset="107"></path>
    </svg>
    <div class="speed-reading"><b data-slot="speed">0</b><span class="gear-badge"><small>G</small><b data-slot="gear">1</b></span></div>
    <span data-i18n="hud.speed"></span><div class="speed-bar"><i class="speed-fill"></i></div>
  </div>
  <div class="hud-boost" data-state="idle">
    <b data-slot="drift-label"></b>
    <div class="boost-gauge"><i class="boost-pending"></i><i class="boost-stored"></i></div>
    <div class="boost-packs" role="img">${Array.from({ length: MAX_BOOST_SLOTS }, () => '<span class="boost-pack" data-filled="false"><span>N<sub>2</sub>O</span></span>').join('')}</div>
  </div>
  </div>
  <div class="hud-banner"><b data-slot="banner"></b><span data-slot="banner-sub"></span></div>
  <div class="hud-wrong-way" role="status" aria-live="assertive" aria-hidden="true"><b data-slot="alert"></b><small data-slot="alert-sub"></small></div>
  <div class="hud-arcade-pop"><span data-slot="arcade-pop"></span></div>
  <aside class="key-guide" aria-labelledby="key-guide-title">
    <header><b id="key-guide-title" data-i18n="guide.title"></b><button type="button" data-action="guide-close" data-i18n-label="guide.close">×</button></header>
    <ul></ul>
    <p data-i18n="guide.tip"></p>
    <p data-i18n="guide.tip.instant"></p>
    <p data-i18n="guide.tip.short"></p>
    <p data-i18n="guide.tip.tap"></p>
    <p data-i18n="guide.tip.double"></p>
    <p data-i18n="guide.tip.jump"></p>
    ${canLockKeys() ? '<p data-i18n="guide.fullscreenTip"></p>' : ''}
  </aside>
</section>

<section class="screen screen-menu screen-modal" data-screen="menu">
  <div class="modal">
    <h2 class="modal-title" data-i18n="menu.title"></h2>
    <p class="modal-note" data-i18n="menu.live"></p>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="close-menu"><span data-i18n="menu.continue"></span></button>
      <button data-nav class="btn menu-restart" data-action="restart"><span data-i18n="menu.restart"></span></button>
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
        <div class="row"><span data-i18n="settings.camera"></span><div class="seg" data-setting="cameraView">
          ${CAMERA_VIEWS.map(view => `<button data-nav data-value="${view}" data-i18n="camera.${view}"></button>`).join('')}
        </div></div>
        ${toggle('reducedMotion', 'settings.reducedMotion')}
        ${toggle('ghost', 'settings.ghost')}
        ${toggle('autoThrottle', 'settings.autoThrottle')}
      </fieldset>
    </div>
    <nav class="menu menu-row"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<button class="audio-toggle" type="button" data-action="audio-mute" aria-pressed="false" aria-label="소리 끄기" title="소리 끄기">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path class="audio-waves" d="M16 9a5 5 0 0 1 0 6m2-9a9 9 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path class="audio-mute-mark" d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
  <span class="audio-sr-only">소리 끄기</span>
</button>`
  }
}
