import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { SEATS, type CourseUpdate, type EventKind, type GridPoint, type RaceCollision, type Role, type RoomState, type Rules, type Seat, type SeatState, type Snapshot, type VehicleId, type Welcome } from '../net/protocol'
import type { RemoteEngineState } from '../engine/audio'
import { ChaseCamera } from './camera'
import type { CameraViewId } from './cameraViews'
import { CoverDrive } from './cover'
import { CourseIntro, cruise, FINISH_SCENE_SECONDS, finishShot, INTRO_MS, replayShot, type ReplayCamera, type Shot } from './cinematics'
import { Confetti } from './confetti'
import { CarView, SEAT_COLORS } from './carView'
import { CONFIG } from './config'
import { CornerMap, type CornerPreview } from './cornerPreview'
import { Gearbox } from './gearbox'
import { IDLE_INPUT, OwnCar, type CarInput } from './localCar'
import { LaunchBoostTiming } from './launchBoostTiming'
import { angleDelta, RemoteCar } from './remoteCar'
import { SteeringRamp } from './steering'
import { easeDraft, slipstream, type DraftCar } from './slipstream'
import { StuckDetector, WrongWayDetector } from './wrongWay'
import { updateOrder } from './standings'
import { Airtime } from './airtime'
import { GapFall, raceDistance, ShortcutRun } from './shortcutRun'
import { DEFAULT_TRACK, Track, type TrackData, type TrackNearest } from './track'
import { ProgressReconciler } from './progression'
import { timeAttackMaxSpeed, type TimeAttackTrack } from './tracks'
import { World } from './world'
import { AiDriver, RaceDistance, type Traffic } from './aiDriver'
import type { AiLevel } from './aiLevels'
import { resolveContact } from './carContact'
import { GhostRecorder, type Ghost } from './ghost'
import { GhostCar } from './ghostCar'
import { ReplayRecording, type ReplayFrame } from './replay'
import { TrackEffects, type EffectCar } from './trackEffects'
import { CAR_SCALE, VEHICLE_MODELS } from './vehicleModels'
import { DEFAULT_DRIVER_ID, DRIVERS, isDriverId, readDriverPreference, type DriverId } from './drivers'
import { readPaints, type VehiclePaints } from './paint'
import { DEFAULT_VEHICLE_ID, VEHICLES, vehicleRules, type VehicleCarRules } from './vehicles'
import rulesJson from '../../shared/rules.json'

export type Mode = 'attract' | 'online' | 'time-attack'
export type GameHooks = {
  /** A new server event (race start, lap, finish, race end) for the HUD. */
  event(kind: EventKind, state: RoomState): void
  contact(round: number, target: Seat): void
  launchBoost(): void
  timeAttackStart(): void
  timeAttackFinish(totalMs: number, splits: number[], lapTimes: number[], ghost: Ghost | null): void
  /** AI 레이스에서 내가 완주했다. 남은 AI는 계속 달린다. */
  aiRaceFinish(): void
  /** 타임어택 구간 통과. 최고 기록과의 차이(ms)이며 음수면 앞선 것이다. */
  timeAttackSplit(deltaMs: number): void
  /** 혼자 하는 경주의 결승 장면이 끝났다. 결과 화면을 띄울 때다. */
  finishSceneEnd(): void
}
/** 리플레이 재생 상태. 화면의 재생 막대가 이 값을 그대로 보여 준다. */
export type ReplayState = { ms: number; durationMs: number; playing: boolean; speed: number; camera: ReplayCamera }
/** The own car as `main.ts` publishes it. `urgent` asks for a pose now (a lap line or a wall). */
export type OwnPose = { round: number; x: number; z: number; vx: number; vz: number; yaw: number; lap: number; cp: number; steer: number; throttle: number; brake: number; drifting: boolean; boosting: boolean; vehicle: VehicleId; urgent: boolean }

/** 연출 카메라가 시작하고 끝날 때 맞추는 추적 카메라의 구도. */
const CHASE_FRAME = { distance: CONFIG.camera.distance, height: CONFIG.camera.height, lookAhead: CONFIG.camera.lookAhead, lookHeight: CONFIG.camera.lookHeight, fov: CONFIG.camera.fov }

/** 시작 화면에서 차를 오른쪽으로 옮기는 정도(화면 너비 대비). */
const COVER_SHIFT = 0.19
/** Two staggered slots close to the start line, but outside the 14 m checkpoint trigger. */
const GRID_OFFSETS = [-16, -22, -28, -34]
const GRID_LANES = [3.6, -3.6, 7.2, -7.2]
const TIME_ATTACK_START_OFFSET = -5
/** 구간 기록은 체크포인트 세 개마다(한 랩에 네 번) 보여 준다. */
const SPLIT_STRIDE = 5
/** 상대 차 엔진음이 들리는 거리(m). */
const REMOTE_ENGINE_RANGE = 70
/** AI 상대가 앉는 자리. 사람은 늘 p1이고 맨 뒤에서 출발한다. */
const RIVAL_SEATS = ['p2', 'p3', 'p4'] as const
/** 시작 화면에 나오는 차. 내 차를 뺀 앞의 세 대가 함께 달린다. */
const COVER_VEHICLES: readonly VehicleId[] = ['turbo', 'aero', 'formula', 'kart']
const RIVAL_GRID = ['p1', 'p2', 'p3'] as const
type Rival = { seat: Seat; driver: AiDriver; steerVisual: number }
/** 결승선을 지난 직후 이 시간(초) 동안 느리게 보여 준다. */
const FINISH_SLOW_SECONDS = 0.9
const FINISH_SLOW_RATE = 0.35
/** 움직임 줄이기 설정에서는 카메라 연출 없이 이만큼만 머문다(초). */
const FINISH_STILL_SECONDS = 1.4
/** 결승 장면은 이 시간(초)이 지나야 건너뛸 수 있다. 달리던 손이 눌러서 넘어가는 일을 막는다. */
const FINISH_SKIP_AFTER = 1
/** 멈췄다가 다시 달리기 전에 3, 2, 1을 세는 시간(ms). */
const RESUME_MS = 2400
/** 트랙으로 복귀한 차가 굴러가며 다시 시작하는 속도(m/s). server/verifyRun.mjs의 RESET_SPEED와 같은 값. */
const RESET_SPEED = 8
/** 출발 직후에는 복귀해도 속도를 주지 않는다. 복귀 키로 먼저 튀어 나가는 일을 막는다. */
const RESET_ROLL_AFTER_MS = 3000
function timeAttackRules(data: TimeAttackTrack): Rules {
  return {
    ...(rulesJson as Omit<Rules, 'track'>),
    car: { ...rulesJson.car, maxSpeed: timeAttackMaxSpeed(data) },
    track: {
      id: data.id, name: data.name, theme: data.theme, width: data.width, laps: data.laps,
      checkpoints: data.checkpoints, points: data.points, heights: data.heights, jumps: data.jumps, shortcuts: data.shortcuts,
    },
  }
}

/** 타임어택의 하버 코스와 온라인 코스는 id가 같으므로 실제 선형까지 넣어 구분한다. */
const courseKey = (data: Pick<TrackData, 'id' | 'width' | 'laps' | 'checkpoints' | 'points' | 'heights' | 'jumps' | 'shortcuts'>): string =>
  JSON.stringify([data.id, data.width, data.laps, data.checkpoints, data.points, data.heights ?? null, data.jumps ?? null, data.shortcuts ?? null])

export function gridFor(track: Track): Record<Seat, GridPoint> {
  // 좁은 코스에서는 바깥 줄이 갓길로 나가지 않도록 출발 줄을 안쪽으로 모은다. 서버 addCourse와 같다.
  const spread = Math.min(1, (track.halfWidth - 1.8) / 7.2)
  return {
    p1: track.pointAt(GRID_OFFSETS[0], GRID_LANES[0] * spread),
    p2: track.pointAt(GRID_OFFSETS[1], GRID_LANES[1] * spread),
    p3: track.pointAt(GRID_OFFSETS[2], GRID_LANES[2] * spread),
    p4: track.pointAt(GRID_OFFSETS[3], GRID_LANES[3] * spread),
  }
}

/** 차 머리에서 나아가는 방향까지의 각도. 느리거나 뒤로 갈 때는 0이다. */
const slipOf = (forward: number, lateral: number): number => (forward > 5 ? Math.atan2(lateral, forward) : 0)

/**
 * One race on this client. It simulates the own car (`OwnCar`), draws the other car in present time
 * (`RemoteCar`), tracks checkpoint progress for its own car and renders camera, world and sound.
 * The server owns phases, the race clock, validated laps and the finishing order.
 */
export class Game {
  mode: Mode = 'attract'
  role: Role = 'spectator'
  state: RoomState | null = null
  reducedMotion = false
  private rules: Rules | null = null
  /** 내 차종 배율을 적용한 주행 수치. */
  private carRules: VehicleCarRules | null = null
  private track: Track
  private world: World
  /** 지금 월드를 만든 코스 데이터. 같은 코스를 다시 시작하면 월드를 재사용한다. */
  private worldKey = courseKey(DEFAULT_TRACK)
  private readonly warmup: Promise<unknown>
  private readonly cam = new ChaseCamera()
  private readonly own = new OwnCar()
  private readonly wrongWayDetector = new WrongWayDetector()
  private readonly stuckDetector = new StuckDetector()
  private readonly remote = {} as Record<Seat, RemoteCar>
  private readonly views = {} as Record<Seat, CarView>
  private readonly hudMapCache: { track: Track; localSeat: Seat | null; players: Record<Seat, { x: number; z: number; yaw: number } | null> } = {
    track: null as unknown as Track, localSeat: null, players: { p1: null, p2: null, p3: null, p4: null },
  }
  private localVehicle: VehicleId
  private paints: VehiclePaints = readPaints()
  private localDriver: DriverId = readDriverPreference()
  /** 다른 좌석의 드라이버. AI 상대도 여기에 적는다. */
  private readonly remoteDrivers: Record<Seat, DriverId> = { p1: DEFAULT_DRIVER_ID, p2: DEFAULT_DRIVER_ID, p3: DEFAULT_DRIVER_ID, p4: DEFAULT_DRIVER_ID }
  /** 상대가 준비할 때 고른 차체 색. 고르지 않았으면 null. */
  private readonly remotePaints: Record<Seat, string | null> = { p1: null, p2: null, p3: null, p4: null }
  /** 회원의 닉네임. 비회원이면 null. */
  private readonly names: Record<Seat, string | null> = { p1: null, p2: null, p3: null, p4: null }
  private grid: Record<Seat, GridPoint>
  private progress = { lap: 0, cp: 0 }
  private readonly progressReconciler = new ProgressReconciler()
  private input: CarInput = { ...IDLE_INPUT }
  private steerVisual = 0
  private effects: TrackEffects
  private readonly effectCars: EffectCar[] = []
  private readonly steering = new SteeringRamp()
  private readonly gearbox = new Gearbox()
  private readonly remoteGearboxes = {} as Record<Seat, Gearbox>
  private corners: CornerMap
  private lastEventSeq = -1
  private round = -1
  private phaseEndsAt = 0
  private raceStartedAt = 0
  private raceElapsed = 0
  private finalTime = 0
  /** 랩마다 완주한 시점의 경주 시간(ms). */
  private lapEnds: number[] = []
  private urgent = false
  private lastCount = 0
  private wallCooldown = 0
  private readonly contactCooldown: Record<Seat, number> = { p1: 0, p2: 0, p3: 0, p4: 0 }
  private readonly collisionIds = new Set<string>()
  private hitStopSeconds = 0
  private boostView = 0
  private cameraView: CameraViewId = 'chase'
  private lookBack = false
  private lastSnapshotFrame = -1
  private time = 0
  private timeAttackCountdownMs = 0
  private readonly onlineLaunchTiming = new LaunchBoostTiming()
  private readonly timeAttackLaunchTiming = new LaunchBoostTiming()
  private timeAttackElapsedMs = 0
  private timeAttackStartCrossed = false
  private readonly shortcutRun = new ShortcutRun()
  /** 온라인 상대와 리플레이의 차가 본선 점프대에서 떠오른 높이. */
  private readonly airs: Record<Seat, Airtime> = { p1: new Airtime(), p2: new Airtime(), p3: new Airtime(), p4: new Airtime() }
  private readonly falls: Record<Seat, GapFall> = { p1: new GapFall(), p2: new GapFall(), p3: new GapFall(), p4: new GapFall() }
  private timeAttackBestTotal = 0
  private timeAttackBestSplits: readonly number[] = []
  private timeAttackSplits: number[] = []
  private timeAttackPaused = false
  /** 다시 달리기까지 남은 시간(ms). 메뉴를 연 동안에는 줄지 않는다. */
  private resumeMs = 0
  private menuPaused = false
  private timeAttackFinished = false
  /** AI 레이스의 상대. 비어 있으면 타임어택이다. */
  private rivals: Rival[] = []
  private readonly rivalContactAt = new Map<string, number>()
  private ownDistance = new RaceDistance(1)
  private aiState: RoomState | null = null
  private raceOrder: Seat[] = []
  private readonly recorder = new GhostRecorder()
  private ghost: GhostCar | null = null
  private readonly confetti = new Confetti()
  /** 출발 전 코스 소개. 끝났거나 건너뛰었으면 null. */
  private intro: CourseIntro | null = null
  private introMs = 0
  /** 내가 결승선을 지난 뒤 흐른 시간(초). 달리는 중이면 -1. */
  private finishSeconds = -1
  private finishShown = false
  private recording: ReplayRecording | null = null
  private replay: ReplayState | null = null
  private replayScene = ''
  /** 시작 화면 배경에서 달리는 네 대. */
  private cover: CoverDrive

  constructor(private readonly renderer: Renderer, private readonly audio: Audio, private readonly hooks: GameHooks, initialVehicle: VehicleId = DEFAULT_VEHICLE_ID) {
    this.localVehicle = initialVehicle
    this.track = new Track(DEFAULT_TRACK)
    this.corners = new CornerMap(this.track)
    this.world = new World(this.track, renderer.shadowMapSize, renderer.gl)
    this.grid = gridFor(this.track)
    for (const seat of SEATS) {
      this.remote[seat] = new RemoteCar()
      this.remoteGearboxes[seat] = new Gearbox()
      this.views[seat] = new CarView(SEAT_COLORS[seat], seat === 'p1' ? initialVehicle : DEFAULT_VEHICLE_ID, SEATS.indexOf(seat) + 1, seat === 'p1' ? this.localDriver : DEFAULT_DRIVER_ID)
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
    this.effects = new TrackEffects(renderer.particleLimit)
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
    this.confetti.setScene(this.world.scene)
    this.placeAll()
    this.cover = new CoverDrive(this.track)
    this.lineUpCover()
    this.warmup = this.renderer.warmup(this.world.scene, this.cam.camera).catch(error => console.warn('Renderer warmup failed', error))
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.camera
  }

  /** Stable, read-only world references used by the 2D HUD minimap. */
  get hudMapData(): typeof this.hudMapCache {
    this.hudMapCache.track = this.track
    const localSeat = this.mode === 'time-attack' ? 'p1' : this.role === 'spectator' ? null : this.role
    this.hudMapCache.localSeat = localSeat
    for (const seat of SEATS) {
      if (this.mode === 'time-attack' && seat === 'p1') this.hudMapCache.players[seat] = this.own
      else if (this.mode === 'time-attack') this.hudMapCache.players[seat] = this.rivals.find(rival => rival.seat === seat)?.driver.car ?? (seat === 'p2' && this.ghost?.visible ? this.ghost.pose : null)
      else if (seat === localSeat) this.hudMapCache.players[seat] = this.own
      else {
        const state = this.state?.seats[seat]
        this.hudMapCache.players[seat] = state && (state.connected || state.playing) && !this.remote[seat].isStale(Date.now()) ? this.remote[seat] : null
      }
    }
    return this.hudMapCache
  }

  /** AI 상대와 달리는 중인지. */
  get aiRace(): boolean {
    return this.rivals.length > 0
  }

  /** 화면에 보여 줄 경주 상태. AI 레이스는 서버가 없어 같은 모양으로 직접 만든다. */
  get raceState(): RoomState | null {
    return this.aiRace ? this.aiState : this.state
  }

  get totalLaps(): number {
    return this.track.laps
  }

  /** Displayed lap: 1..laps while racing, `laps` once finished. */
  get lapNumber(): number {
    if (this.mode === 'time-attack') return Math.min(this.track.laps, Math.max(1, this.progress.lap + 1))
    return Math.min(this.track.laps, Math.max(1, this.progress.lap))
  }

  get speedKmh(): number {
    return Math.hypot(this.own.vx, this.own.vz) * 3.6
  }

  /** 출발한 뒤 내 차로 달리는 중인지. 멈춤, 완주, 관전 중에는 false. */
  get racing(): boolean {
    return this.ownsLiveCar()
  }

  /** 끝낸 랩의 기록(ms). 재접속처럼 시작 시점을 모르는 랩은 0. */
  get lapTimesMs(): number[] {
    return Array.from(this.lapEnds, (end, i) => {
      const start = i === 0 ? 0 : this.lapEnds[i - 1]
      return end !== undefined && start !== undefined ? end - start : 0
    })
  }

  /** 지금 달리는 랩이 시작된 경주 시간(ms). 모르면 -1. */
  get lapStartMs(): number {
    return this.lapNumber === 1 ? 0 : this.lapEnds[this.lapNumber - 2] ?? -1
  }

  get raceTimeMs(): number {
    if (this.mode === 'time-attack') return this.timeAttackFinished ? this.finalTime : this.timeAttackElapsedMs
    if (this.finalTime > 0) return this.finalTime
    if (this.state?.phase === 'live' && this.raceStartedAt > 0) return performance.now() - this.raceStartedAt
    return this.raceElapsed
  }

  /** The server's current authoritative place, never a client-estimated rank. */
  get place(): number {
    const state = this.raceState
    if (this.role === 'spectator' || !state) return 0
    return state.seats[this.role].place
  }

  /** 지금 보여 주는 연출. HUD를 숨기고 안내만 띄울 때 쓴다. */
  get cinematic(): 'intro' | 'finish' | null {
    if (this.intro) return 'intro'
    return this.mode === 'time-attack' && this.timeAttackFinished && !this.finishShown ? 'finish' : null
  }

  /** 코스 소개나 결승 장면을 건너뛴다. */
  skipCinematic(): void {
    if (this.intro) {
      this.intro = null
      this.cam.snapTo({ ...this.grid.p1, y: this.track.nearest(this.grid.p1.x, this.grid.p1.z).y })
    } else if (this.cinematic === 'finish' && this.finishSeconds >= FINISH_SKIP_AFTER) this.endFinishScene()
  }

  get hasReplay(): boolean {
    return this.recording !== null && !this.recording.full && this.recording.durationMs > 0
  }

  get replayState(): Readonly<ReplayState> | null {
    return this.replay
  }

  /** 방금 끝낸 경주를 처음부터 다시 보여 준다. */
  openReplay(): boolean {
    if (!this.recording || !this.hasReplay || this.cinematic) return false
    this.recording.close()
    this.replay = { ms: 0, durationMs: this.recording.durationMs, playing: true, speed: 1, camera: 'auto' }
    this.replayScene = ''
    this.confetti.clear()
    this.effects.clear()
    this.audio.startEngine()
    return true
  }

  controlReplay(patch: Partial<Pick<ReplayState, 'ms' | 'playing' | 'speed' | 'camera'>>): void {
    const replay = this.replay
    if (!replay) return
    // 끝까지 본 뒤 다시 재생을 누르면 처음부터 시작한다.
    if (patch.playing && replay.ms >= replay.durationMs) replay.ms = 0
    Object.assign(replay, patch)
    if (patch.ms === undefined) return
    replay.ms = Math.max(0, Math.min(replay.durationMs, patch.ms))
    this.replayScene = ''
    this.effects.clear()
  }

  closeReplay(): void {
    if (!this.replay) return
    this.replay = null
    this.effects.clear()
    this.audio.stopEngine()
    // 리플레이에서 돌린 차의 모습을 지금 위치로 되돌린다.
    for (const seat of SEATS) this.views[seat].setVisible(false)
  }

  /** Seconds left in the current timed phase (countdown). */
  phaseSeconds(nowMs = performance.now()): number {
    if (this.mode === 'time-attack') return Math.max(0, this.timeAttackCountdownMs / 1000)
    return Math.max(0, (this.phaseEndsAt - nowMs) / 1000)
  }

  get timeAttackBestTotalMs(): number { return this.timeAttackBestTotal }

  get driftCharge(): number { return this.own.driftCharge }
  get boostCharge(): number { return this.own.boostCharge }
  get boostSlots(): number { return this.own.boostSlots }
  get drifting(): boolean { return this.own.drifting }
  get driftStrength(): number { return this.own.driftStrength }
  get boosting(): boolean { return this.own.boostRemaining > 0 }
  get wrongWay(): boolean { return this.wrongWayDetector.active }
  /** 가속해도 나아가지 못하고 있다. 복귀 키를 알려 줄 때다. */
  get stuck(): boolean { return this.ownsLiveCar() && this.stuckDetector.active }
  /** 이어 간 드리프트의 수. 두 번부터 링크 드리프트로 알린다. */
  get links(): number { return this.own.links }
  /** 풀리자마자 드리프트를 다시 건 직후(투드립). */
  get redrift(): boolean { return this.own.drifting && this.own.redriftSeconds > 0 }
  /** 드리프트가 풀린 직후 반대로 꺾어 빨리 빠져나왔다(커팅). */
  get cut(): boolean { return this.own.cutSeconds > 0 }
  /** 방금 쓴 톡톡이나 숏드리프트. */
  get technique(): 'tap' | 'short' | 'double' | null { return this.own.technique.left > 0 ? this.own.technique.id : null }
  /** 점프 지름길을 건너려면 지금 부스터를 켜야 하는지. 부스터가 없으면 `empty`다. */
  get jumpCall(): 'boost' | 'empty' | null {
    if (!this.ownsLiveCar() || this.own.boostRemaining > 0 || this.own.forward < 8) return null
    const near = this.track.nearest(this.own.x, this.own.z, this.ownPath)
    const ready = this.own.boostSlots > 0
    // 본선에서는 쓸 부스터가 있을 때만 미리 알려 준다.
    const route = near.pathId === this.track.id
      ? this.track.shortcuts.find(({ jump, fromS }) => jump && ready && fromS > near.pathS && fromS - near.pathS < 70)
      : this.track.shortcuts.find(({ id, jump }) => id === near.pathId && jump && near.pathS < jump.takeoffS)
    return route ? ready ? 'boost' : 'empty' : null
  }
  /** 지금 가속 키를 다시 누르면 순간 부스터가 나간다. */
  get instantReady(): boolean { return this.ownsLiveCar() && this.own.instantReady }
  get turbo(): boolean { return this.own.turboRemaining > 0 }
  /** 앞차의 바람길을 타는 정도(0~1). */
  get draft(): number { return this.ownsLiveCar() ? this.own.draft : 0 }
  /** 멈췄다가 다시 달리기 전의 3, 2, 1. 세는 중이 아니면 0. */
  get resumeCount(): number { return this.menuPaused ? 0 : Math.ceil(this.resumeMs / (RESUME_MS / 3)) }

  /** 다른 차와의 시간 차(초). 앞에 있으면 양수, 뒤에 있으면 음수, 모르면 null. */
  gapTo(seat: Seat): number | null {
    const own = this.ownSeat
    const state = this.raceState
    if (!own || !state || seat === own || state.phase !== 'live' || !state.seats[seat].playing || state.seats[seat].finished || state.seats[own].finished) return null
    const rival = this.rivals.find(item => item.seat === seat)?.driver
    const other = rival?.car ?? this.remote[seat]
    if (!rival && !this.remote[seat].hasPose) return null
    const meters = rival ? rival.distance.total - this.ownDistance.total : this.onlineDistance(seat, other) - this.onlineDistance(own, this.own)
    // 뒤에 있는 차가 지금 속도로 그 거리를 좁히는 데 걸리는 시간이다.
    const chaser = meters > 0 ? this.own : other
    return meters / Math.max(10, Math.hypot(chaser.vx, chaser.vz))
  }

  /** 온라인에서 달린 거리. 출발선 14m 앞에서 랩이 먼저 오르므로 그만큼 바로잡는다. */
  private onlineDistance(seat: Seat, car: { x: number; z: number }): number {
    const { lap, cp } = seat === this.role ? this.progress : this.state!.seats[seat]
    const s = raceDistance(this.track, this.track.nearest(car.x, car.z, seat === this.role ? this.ownPath : undefined))
    const length = this.track.length
    const wrap = cp === 0 && s > length / 2 ? -length : cp === this.track.checkpoints - 1 && s < length / 2 ? length : 0
    return lap * length + s + wrap
  }

  setCameraView(view: CameraViewId): void {
    this.cameraView = view
  }

  /** 누르고 있는 동안만 뒤를 본다. */
  setLookBack(active: boolean): void {
    this.lookBack = active
  }

  get gear(): number { return this.gearbox.gear }
  /** 0~1. 계기판의 회전수 표시용. */
  get rpm(): number { return this.gearbox.rpm }
  /** 지금 차의 최고 속도(km/h). 속도계 눈금의 끝이다. */
  get topSpeedKmh(): number { return (this.carRules?.maxSpeed ?? 46) * 3.6 }

  /** 앞에 있는 다음 코너. 달리는 중이고 주 코스에 있을 때만 알려 준다. */
  get nextCorner(): CornerPreview | null {
    if (!this.ownsLiveCar() || this.wrongWay || this.own.forward < 8) return null
    const surface = this.track.nearest(this.own.x, this.own.z, this.ownPath)
    if (surface.pathId !== this.track.id) return null
    // 약 2초 앞을 본다. 느릴 때도 코너를 읽을 만큼은 앞을 본다.
    return this.corners.ahead(surface.pathS, Math.max(45, this.own.forward * 2))
  }

  setVehicle(vehicle: VehicleId): void {
    this.localVehicle = vehicle
    this.refreshCarRules()
    this.replaceView(this.ownSeat ?? 'p1', vehicle)
    if (this.mode === 'attract') this.lineUpCover()
  }

  setPaints(paints: VehiclePaints): void {
    this.paints = paints
    this.refreshPaint()
  }

  setDriver(driver: DriverId): void {
    this.localDriver = driver
    this.refreshPaint()
  }

  /** 내 차가 앉은 자리. 관전 중이면 null. */
  private get ownSeat(): Seat | null {
    if (this.mode !== 'online') return 'p1'
    return this.role === 'spectator' ? null : this.role
  }

  /** 플레이어가 고른 색. 고르지 않았으면 null. */
  private chosenPaint(seat: Seat, vehicle: VehicleId): string | null {
    return (seat === this.ownSeat ? this.paints[vehicle] : this.remotePaints[seat]) ?? null
  }

  private chosenDriver(seat: Seat): DriverId {
    return seat === this.ownSeat ? this.localDriver : this.remoteDrivers[seat]
  }

  private applyPaint(seat: Seat, view: CarView): void {
    view.setDriver(this.chosenDriver(seat))
    const chosen = this.chosenPaint(seat, view.vehicleId)
    view.setColor(chosen ?? SEAT_COLORS[seat], chosen !== null)
    view.setMarker((this.mode === 'online' || this.aiRace) && seat !== this.ownSeat ? SEAT_COLORS[seat] : null)
    view.setName(this.mode === 'online' && seat !== this.ownSeat ? this.names[seat] : null)
  }

  private refreshPaint(): void {
    for (const seat of SEATS) this.applyPaint(seat, this.views[seat])
  }

  private clearRemotePaints(): void {
    for (const seat of SEATS) {
      this.remotePaints[seat] = null
      this.remoteDrivers[seat] = DEFAULT_DRIVER_ID
      this.names[seat] = null
    }
    this.refreshPaint()
  }

  startTimeAttack(trackData: TimeAttackTrack, bestTotalMs: number, bestSplits: readonly number[] = [], ghost: Ghost | null = null, intro = false): void {
    this.startSolo(trackData, bestTotalMs, bestSplits, null, intro)
    if (ghost) this.setGhost(ghost)
  }

  /** 계정에 저장된 고스트처럼 출발한 뒤에 도착한 고스트를 더한다. */
  setGhost(ghost: Ghost): void {
    if (this.mode !== 'time-attack' || this.aiRace || this.timeAttackFinished) return
    this.ghost?.dispose()
    this.ghost = new GhostCar(ghost, this.track, this.world.scene, this.localDriver)
  }

  /** AI 세 대와 3랩을 달린다. AI도 난이도에 따라 지름길을 쓴다. */
  startAiRace(trackData: TimeAttackTrack, level: AiLevel, intro = false): void {
    this.startSolo(trackData, 0, [], level, intro)
  }

  private startSolo(trackData: TimeAttackTrack, bestTotalMs: number, bestSplits: readonly number[], aiLevel: AiLevel | null, intro: boolean): void {
    this.clearSolo()
    this.mode = 'time-attack'
    this.role = 'p1'
    this.replaceView('p1', this.localVehicle)
    if (aiLevel === null) for (const seat of SEATS) if (seat !== 'p1') this.replaceView(seat, DEFAULT_VEHICLE_ID)
    this.state = null
    this.rules = timeAttackRules(trackData)
    this.refreshCarRules()
    this.rebuild(this.rules)
    this.clearRemotePaints()
    if (aiLevel !== null) this.addRivals(aiLevel)
    else this.grid = { ...this.grid, p1: this.track.pointAt(TIME_ATTACK_START_OFFSET, 0) }
    this.round = 0
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.timeAttackCountdownMs = this.rules.countdown_ms
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.arm()
    this.timeAttackElapsedMs = 0
    this.timeAttackStartCrossed = false
    this.shortcutRun.reset()
    this.wrongWayDetector.reset()
    this.timeAttackBestTotal = bestTotalMs
    this.timeAttackBestSplits = bestSplits
    this.timeAttackSplits = []
    this.timeAttackPaused = false
    this.resumeMs = 0
    this.timeAttackFinished = false
    this.finalTime = 0
    this.lapEnds = []
    this.placeAll()
    this.effects.clear()
    const start = { ...this.grid.p1, y: this.track.nearest(this.grid.p1.x, this.grid.p1.z).y }
    this.cam.snapTo(start)
    this.recording = new ReplayRecording()
    if (intro && !this.reducedMotion) this.intro = new CourseIntro(this.track, this.corners, (x, z) => this.world.groundHeight(x, z), start, CHASE_FRAME)
    this.introMs = 0
    this.lastCount = 0
  }

  private addRivals(level: AiLevel): void {
    const grid = gridFor(this.track)
    const vehicles = VEHICLES.map(item => item.id).filter(id => id !== this.localVehicle)
    this.grid = { ...grid, p1: grid.p4 }
    this.rivals = RIVAL_SEATS.map((seat, i) => {
      const point = grid[RIVAL_GRID[i]]
      const vehicle = vehicles[i % vehicles.length]
      const driver = new AiDriver(this.track, vehicle, vehicleRules(this.rules!, vehicle), level, i)
      driver.place(point.x, point.z, point.yaw)
      this.grid[seat] = point
      this.remoteDrivers[seat] = DRIVERS[(DRIVERS.indexOf(this.localDriver) + 1 + i) % DRIVERS.length]
      this.replaceView(seat, vehicle)
      return { seat, driver, steerVisual: 0 }
    })
    this.refreshPaint()
    this.ownDistance = new RaceDistance(this.track.length)
    this.ownDistance.reset(this.track.nearest(this.grid.p1.x, this.grid.p1.z, this.track.id).pathS)
    this.refreshAiState()
  }

  /** 고스트와 AI 상대를 치운다. */
  private clearSolo(): void {
    this.ghost?.dispose()
    this.ghost = null
    this.rivals = []
    this.raceOrder = []
    this.rivalContactAt.clear()
    this.aiState = null
    this.recorder.reset()
    this.intro = null
    this.finishSeconds = -1
    this.finishShown = false
    this.recording = null
    this.replay = null
    this.confetti.clear()
  }

  /** 순위표와 결과 화면이 온라인과 같은 모양으로 읽을 수 있게 지금 경주를 정리한다. */
  private refreshAiState(): void {
    const laps = this.track.laps
    const bestLap = (ends: readonly number[]) => Math.round(Math.min(...ends.map((end, i) => end - (ends[i - 1] ?? 0))))
    const seat = (vehicle: VehicleId, finishMs: number, ends: readonly number[], lap: number, place: number): SeatState => ({
      connected: true, ready: true, playing: true, lap, cp: 0, finished: finishMs > 0, place, time_ms: Math.round(finishMs),
      vehicle, paint: null, name: null, best_lap_ms: ends.length > 0 ? bestLap(ends) : 0,
    })
    const own = { seat: 'p1' as Seat, total: this.ownDistance.total, finishMs: this.timeAttackFinished ? this.finalTime : 0 }
    const entries = new Map([own, ...this.rivals.map(({ seat, driver }) => ({ seat, total: driver.distance.total, finishMs: driver.finishMs }))].map(entry => [entry.seat, entry]))
    this.raceOrder = updateOrder(this.raceOrder, entries)
    const place = (id: Seat) => this.raceOrder.indexOf(id) + 1
    const leader = entries.get(this.raceOrder[0])!
    const seats = {} as Record<Seat, SeatState>
    seats.p1 = seat(this.localVehicle, own.finishMs, this.lapEnds, Math.min(laps, this.progress.lap + 1), place('p1'))
    for (const { seat: id, driver } of this.rivals) seats[id] = seat(driver.vehicle, driver.finishMs, driver.lapEnds, Math.min(laps, driver.laps + 1), place(id))
    this.aiState = {
      type: 'room', marker: '', room: '', seq: 0, round: 0, phase: this.timeAttackCountdownMs > 0 ? 'countdown' : this.timeAttackFinished ? 'finished' : 'live',
      phase_ends_in_ms: 0, race_elapsed_ms: this.timeAttackElapsedMs, host: null, course: this.track.id, max_players: 4, seats,
      winner: leader.finishMs > 0 ? leader.seat : '', event: { seq: 0, kind: '', seat: '' },
    }
  }

  private stepRivals(seconds: number): void {
    const own: Traffic = { total: this.ownDistance.total, lateral: 0, speed: this.own.forward, path: this.ownPath }
    const near = this.track.nearest(this.own.x, this.own.z, this.ownPath)
    this.ownDistance.update(raceDistance(this.track, near))
    own.total = this.ownDistance.total
    own.lateral = near.lateral
    const traffic = this.rivals.map(({ driver }) => ({ total: driver.distance.total, lateral: driver.lateral, speed: driver.car.forward, path: driver.path }))
    this.rivals.forEach((rival, i) => {
      const lead = this.timeAttackFinished ? 0 : own.total - rival.driver.distance.total
      const { car } = rival.driver
      car.draft = easeDraft(car.draft, slipstream(car, [this.own, ...this.rivals.filter(other => other !== rival).map(other => other.driver.car)]), seconds)
      rival.driver.step(seconds, this.timeAttackElapsedMs, [own, ...traffic.filter((_, j) => j !== i)], lead)
      rival.steerVisual += (rival.driver.input.steer - rival.steerVisual) * Math.min(1, seconds * 12)
    })
    const cars = [{ seat: 'p1' as Seat, car: this.own, vehicle: this.localVehicle }, ...this.rivals.map(({ seat, driver }) => ({ seat, car: driver.car, vehicle: driver.vehicle }))]
    for (let i = 0; i < cars.length; i += 1) for (let j = i + 1; j < cars.length; j += 1) this.collideRivals(cars[i], cars[j])
  }

  private collideRivals(a: { seat: Seat; car: OwnCar; vehicle: VehicleId }, b: { seat: Seat; car: OwnCar; vehicle: VehicleId }): void {
    const pair = `${a.seat}:${b.seat}`
    const rules = this.rules!
    if (this.timeAttackElapsedMs - (this.rivalContactAt.get(pair) ?? -Infinity) < rules.collision.cooldown_ms) return
    const mass = (vehicle: VehicleId) => rules.vehicles?.[vehicle].mass ?? 1
    const contact = resolveContact(a.car, b.car, mass(a.vehicle), mass(b.vehicle), rules.car.carRadius, rules.collision)
    if (!contact) return
    this.rivalContactAt.set(pair, this.timeAttackElapsedMs)
    a.car.applyImpact(contact.separationA, contact.impulseA)
    b.car.applyImpact(contact.separationB, contact.impulseB)
    const { point, severity } = contact
    this.views[a.seat].applyCollisionReaction(severity, contact.impulseA.roll)
    this.views[b.seat].applyCollisionReaction(severity, contact.impulseB.roll)
    this.views[a.seat].spawnCollisionSparks(point.x, this.track.nearest(point.x, point.z).y + 0.22, point.z, severity, Math.round(this.timeAttackElapsedMs))
    const participant = a.seat === 'p1'
    if (participant && !this.timeAttackFinished) this.cam.addShake(Math.min(0.65, 0.08 + severity * 0.55))
    const dx = point.x - this.own.x
    const dz = point.z - this.own.z
    const distance = Math.hypot(dx, dz)
    // 추적 카메라에서 차체의 +X 방향은 화면 왼쪽이다.
    const pan = distance > 0.01 ? Math.max(-1, Math.min(1, -(dx * Math.cos(this.own.yaw) - dz * Math.sin(this.own.yaw)) / distance)) : 0
    const volume = participant ? 1 : Math.max(0, 1 - distance / 45) * 0.65
    if (!this.timeAttackFinished) this.audio.playCollision(severity * volume, pan)
  }

  setTimeAttackBestTotal(bestTotalMs: number): void { this.timeAttackBestTotal = bestTotalMs }

  /** 달리던 중에 멈췄으면 풀린 뒤 3, 2, 1을 세고 나서 다시 달린다. */
  setTimeAttackPaused(paused: boolean): void {
    this.menuPaused = paused
    if (paused && this.mode === 'time-attack' && this.timeAttackElapsedMs > 0 && !this.timeAttackFinished) this.resumeMs = RESUME_MS
    this.timeAttackPaused = paused || this.resumeMs > 0
  }

  welcome(message: Welcome): void {
    this.clearSolo()
    this.mode = 'online'
    this.role = message.role
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.clear()
    this.wrongWayDetector.reset()
    for (const seat of SEATS) this.replaceView(seat, seat === message.role ? this.localVehicle : DEFAULT_VEHICLE_ID)
    this.clearRemotePaints()
    this.state = null
    this.rules = message.rules
    this.refreshCarRules()
    this.lastEventSeq = -1
    this.round = message.round
    this.finalTime = 0
    this.lapEnds = []
    this.lastSnapshotFrame = -1
    // A reconnect keeps the laps the server already validated for this seat.
    this.progress = { lap: message.progress.lap, cp: message.progress.cp }
    this.progressReconciler.reset()
    this.shortcutRun.reset()
    this.rebuild(message.rules)
    this.grid = message.grid
    this.placeAll()
    if (message.resumed && message.resume_pose && this.role !== 'spectator') {
      const pose = message.resume_pose
      this.own.place(pose.x, pose.z, pose.yaw)
      this.own.vx = pose.vx; this.own.vz = pose.vz
      this.own.forward = pose.vx * Math.sin(pose.yaw) + pose.vz * Math.cos(pose.yaw)
      this.own.lateral = pose.vx * Math.cos(pose.yaw) - pose.vz * Math.sin(pose.yaw)
      this.localVehicle = pose.vehicle
      this.refreshCarRules()
      this.steerVisual = pose.steer
      this.replaceView(this.role, pose.vehicle)
      this.cam.snapTo({ x: pose.x, z: pose.z, yaw: pose.yaw, y: this.track.nearest(pose.x, pose.z).y })
    } else {
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
  }

  /** 대기실에서 방장이 코스를 바꿨다. 모두 새 코스의 출발선에 선다. */
  course(message: CourseUpdate): void {
    this.rules = message.rules
    this.refreshCarRules()
    this.rebuild(message.rules)
    this.grid = message.grid
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.progressReconciler.reset()
    this.shortcutRun.reset()
    this.wrongWayDetector.reset()
    this.placeAll()
    this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
  }

  /** A validated `room` message. */
  room(state: RoomState, nowMs: number): void {
    this.phaseEndsAt = nowMs + state.phase_ends_in_ms
    const previous = this.state
    this.state = state
    for (const seat of SEATS) {
      if (seat !== this.role && !state.seats[seat].connected) {
        this.views[seat].setVisible(false)
        this.remote[seat].place(this.grid[seat].x, this.grid[seat].z, this.grid[seat].yaw)
      }
    }
    if (state.round !== this.round) {
      // A new race: everyone returns to the grid.
      this.round = state.round
      this.collisionIds.clear()
      this.hitStopSeconds = 0
      this.onlineLaunchTiming.clear()
      this.wrongWayDetector.reset()
      this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
      this.progressReconciler.reset()
      this.shortcutRun.reset()
      this.raceStartedAt = 0
      this.raceElapsed = 0
      this.finalTime = 0
      this.lapEnds = []
      this.finishSeconds = -1
      this.confetti.clear()
      this.lastSnapshotFrame = -1
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
    if (state.phase === 'waiting' && previous && previous.phase !== 'waiting') {
      // 대기실에서는 모두 출발선에 서 있는 모습을 보여 준다.
      this.finishSeconds = -1
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
    for (const seat of SEATS) {
      this.remotePaints[seat] = state.seats[seat].paint ?? null
      const driver = state.seats[seat].driver
      this.remoteDrivers[seat] = isDriverId(driver) ? driver : DEFAULT_DRIVER_ID
      this.names[seat] = state.seats[seat].name ?? null
    }
    this.refreshPaint()
    if (state.phase !== 'live') {
      for (const seat of SEATS) {
        const vehicle = state.seats[seat].vehicle
        if (seat !== this.role && state.seats[seat].connected && vehicle) this.replaceView(seat, vehicle)
      }
    }
    if (state.phase === 'live' && previous?.phase !== 'live') {
      this.raceStartedAt = nowMs
      this.raceElapsed = 0
      this.lastCount = 0
    }
    if (state.phase === 'countdown' && (previous?.phase !== 'countdown' || state.round !== previous?.round) && this.role !== 'spectator') this.onlineLaunchTiming.arm()
    if (state.phase === 'live' && previous?.phase === 'countdown' && this.role !== 'spectator' && this.onlineLaunchTiming.begin()) this.triggerLaunchBoost()
    // The server owns the race clock; keep the local one in step after a reconnect or a stall.
    if (state.phase === 'live') {
      const local = this.raceStartedAt > 0 ? nowMs - this.raceStartedAt : 0
      if (Math.abs(local - state.race_elapsed_ms) > 1000) this.raceStartedAt = nowMs - state.race_elapsed_ms
    }
    if (this.lastEventSeq < 0 || !previous) {
      this.lastEventSeq = state.event.seq
      return
    }
    if (state.event.seq > this.lastEventSeq) {
      this.lastEventSeq = state.event.seq
      this.onEvent(state)
    }
  }

  /** A validated, server-timestamped fixed-rate sample of every connected racer. */
  snapshot(snapshot: Snapshot, serverClockOffsetMs: number, receivedAtMs: number): void {
    if (!this.state || snapshot.round !== this.state.round || snapshot.round !== this.round || snapshot.frame <= this.lastSnapshotFrame) return
    this.lastSnapshotFrame = snapshot.frame
    for (const seat of SEATS) {
      const car = snapshot.cars[seat]
      if (!car) continue
      const seatState = this.state.seats[seat]
      seatState.lap = car.lap
      seatState.cp = car.cp
      seatState.place = car.place
      if (seat === this.role) continue
      this.remote[seat].push(car, snapshot.frame, snapshot.server_time_ms, serverClockOffsetMs, receivedAtMs)
      this.replaceView(seat, car.vehicle)
    }
    this.reconcileProgress(receivedAtMs)
  }

  /** 심판이 인정하지 않은 체크포인트를 되돌린다. 그러지 않으면 로컬만 완주하고 서버 경주는 끝나지 않는다. */
  private reconcileProgress(nowMs: number): void {
    if (!this.ownsLiveCar()) return
    const { lap, cp } = this.state!.seats[this.role as Seat]
    if (!this.progressReconciler.shouldAdopt(this.progress, { lap, cp }, this.track.checkpoints, nowMs)) return
    const wasFinished = this.progress.lap > this.track.laps
    this.progress = { lap, cp }
    this.urgent = true
    this.lapEnds.length = Math.min(this.lapEnds.length, Math.max(0, lap - 1))
    if (!wasFinished) return
    this.finalTime = 0
    this.finishSeconds = -1
    this.audio.startEngine()
  }

  collision(event: RaceCollision, serverClockOffsetMs: number, receivedAtMs = Date.now()): void {
    if (!this.state || event.round !== this.state.round || event.room !== this.state.room || this.collisionIds.has(event.collisionId)) return
    this.collisionIds.add(event.collisionId)
    if (this.collisionIds.size > 128) this.collisionIds.delete(this.collisionIds.values().next().value!)

    const { carAId, carBId, impulseA, impulseB } = event
    const participant = this.role === carAId || this.role === carBId
    if (this.role === carAId) this.own.applyImpact(event.separationA, impulseA)
    else this.remote[carAId].applyImpact(event.separationA, impulseA)
    if (this.role === carBId) this.own.applyImpact(event.separationB, impulseB)
    else this.remote[carBId].applyImpact(event.separationB, impulseB)

    const y = this.track.nearest(event.contactPoint.x, event.contactPoint.z).y + 0.22
    this.views[carAId].applyCollisionReaction(event.severity, impulseA.roll)
    this.views[carBId].applyCollisionReaction(event.severity, impulseB.roll)
    let seed = 0
    for (let i = 0; i < event.collisionId.length; i += 1) seed = (Math.imul(seed, 31) + event.collisionId.charCodeAt(i)) | 0
    this.views[carAId].spawnCollisionSparks(event.contactPoint.x, y, event.contactPoint.z, event.severity, seed)

    if (participant) {
      this.hitStopSeconds = Math.max(this.hitStopSeconds, 0.018 + event.severity * 0.045)
      this.cam.addShake(Math.min(0.65, 0.08 + event.severity * 0.55))
    }
    const source = this.role === 'spectator' ? this.remote[carAId] : this.own
    const dx = event.contactPoint.x - source.x
    const dz = event.contactPoint.z - source.z
    const distance = Math.hypot(dx, dz)
    // 추적 카메라에서 차체의 +X 방향은 화면 왼쪽이므로 부호를 뒤집어야 부딪힌 쪽에서 들린다.
    const rightX = Math.cos(source.yaw)
    const rightZ = -Math.sin(source.yaw)
    const pan = distance > 0.01 ? Math.max(-1, Math.min(1, -(dx * rightX + dz * rightZ) / distance)) : 0
    const ageMs = receivedAtMs + serverClockOffsetMs - event.serverTime
    if (ageMs <= 300) {
      const attenuation = participant ? 1 : Math.max(0, 1 - distance / 45) * 0.65
      const lateGain = ageMs > 0 ? Math.max(0.25, 1 - ageMs / 400) : 1
      this.audio.playCollision(event.severity * attenuation * lateGain, pan, ageMs < 0 ? -ageMs : 0)
    }
    this.urgent = true
  }

  /** The own car to publish, or null when it is not racing. */
  ownPose(): OwnPose | null {
    if (!this.state || !this.ownsLiveCar()) return null
    const { x, z, vx, vz } = this.own
    // 차체 yaw는 회전할수록 누적되고 서버는 |yaw| > 20을 거절하므로 한 바퀴 범위로 보낸다.
    const yaw = angleDelta(0, this.own.yaw)
    return { round: this.state!.round, x, z, vx, vz, yaw, lap: this.progress.lap, cp: this.progress.cp, steer: this.input.steer, throttle: this.input.throttle, brake: this.input.brake, drifting: this.own.drifting, boosting: this.own.flight !== 'fall' && (this.surging || this.own.flight === 'clear'), vehicle: this.localVehicle, urgent: this.urgent }
  }

  posted(): void {
    this.urgent = false
  }

  /** 시작 화면에서 내 차와 함께 달릴 서로 다른 세 대. */
  private lineUpCover(): void {
    const vehicles = COVER_VEHICLES.filter(id => id !== this.localVehicle)
    RIVAL_SEATS.forEach((seat, i) => {
      this.remoteDrivers[seat] = DRIVERS[(DRIVERS.indexOf(this.localDriver) + 1 + i) % DRIVERS.length]
      this.replaceView(seat, vehicles[i])
    })
    this.refreshPaint()
  }

  /** Back to the title scene; the connection is already closed by the caller. */
  leave(): void {
    this.clearSolo()
    this.mode = 'attract'
    this.role = 'spectator'
    this.replaceView('p1', this.localVehicle)
    this.clearRemotePaints()
    this.lineUpCover()
    this.effects.clear()
    this.state = null
    this.rules = null
    this.refreshCarRules()
    this.timeAttackPaused = false
    this.resumeMs = 0
    this.timeAttackCountdownMs = 0
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.clear()
    this.timeAttackFinished = false
    this.wrongWayDetector.reset()
    this.shortcutRun.reset()
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.finalTime = 0
    this.lapEnds = []
    this.raceStartedAt = 0
    this.audio.stopEngine()
    this.placeAll()
  }

  setInput(input: CarInput): void {
    this.input = input
    if (this.mode === 'time-attack') {
      this.timeAttackLaunchTiming.observe(input.throttle > 0, this.timeAttackCountdownMs)
    } else if (this.mode === 'online' && this.role !== 'spectator' && this.state?.phase === 'countdown') {
      this.onlineLaunchTiming.observe(input.throttle > 0, this.phaseEndsAt - performance.now())
    }
  }

  /** Puts the own car back on the racing line when it is stuck against a wall. */
  resetCar(): void {
    if (!this.ownsLiveCar()) return
    const preferredPathId = this.ownPath
    const path = this.own.reset(this.track, preferredPathId, this.raceTimeMs > RESET_ROLL_AFTER_MS ? RESET_SPEED : 0)
    if (path === this.track.id) this.shortcutRun.reset()
    this.wrongWayDetector.reset()
    this.stuckDetector.reset()
    this.urgent = true
    this.cam.snapTo({ ...this.own, y: this.track.nearest(this.own.x, this.own.z, path).y })
  }

  /** 틈에 떨어졌으면 R 키와 똑같이 복귀시키고, 건너서 내려앉았으면 충격을 준다. */
  private settleJump(): void {
    if (this.own.fallen) this.resetCar()
    if (!this.own.landed) return
    this.own.landed = false
    this.cam.addShake(0.45)
    this.audio.playImpact(0.3)
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
    this.world.setQuality(this.renderer.shadowMapSize)
    this.effects.dispose()
    this.effects = new TrackEffects(this.renderer.particleLimit)
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
  }

  step(seconds: number): void {
    if (this.replay) return
    this.own.capture()
    for (const { driver } of this.rivals) driver.car.capture()
    if (this.mode === 'time-attack') {
      this.stepTimeAttack(seconds)
      return
    }
    this.wallCooldown = Math.max(0, this.wallCooldown - seconds)
    for (const seat of SEATS) this.contactCooldown[seat] = Math.max(0, this.contactCooldown[seat] - seconds)
    const racing = this.ownsLiveCar()
    const coasting = this.state?.phase === 'live' && this.role !== 'spectator' && this.state.seats[this.role].finished
    if (this.role !== 'spectator' && this.onlineLaunchTiming.advance(this.input.throttle > 0, seconds * 1000)) this.triggerLaunchBoost()
    if (!racing && !coasting) {
      this.wrongWayDetector.reset()
      return
    }
    const input = racing ? this.driveInput(seconds) : this.cruiseInput()
    const stepDt = this.hitStopSeconds > 0 ? 0 : seconds
    this.own.draft = racing ? easeDraft(this.own.draft, slipstream(this.own, this.onlineRivals()), stepDt) : 0
    this.hitStopSeconds = Math.max(0, this.hitStopSeconds - seconds)
    const wall = stepDt > 0 ? this.own.step(stepDt, input, this.track, this.carRules!, this.ownPath) : 0
    this.settleJump()
    if (racing) this.updateWrongWay(stepDt, this.ownPath)
    else this.wrongWayDetector.reset()
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.playImpact(Math.min(1, wall / 16))
      this.cam.addShake(Math.min(0.9, wall * CONFIG.look.wallShake))
    }
    if (racing) {
      const now = Date.now()
      for (const seat of SEATS) {
        if (seat === this.role || !this.state!.seats[seat].playing || !this.remote[seat].hasPose || this.remote[seat].isStale(now)) continue
        const opponent = this.remote[seat]
        opponent.update(now, seconds)
        const d = Math.hypot(this.own.x - opponent.x, this.own.z - opponent.z)
        if (d < this.rules!.car.carRadius * 2 + 0.35 && this.contactCooldown[seat] <= 0) {
          this.contactCooldown[seat] = 0.18
          this.hooks.contact(this.state!.round, seat)
        }
      }
      this.updateProgress()
    }
  }

  /** `alpha`는 직전 고정 스텝과 현재 스텝 사이의 위치(0~1). 내 차를 그 사이에 그려 144Hz에서도 고르게 움직인다. */
  render(frameSeconds: number, alpha = 1): void {
    this.time += frameSeconds
    for (const view of Object.values(this.views)) view.advanceEffects(frameSeconds)
    this.effectCars.length = 0
    // 관전과 리플레이는 늘 기본 시점이다.
    this.cam.view = this.replay || this.role === 'spectator' ? 'chase' : this.cameraView
    if (this.replay) this.cam.lookBack = false
    let boostView = 0
    const state = this.state
    const timeAttack = this.mode === 'time-attack'
    // 넓은 화면에서는 왼쪽 메뉴를, 세로 화면에서는 아래쪽 메뉴를 피해 차를 옮긴다.
    const wide = window.innerWidth > window.innerHeight
    if (this.mode === 'attract') this.cam.shift(wide ? COVER_SHIFT : 0, wide ? 0.1 : -0.14)
    else this.cam.shift(0, 0)
    if (this.replay) boostView = this.renderReplay(this.replay, frameSeconds)
    else if (this.mode === 'attract' || (!timeAttack && !state)) {
      this.renderCover(frameSeconds)
      this.audio.setEngine(0, 0)
      this.audio.setRemoteEngines([])
      this.audio.setDrift(0)
      this.audio.setBoost(false)
    } else {
      const now = Date.now()
      const ownPose = this.own.renderPose(alpha)
      const preferredOwnPath = this.ownPath
      for (const seat of SEATS) {
        const seatState = state?.seats[seat]
        const remoteAlive = seat === this.role || !this.remote[seat].isStale(now)
        const rival = timeAttack ? this.rivals.find(item => item.seat === seat) : undefined
        const shown = timeAttack ? seat === 'p1' || rival !== undefined : !!seatState && seatState.connected && remoteAlive && (seatState.playing || state!.phase === 'countdown' || state!.phase === 'waiting')
        this.views[seat].setVisible(shown)
        if (!shown) continue
        if (seat === this.role) {
          const surface = this.track.nearest(ownPose.x, ownPose.z, preferredOwnPath)
          surface.y += this.own.airAt(alpha) - this.own.drop
          if (this.own.air.flying) surface.grade = this.own.pitch
          this.views[seat].update(ownPose.x, ownPose.z, ownPose.yaw, this.own.vx, this.own.vz, this.steerVisual, frameSeconds, surface.y, surface.grade, this.surging, this.input.brake > 0 || this.input.handbrake || this.input.brakeLightOverride === true)
          const live = this.ownsLiveCar()
          this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: ownPose.x, y: surface.y, z: ownPose.z, yaw: ownPose.yaw, vx: this.own.vx, vz: this.own.vz, drift: this.own.driftStrength, brake: live ? this.input.brake : 0, throttle: live ? this.input.throttle : 0, surface })
        } else if (rival) {
          const { car, input } = rival.driver
          const pose = car.renderPose(alpha)
          const surface = this.track.nearest(pose.x, pose.z, rival.driver.path)
          surface.y += car.airAt(alpha) - car.drop
          if (car.air.flying) surface.grade = car.pitch
          this.views[seat].update(pose.x, pose.z, pose.yaw, car.vx, car.vz, rival.steerVisual, frameSeconds, surface.y, surface.grade, car.boostRemaining > 0, input.brake > 0)
          this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: pose.x, y: surface.y, z: pose.z, yaw: pose.yaw, vx: car.vx, vz: car.vz, drift: car.driftStrength, brake: input.brake, throttle: input.throttle, surface })
        } else {
          this.remote[seat].update(now, frameSeconds)
          const car = this.remote[seat]
          const surface = this.track.nearest(car.x, car.z)
          surface.y += this.airborne(seat, car, surface, frameSeconds)
          this.views[seat].update(car.x, car.z, car.yaw, car.vx, car.vz, car.steer, frameSeconds, surface.y, surface.grade, car.boosting, car.brake > 0)
          this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: car.x, y: surface.y, z: car.z, yaw: car.yaw, vx: car.vx, vz: car.vz, drift: car.driftStrength, brake: car.brake, throttle: car.throttle, surface })
        }
      }
      if (this.ghost) this.ghost.update(this.timeAttackCountdownMs > 0 ? 0 : this.timeAttackElapsedMs, ownPose, frameSeconds)
      const focusSeat = SEATS.find(seat => state?.seats[seat].connected && state.seats[seat].playing) ?? 'p1'
      const focus = this.role === 'spectator' ? this.remote[focusSeat] : ownPose
      const focusSurface = this.track.nearest(focus.x, focus.z, this.role === 'spectator' ? this.track.id : preferredOwnPath)
      const focusY = focusSurface.y + (this.role === 'spectator' ? 0 : this.own.airAt(alpha) - this.own.drop)
      const live = this.ownsLiveCar()
      this.cam.lookBack = this.lookBack && live
      const kerb = live ? Math.min(1, Math.max(0, (Math.abs(focusSurface.lateral) - focusSurface.halfWidth + 0.7) / 0.7)) * this.speedRatio() : 0
      this.cam.rumble = Math.max(kerb * 0.34, live && this.own.boostRemaining > 0 ? 0.2 : 0)
      const shot = this.cinematicShot({ x: focus.x, y: focusY, z: focus.z, yaw: focus.yaw }, frameSeconds)
      // 보닛 시점에서는 내 차가 카메라를 가린다.
      if (!shot && this.cameraView === 'hood' && !this.cam.lookBack && this.role !== 'spectator') this.views[this.role].setVisible(false)
      if (shot) this.cam.place(shot)
      else this.cam.follow({ x: focus.x, z: focus.z, y: focusY, yaw: focus.yaw, lateral: this.role === 'spectator' ? 0 : this.own.lateral, slip: this.role === 'spectator' ? 0 : slipOf(this.own.forward, this.own.lateral) }, this.speedRatio(), frameSeconds, this.reducedMotion, this.role === 'spectator' ? 0 : this.own.driftStrength, this.role !== 'spectator' && this.surging)
      if (this.role !== 'spectator' && !this.reducedMotion) boostView = this.own.boostRemaining > 0 ? 1 : Math.max(this.own.turboRemaining > 0 ? 0.75 : 0, this.draft * 0.6, Math.max(0, (this.speedRatio() - 0.7) / 0.3) * 0.35)
      this.world.updateOverpassOcclusion(this.cam.camera, preferredOwnPath, shot === null)
      if (this.intro) this.world.updateSun(this.cam.camera.position.x, this.cam.camera.position.z)
      else this.world.updateSun(focus.x, focus.z, shot ? undefined : focus.yaw)
      const throttle = this.ownsLiveCar() ? this.input.throttle : 0
      this.gearbox.update(this.speedRatio(), throttle, frameSeconds)
      this.audio.setEngine(this.gearbox.rpm, throttle, this.gearbox.shifting)
      this.audio.setMusicDrive(timeAttack ? this.timeAttackCountdownMs <= 0 && !this.timeAttackFinished : state?.phase === 'live')
      this.audio.setRemoteEngines(this.remoteEngines(focus, frameSeconds, now))
      const speed = Math.abs(this.own.forward)
      const slipAngle = Math.atan2(Math.abs(this.own.lateral), Math.max(1, speed))
      const slipIntensity = speed > 3 ? Math.min(1, Math.max(0, (slipAngle - 0.07) / 0.65)) : 0
      const brakeIntensity = this.input.brake * Math.min(1, speed / 18) * 0.55
      const skidIntensity = this.role === 'spectator' ? 0 : Math.max(this.own.driftStrength, slipIntensity, brakeIntensity)
      this.audio.setDrift(skidIntensity)
      this.audio.setBoost(this.role !== 'spectator' && this.surging, this.own.boostRemaining > 0 ? 1 : 0.35)
      if (state) this.countdownBeep(state)
    }
    this.confetti.update(frameSeconds)
    this.effects.update(this.replay ? frameSeconds * (this.replay.playing ? this.replay.speed : 0) : frameSeconds, this.effectCars, boostView > 0 ? { vx: this.own.vx, vz: this.own.vz, level: boostView } : null, this.cam.camera)
    // 화면 가장자리 흐림은 부스터를 켜고 끌 때 서서히 바뀐다.
    this.boostView += ((boostView >= 1 ? 1 : 0) - this.boostView) * (1 - Math.exp(-frameSeconds * 6))
    this.world.scene.userData.boost = this.boostView
    this.world.scene.userData.motion = { enabled: !this.reducedMotion && this.mode !== 'attract', movers: SEATS.map(seat => this.views[seat].root) }
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  /** 시작 화면: 내 차가 상대 세 대와 코스를 달리는 장면. 움직임 줄이기에서는 한 구도로 멈춰 있다. */
  private renderCover(frameSeconds: number): void {
    if (this.cover.track !== this.track) this.cover = new CoverDrive(this.track)
    const seconds = this.reducedMotion ? 0 : Math.min(0.05, frameSeconds)
    this.cover.step(seconds)
    SEATS.forEach((seat, i) => {
      const car = this.cover.car(i)
      const [vx, vz] = this.reducedMotion ? [0, 0] : [car.vx, car.vz]
      this.views[seat].setVisible(true)
      this.views[seat].update(car.x, car.z, car.yaw, vx, vz, car.steer, seconds, car.y, car.grade, false, car.braking)
      if (seconds > 0) this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: car.x, y: car.y, z: car.z, yaw: car.yaw, vx, vz, drift: car.drift, brake: 0, throttle: car.braking ? 0 : 1, surface: this.track.nearest(car.x, car.z, this.track.id) })
    })
    const own = this.cover.car(0)
    const shot = this.cover.shot(this.reducedMotion)
    // 세로 화면은 좌우가 좁아 차가 잘리므로 화각을 넓힌다.
    const widen = Math.max(1, Math.min(1.7, 0.8 * window.innerHeight / window.innerWidth))
    this.cam.place({ ...shot, fov: 2 * Math.atan(Math.tan(shot.fov * Math.PI / 360) * widen * CAR_SCALE) * 180 / Math.PI })
    this.world.updateOverpassOcclusion(this.cam.camera, null, false)
    this.world.updateSun(own.x, own.z)
  }

  /** 코스 소개와 결승 장면의 카메라. 평소처럼 차를 따라가면 null. */
  private cinematicShot(focus: { x: number; y: number; z: number; yaw: number }, seconds: number): Shot | null {
    if (this.intro) return this.intro.at(this.introMs)
    if (this.finishSeconds < 0) return null
    this.finishSeconds += seconds
    if (this.cinematic === 'finish' && this.finishSeconds >= (this.reducedMotion ? FINISH_STILL_SECONDS : FINISH_SCENE_SECONDS)) this.endFinishScene()
    return this.reducedMotion ? null : finishShot(focus, this.finishSeconds, CHASE_FRAME)
  }

  /** 내가 결승선을 지났다. 꽃가루를 터뜨리고 카메라를 차 앞으로 돌린다. */
  private celebrate(): void {
    this.finishSeconds = 0
    if (!this.reducedMotion) this.confetti.burst(this.track.pointAt(0, 0), this.track.halfWidth + 1.4)
  }

  private endFinishScene(): void {
    if (this.finishShown) return
    this.finishShown = true
    this.hooks.finishSceneEnd()
  }

  private cruiseInput(): CarInput {
    return { ...IDLE_INPUT, ...cruise(this.track, this.own) }
  }

  /** 모든 차의 지금 모습을 리플레이에 한 장 남긴다. */
  private replayFrames(): { seat: Seat; vehicle: VehicleId; frame: ReplayFrame }[] {
    const frame = (car: OwnCar, steer: number, input: CarInput): ReplayFrame => ({
      x: car.x, z: car.z, yaw: car.yaw, vx: car.vx, vz: car.vz, steer, drift: car.driftStrength, throttle: input.throttle,
      brake: input.handbrake ? Math.max(0.3, input.brake) : input.brake, boosting: car.flight !== 'fall' && (car.boostRemaining > 0 || car.turboRemaining > 0 || car.flight === 'clear'),
    })
    return [
      { seat: 'p1', vehicle: this.localVehicle, frame: frame(this.own, this.steerVisual, this.timeAttackFinished ? this.cruiseInput() : this.input) },
      ...this.rivals.map(({ seat, driver, steerVisual }) => ({ seat, vehicle: driver.vehicle, frame: frame(driver.car, steerVisual, driver.input) })),
    ]
  }

  /** 자세만 아는 차가 점프대에서 떠오르거나 틈으로 떨어진 높이. 떨어지면 음수다. */
  private airborne(seat: Seat, car: { vx: number; vz: number; boosting: boolean }, surface: TrackNearest, seconds: number): number {
    const air = this.airs[seat]
    const along = car.vx * surface.tx + car.vz * surface.tz
    air.update(this.track, surface, along, seconds)
    if (air.flying) surface.grade = air.rise / Math.max(1, along)
    return air.height - this.falls[seat].update(this.track, surface, car.boosting, seconds)
  }

  private renderReplay(replay: ReplayState, frameSeconds: number): number {
    const seconds = replay.playing ? frameSeconds * replay.speed : 0
    replay.ms = Math.min(replay.durationMs, replay.ms + seconds * 1000)
    if (replay.ms >= replay.durationMs) replay.playing = false
    let own: ReplayFrame | null = null
    let ownAbove = 0
    for (const seat of SEATS) {
      const recorded = this.recording?.tracks.get(seat)
      this.views[seat].setVisible(recorded !== undefined)
      if (!recorded) continue
      const car = recorded.at(replay.ms)
      if (seat === 'p1') own = car
      const surface = this.track.nearest(car.x, car.z)
      const above = this.airborne(seat, car, surface, seconds)
      surface.y += above
      if (seat === 'p1') ownAbove = above
      this.views[seat].update(car.x, car.z, car.yaw, car.vx, car.vz, car.steer, seconds, surface.y, surface.grade, car.boosting, car.brake > 0)
      this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: car.x, y: surface.y, z: car.z, yaw: car.yaw, vx: car.vx, vz: car.vz, drift: car.drift, brake: car.brake, throttle: car.throttle, surface })
    }
    if (!own) return 0
    const surface = this.track.nearest(own.x, own.z)
    const focus = { x: own.x, y: surface.y + ownAbove, z: own.z, yaw: own.yaw }
    const speed = Math.hypot(own.vx, own.vz)
    const ratio = Math.min(1, speed / (this.carRules?.maxSpeed ?? 46))
    const lateral = own.vx * Math.cos(own.yaw) - own.vz * Math.sin(own.yaw)
    const { key, shot } = replayShot(this.track, focus, replay.camera, (x, z) => this.world.groundHeight(x, z))
    if (shot) this.cam.place(shot)
    else {
      if (key !== this.replayScene) this.cam.snapTo(focus)
      if (seconds > 0 || key !== this.replayScene) this.cam.follow({ ...focus, lateral, slip: slipOf(own.vx * Math.sin(own.yaw) + own.vz * Math.cos(own.yaw), lateral) }, ratio, seconds, this.reducedMotion, own.drift, own.boosting)
    }
    this.replayScene = key
    this.ghost?.hide()
    this.world.updateOverpassOcclusion(this.cam.camera, surface.pathId)
    this.world.updateSun(focus.x, focus.z, shot ? undefined : focus.yaw)
    this.gearbox.update(ratio, own.throttle, seconds)
    this.audio.setEngine(this.gearbox.rpm, own.throttle, this.gearbox.shifting)
    this.audio.setRemoteEngines([])
    this.audio.setDrift(own.drift)
    this.audio.setBoost(own.boosting)
    this.audio.setMusicDrive(replay.playing)
    return !shot && own.boosting && !this.reducedMotion ? 1 : 0
  }

  /** 부스터나 순간 부스터로 불꽃을 뿜는 중인지. */
  private get surging(): boolean {
    return this.own.boostRemaining > 0 || this.own.turboRemaining > 0
  }

  private refreshCarRules(): void {
    this.carRules = this.rules ? vehicleRules(this.rules, this.localVehicle) : null
    this.audio.setVehicle(this.localVehicle)
  }

  private driveInput(seconds: number): CarInput {
    return { ...this.input, steer: this.steering.advance(this.input.steer, this.input.digitalSteer === true, seconds), steerIntent: this.input.steer }
  }

  /** 달리는 상대 차의 엔진음. 듣는 쪽 차를 기준으로 방향과 거리를 정한다. */
  private remoteEngines(listener: { x: number; z: number; yaw: number }, seconds: number, nowMs: number): RemoteEngineState[] {
    const engines: RemoteEngineState[] = []
    const add = (seat: Seat, car: { x: number; z: number; vx: number; vz: number }, vehicle: VehicleId, throttle: number) => {
      const gearbox = this.remoteGearboxes[seat]
      const top = vehicleRules(this.rules!, vehicle).maxSpeed
      gearbox.update(Math.hypot(car.vx, car.vz) / top, throttle, seconds)
      const dx = car.x - listener.x
      const dz = car.z - listener.z
      const distance = Math.hypot(dx, dz)
      const gain = Math.max(0, 1 - distance / REMOTE_ENGINE_RANGE) ** 2
      // 추적 카메라에서 차체의 +X 방향은 화면 왼쪽이다.
      const pan = distance > 0.5 ? -(dx * Math.cos(listener.yaw) - dz * Math.sin(listener.yaw)) / Math.max(8, distance) : 0
      engines.push({ seat, vehicle, rpm: gearbox.rpm, gain, pan })
    }
    if (this.mode === 'time-attack') {
      if (this.timeAttackCountdownMs > 0 || this.timeAttackPaused || this.timeAttackFinished) return engines
      for (const { seat, driver } of this.rivals) add(seat, driver.car, driver.vehicle, driver.input.throttle)
      return engines
    }
    if (this.state?.phase !== 'live') return engines
    for (const seat of SEATS) {
      const car = this.remote[seat]
      const seatState = this.state.seats[seat]
      if (seat === this.role || !seatState.playing || !seatState.connected || !car.hasPose || car.isStale(nowMs)) continue
      add(seat, car, car.vehicle, car.throttle)
    }
    return engines
  }

  private speedRatio(): number {
    const max = this.carRules?.maxSpeed ?? 46
    return Math.min(1, Math.abs(this.own.forward) / max)
  }

  private ownsLiveCar(): boolean {
    if (this.mode === 'time-attack') return this.timeAttackCountdownMs <= 0 && !this.timeAttackPaused && !this.timeAttackFinished
    const state = this.state
    if (!state || this.role === 'spectator' || state.phase !== 'live') return false
    const seat = state.seats[this.role]
    return seat.playing && !seat.finished
  }

  /** 달리고 있는 길의 id. 본선이거나 지름길이다. */
  private get ownPath(): string {
    return this.shortcutRun.active ?? this.track.id
  }

  /** 이번 걸음에 통과한 체크포인트. */
  private passedCheckpoints(): number[] {
    return this.shortcutRun.update(this.track, this.own.x, this.own.z, this.progress.cp)
  }

  private updateProgress(): void {
    if (this.progress.lap > this.track.laps) return
    for (const checkpoint of this.passedCheckpoints()) this.advanceOnlineCheckpoint(checkpoint)
  }

  private advanceOnlineCheckpoint(next: number): void {
    this.progress.cp = next
    this.urgent = true
    if (next !== 0) return
    this.progress.lap += 1
    if (this.progress.lap > 1) this.lapEnds[this.progress.lap - 2] = this.raceTimeMs
    if (this.progress.lap > this.track.laps) {
      this.audio.play('finish')
      this.audio.stopEngine()
      this.finalTime = this.raceTimeMs
      this.celebrate()
    } else {
      this.audio.play('lap')
    }
  }

  private updateWrongWay(seconds: number, preferredPathId: string): void {
    const surface = this.track.nearest(this.own.x, this.own.z, preferredPathId)
    const alongTrackSpeed = this.own.vx * surface.tx + this.own.vz * surface.tz
    this.wrongWayDetector.update(alongTrackSpeed, seconds)
    this.stuckDetector.update(Math.hypot(this.own.vx, this.own.vz), this.input.throttle, seconds)
  }

  /** 지금 자세를 아는 온라인 상대. */
  private onlineRivals(): DraftCar[] {
    const now = Date.now()
    return SEATS.filter(seat => seat !== this.role && this.state!.seats[seat].playing && this.remote[seat].hasPose && !this.remote[seat].isStale(now)).map(seat => this.remote[seat])
  }

  private stepTimeAttack(seconds: number): void {
    if (this.timeAttackFinished) {
      this.wrongWayDetector.reset()
      // 결승선을 넘는 순간을 느리게 보여 준다. 기록은 이미 확정된 뒤다.
      const slow = this.cinematic === 'finish' && !this.reducedMotion && this.finishSeconds < FINISH_SLOW_SECONDS
      this.stepAfterFinish(slow ? seconds * FINISH_SLOW_RATE : seconds)
      return
    }
    if (this.timeAttackPaused) {
      if (this.menuPaused) return
      const before = this.resumeCount
      this.resumeMs = Math.max(0, this.resumeMs - seconds * 1000)
      if (this.resumeCount > 0 && (this.resumeCount !== before || this.resumeMs + seconds * 1000 >= RESUME_MS)) this.audio.play('count')
      return
    }
    if (this.intro) {
      this.introMs += seconds * 1000
      if (this.introMs >= INTRO_MS) this.skipCinematic()
      return
    }
    this.wallCooldown = Math.max(0, this.wallCooldown - seconds)
    if (this.timeAttackCountdownMs > 0) {
      this.timeAttackLaunchTiming.observe(this.input.throttle > 0, this.timeAttackCountdownMs)
      this.timeAttackCountdownMs = Math.max(0, this.timeAttackCountdownMs - seconds * 1000)
      const count = Math.ceil(this.timeAttackCountdownMs / 1000)
      if (count > 0 && count !== this.lastCount) this.audio.play('count')
      this.lastCount = count
      if (this.timeAttackCountdownMs === 0) {
        if (this.timeAttackLaunchTiming.begin()) this.triggerLaunchBoost()
        else this.audio.play('go')
        this.recorder.record(0, this.own)
        this.recording?.step(0, () => this.replayFrames())
        for (const { driver } of this.rivals) driver.launch()
        this.audio.startEngine()
        this.hooks.timeAttackStart()
      }
      return
    }
    if (this.timeAttackLaunchTiming.advance(this.input.throttle > 0, seconds * 1000)) this.triggerLaunchBoost()
    const input = this.driveInput(seconds)
    this.own.draft = easeDraft(this.own.draft, slipstream(this.own, this.rivals.map(({ driver }) => driver.car)), seconds)
    const wall = this.own.step(seconds, input, this.track, this.carRules!, this.ownPath)
    this.settleJump()
    this.updateWrongWay(seconds, this.ownPath)
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.playImpact(Math.min(1, wall / 16))
      this.cam.addShake(Math.min(0.9, wall * CONFIG.look.wallShake))
    }
    this.timeAttackElapsedMs += seconds * 1000
    if (this.aiRace) this.stepRivals(seconds)
    else this.recorder.record(this.timeAttackElapsedMs, this.own)
    this.recording?.step(seconds, () => this.replayFrames())
    this.updateTimeAttackProgress()
    if (this.aiRace) this.refreshAiState()
  }

  /** 내가 완주한 뒤에도 남은 AI가 들어올 때까지 경주를 이어 간다. */
  private stepAfterFinish(seconds: number): void {
    const input = this.cruiseInput()
    this.own.step(seconds, input, this.track, this.carRules!, this.track.id)
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    this.timeAttackElapsedMs += seconds * 1000
    if (this.aiRace) {
      this.stepRivals(seconds)
      this.refreshAiState()
    }
    // 결승 장면까지만 남긴다. 그 뒤는 결과 화면이다.
    if (this.finishShown) this.recording?.close()
    else this.recording?.step(seconds, () => this.replayFrames())
  }

  private updateTimeAttackProgress(): void {
    if (this.timeAttackFinished) return
    for (const checkpoint of this.passedCheckpoints()) {
      this.advanceTimeAttackCheckpoint(checkpoint)
      if (this.timeAttackFinished) return
    }
  }

  private advanceTimeAttackCheckpoint(next: number): void {
    this.progress.cp = next
    this.urgent = true
    if (this.timeAttackStartCrossed) {
      const best = this.timeAttackBestSplits[this.timeAttackSplits.length]
      this.timeAttackSplits.push(Math.round(this.timeAttackElapsedMs))
      if (best !== undefined && next % SPLIT_STRIDE === 0) this.hooks.timeAttackSplit(Math.round(this.timeAttackElapsedMs) - best)
    }
    if (next !== 0) return
    if (!this.timeAttackStartCrossed) {
      this.timeAttackStartCrossed = true
      return
    }
    this.audio.play('lap')
    this.progress.lap += 1
    this.lapEnds[this.progress.lap - 1] = this.timeAttackElapsedMs
    if (this.progress.lap >= this.track.laps) {
      this.timeAttackFinished = true
      this.finalTime = this.timeAttackElapsedMs
      this.audio.play('finish')
      this.audio.stopEngine()
      this.celebrate()
      if (this.aiRace) {
        this.refreshAiState()
        this.hooks.aiRaceFinish()
        return
      }
      this.hooks.timeAttackFinish(this.finalTime, this.timeAttackSplits, this.lapTimesMs, this.recorder.finish(this.finalTime, this.own, this.localVehicle, this.paints[this.localVehicle] ?? null))
      return
    }
  }

  private triggerLaunchBoost(): void {
    this.own.activateLaunchBoost()
    this.hooks.launchBoost()
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.clear()
  }

  private placeAll(): void {
    for (const seat of SEATS) {
      const point = this.grid[seat]
      this.remote[seat].place(point.x, point.z, point.yaw)
      if (seat === this.role) this.own.place(point.x, point.z, point.yaw)
      const surface = this.track.nearest(point.x, point.z)
      this.views[seat].update(point.x, point.z, point.yaw, 0, 0, 0, 0, surface.y, surface.grade)
    }
    this.effects.clear()
    this.urgent = false
    this.steerVisual = 0
    this.steering.reset()
    this.gearbox.reset()
    for (const seat of SEATS) this.remoteGearboxes[seat].reset()
    this.lastSnapshotFrame = -1
  }

  private replaceView(seat: Seat, vehicle: VehicleId): void {
    const current = this.views[seat]
    if (!current || current.vehicleId === vehicle) return
    const position = current.root.position.clone()
    const rotation = current.root.rotation.clone()
    const visible = current.root.visible
    current.dispose()
    const next = new CarView(SEAT_COLORS[seat], vehicle, SEATS.indexOf(seat) + 1, this.chosenDriver(seat))
    this.applyPaint(seat, next)
    next.root.position.copy(position)
    next.root.rotation.copy(rotation)
    next.setVisible(visible)
    this.views[seat] = next
    this.world.scene.add(next.root)
    next.setEffectsScene(this.world.scene)
  }

  private rebuild(rules: Rules): void {
    const key = courseKey(rules.track)
    if (key === this.worldKey) {
      this.grid = gridFor(this.track)
      return
    }
    this.worldKey = key
    const previous = this.world
    this.track = new Track({ ...rules.track, version: 1 })
    this.corners = new CornerMap(this.track)
    this.world = new World(this.track, this.renderer.shadowMapSize, this.renderer.gl)
    for (const seat of SEATS) {
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
    this.confetti.setScene(this.world.scene)
    // 시작 직후에는 이전 씬의 셰이더를 아직 컴파일 중일 수 있어 끝난 뒤에 해제한다.
    void this.warmup.then(() => previous.dispose())
    this.grid = gridFor(this.track)
  }

  private countdownBeep(state: RoomState): void {
    const count = state.phase === 'countdown' ? Math.ceil(this.phaseSeconds()) : 0
    if (count > 0 && count !== this.lastCount) this.audio.play('count')
    this.lastCount = count
  }

  private onEvent(state: RoomState): void {
    const { kind, seat } = state.event
    if (kind === 'start') {
      this.audio.play('go')
      this.audio.startEngine()
      this.cam.snapTo(this.own)
    } else if (kind === 'lap' && seat === this.role) {
      this.audio.play('lap')
    } else if (kind === 'finish') {
      if (seat === this.role) this.audio.play('win')
    } else if (kind === 'race') {
      this.audio.stopEngine()
      if (this.role !== 'spectator') this.audio.play(state.winner === this.role ? 'win' : 'lose')
    }
    this.hooks.event(kind, state)
  }
}
