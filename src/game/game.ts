import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { SEATS, type CourseUpdate, type EventKind, type GridPoint, type RaceCollision, type Role, type RoomState, type Rules, type Seat, type Snapshot, type VehicleId, type Welcome } from '../net/protocol'
import type { RemoteEngineState } from '../engine/audio'
import { ChaseCamera } from './camera'
import { CarView, SEAT_COLORS } from './carView'
import { CONFIG } from './config'
import { CornerMap, type CornerPreview } from './cornerPreview'
import { Gearbox } from './gearbox'
import { IDLE_INPUT, OwnCar, type CarInput } from './localCar'
import { LaunchBoostTiming } from './launchBoostTiming'
import { angleDelta, RemoteCar } from './remoteCar'
import { SteeringRamp } from './steering'
import { WrongWayDetector } from './wrongWay'
import { DEFAULT_TRACK, Track, type TrackData, type TrackShortcut } from './track'
import { checkpointsForShortcut, ProgressReconciler } from './progression'
import { timeAttackMaxSpeed, type TimeAttackTrack } from './tracks'
import { World } from './world'
import { TrackEffects, type EffectCar } from './trackEffects'
import { VEHICLE_MODELS } from './vehicleModels'
import { readPaints, type VehiclePaints } from './paint'
import { DEFAULT_VEHICLE_ID, vehicleRules, type VehicleCarRules } from './vehicles'
import rulesJson from '../../shared/rules.json'

export type Mode = 'attract' | 'online' | 'time-attack'
export type GameHooks = {
  /** A new server event (race start, lap, finish, race end) for the HUD. */
  event(kind: EventKind, state: RoomState): void
  contact(round: number, target: Seat): void
  launchBoost(): void
  timeAttackStart(): void
  timeAttackFinish(totalMs: number, splits: number[], lapTimes: number[]): void
  /** 타임어택 구간 통과. 최고 기록과의 차이(ms)이며 음수면 앞선 것이다. */
  timeAttackSplit(deltaMs: number): void
}
/** The own car as `main.ts` publishes it. `urgent` asks for a pose now (a lap line or a wall). */
export type OwnPose = { round: number; x: number; z: number; vx: number; vz: number; yaw: number; lap: number; cp: number; steer: number; throttle: number; brake: number; drifting: boolean; boosting: boolean; vehicle: VehicleId; urgent: boolean }

/** Two staggered slots close to the start line, but outside the 14 m checkpoint trigger. */
const GRID_OFFSETS = [-16, -22, -28, -34]
const GRID_LANES = [3.6, -3.6, 7.2, -7.2]
const TIME_ATTACK_START_OFFSET = -5
/** A checkpoint counts when the car passes this close to its centre. */
const CHECKPOINT_REACH = 14
/** 구간 기록은 체크포인트 세 개마다(한 랩에 네 번) 보여 준다. */
const SPLIT_STRIDE = 3
/** 상대 차 엔진음이 들리는 거리(m). */
const REMOTE_ENGINE_RANGE = 70
function timeAttackRules(data: TimeAttackTrack): Rules {
  return {
    ...(rulesJson as Omit<Rules, 'track'>),
    car: { ...rulesJson.car, maxSpeed: timeAttackMaxSpeed(data) },
    track: {
      id: data.id, name: data.name, width: data.width, laps: data.laps,
      checkpoints: data.checkpoints, points: data.points, heights: data.heights,
    },
  }
}

/** 타임어택의 하버 코스와 온라인 코스는 id가 같으므로 실제 선형까지 넣어 구분한다. */
const courseKey = (data: Pick<TrackData, 'id' | 'width' | 'laps' | 'checkpoints' | 'points' | 'heights'>, shortcuts?: TrackData['shortcuts']): string =>
  JSON.stringify([data.id, data.width, data.laps, data.checkpoints, data.points, data.heights ?? null, shortcuts ?? null])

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
  private readonly remote = {} as Record<Seat, RemoteCar>
  private readonly views = {} as Record<Seat, CarView>
  private readonly hudMapCache: { track: Track; localSeat: Seat | null; players: Record<Seat, { x: number; z: number; yaw: number } | null> } = {
    track: null as unknown as Track, localSeat: null, players: { p1: null, p2: null, p3: null, p4: null },
  }
  private localVehicle: VehicleId
  private paints: VehiclePaints = readPaints()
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
  private lastSnapshotFrame = -1
  private time = 0
  private timeAttackCountdownMs = 0
  private readonly onlineLaunchTiming = new LaunchBoostTiming()
  private readonly timeAttackLaunchTiming = new LaunchBoostTiming()
  private timeAttackElapsedMs = 0
  private timeAttackStartCrossed = false
  private activeTimeAttackShortcut: string | null = null
  /** 지금 지름길에서 입구부터 달려온 거리(m). */
  private timeAttackShortcutS = 0
  private timeAttackBestTotal = 0
  private timeAttackBestSplits: readonly number[] = []
  private timeAttackSplits: number[] = []
  private timeAttackPaused = false
  private timeAttackFinished = false

  constructor(private readonly renderer: Renderer, private readonly audio: Audio, private readonly hooks: GameHooks, initialVehicle: VehicleId = DEFAULT_VEHICLE_ID) {
    this.localVehicle = initialVehicle
    this.track = new Track(DEFAULT_TRACK)
    this.corners = new CornerMap(this.track)
    this.world = new World(this.track, renderer.shadowMapSize, renderer.gl)
    this.grid = gridFor(this.track)
    for (const seat of SEATS) {
      this.remote[seat] = new RemoteCar()
      this.remoteGearboxes[seat] = new Gearbox()
      this.views[seat] = new CarView(SEAT_COLORS[seat], seat === 'p1' ? initialVehicle : DEFAULT_VEHICLE_ID, SEATS.indexOf(seat) + 1)
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
    this.effects = new TrackEffects(renderer.particleLimit)
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
    this.placeAll()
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
      else if (seat === localSeat) this.hudMapCache.players[seat] = this.own
      else {
        const state = this.state?.seats[seat]
        this.hudMapCache.players[seat] = state && (state.connected || state.playing) && !this.remote[seat].isStale(Date.now()) ? this.remote[seat] : null
      }
    }
    return this.hudMapCache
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
    if (this.role === 'spectator' || !this.state) return 0
    return this.state.seats[this.role].place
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
  get boosting(): boolean { return this.own.boostRemaining > 0 }
  get wrongWay(): boolean { return this.wrongWayDetector.active }
  get gear(): number { return this.gearbox.gear }
  /** 0~1. 계기판의 회전수 표시용. */
  get rpm(): number { return this.gearbox.rpm }
  /** 지금 차의 최고 속도(km/h). 속도계 눈금의 끝이다. */
  get topSpeedKmh(): number { return (this.carRules?.maxSpeed ?? 46) * 3.6 }

  /** 앞에 있는 다음 코너. 달리는 중이고 주 코스에 있을 때만 알려 준다. */
  get nextCorner(): CornerPreview | null {
    if (!this.ownsLiveCar() || this.wrongWay || this.own.forward < 8) return null
    const surface = this.track.nearest(this.own.x, this.own.z, this.activeTimeAttackShortcut ?? this.track.id)
    if (surface.pathId !== this.track.id) return null
    // 약 2초 앞을 본다. 느릴 때도 코너를 읽을 만큼은 앞을 본다.
    return this.corners.ahead(surface.pathS, Math.max(45, this.own.forward * 2))
  }

  setVehicle(vehicle: VehicleId): void {
    this.localVehicle = vehicle
    this.refreshCarRules()
    this.replaceView(this.ownSeat ?? 'p1', vehicle)
  }

  setPaints(paints: VehiclePaints): void {
    this.paints = paints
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

  private applyPaint(seat: Seat, view: CarView): void {
    const chosen = this.chosenPaint(seat, view.vehicleId)
    view.setColor(chosen ?? SEAT_COLORS[seat], chosen !== null)
    view.setMarker(this.mode === 'online' && seat !== this.ownSeat ? SEAT_COLORS[seat] : null)
    view.setName(this.mode === 'online' && seat !== this.ownSeat ? this.names[seat] : null)
  }

  private refreshPaint(): void {
    for (const seat of SEATS) this.applyPaint(seat, this.views[seat])
  }

  private clearRemotePaints(): void {
    for (const seat of SEATS) {
      this.remotePaints[seat] = null
      this.names[seat] = null
    }
    this.refreshPaint()
  }

  startTimeAttack(trackData: TimeAttackTrack, bestTotalMs: number, bestSplits: readonly number[] = []): void {
    this.mode = 'time-attack'
    this.role = 'p1'
    this.replaceView('p1', this.localVehicle)
    for (const seat of SEATS) if (seat !== 'p1') this.replaceView(seat, DEFAULT_VEHICLE_ID)
    this.clearRemotePaints()
    this.state = null
    this.rules = timeAttackRules(trackData)
    this.refreshCarRules()
    this.rebuild(this.rules, trackData.shortcuts)
    this.grid = { ...this.grid, p1: this.track.pointAt(TIME_ATTACK_START_OFFSET, 0) }
    this.round = 0
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.timeAttackCountdownMs = this.rules.countdown_ms
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.arm()
    this.timeAttackElapsedMs = 0
    this.timeAttackStartCrossed = false
    this.activeTimeAttackShortcut = null
    this.timeAttackShortcutS = 0
    this.wrongWayDetector.reset()
    this.timeAttackBestTotal = bestTotalMs
    this.timeAttackBestSplits = bestSplits
    this.timeAttackSplits = []
    this.timeAttackPaused = false
    this.timeAttackFinished = false
    this.finalTime = 0
    this.lapEnds = []
    this.placeAll()
    this.cam.snapTo({ ...this.grid.p1, y: this.track.nearest(this.grid.p1.x, this.grid.p1.z).y })
  }

  setTimeAttackBestTotal(bestTotalMs: number): void { this.timeAttackBestTotal = bestTotalMs }

  setTimeAttackPaused(paused: boolean): void { this.timeAttackPaused = paused }

  welcome(message: Welcome): void {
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
      this.raceStartedAt = 0
      this.raceElapsed = 0
      this.finalTime = 0
      this.lapEnds = []
      this.lastSnapshotFrame = -1
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
    if (state.phase === 'waiting' && previous && previous.phase !== 'waiting') {
      // 대기실에서는 모두 출발선에 서 있는 모습을 보여 준다.
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
    for (const seat of SEATS) {
      this.remotePaints[seat] = state.seats[seat].paint ?? null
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
    return { round: this.state!.round, x, z, vx, vz, yaw, lap: this.progress.lap, cp: this.progress.cp, steer: this.input.steer, throttle: this.input.throttle, brake: this.input.brake, drifting: this.own.drifting, boosting: this.own.boostRemaining > 0, vehicle: this.localVehicle, urgent: this.urgent }
  }

  posted(): void {
    this.urgent = false
  }

  /** Back to the title orbit; the connection is already closed by the caller. */
  leave(): void {
    this.mode = 'attract'
    this.role = 'spectator'
    this.replaceView('p1', this.localVehicle)
    for (const seat of SEATS) if (seat !== 'p1') this.replaceView(seat, DEFAULT_VEHICLE_ID)
    this.clearRemotePaints()
    this.state = null
    this.rules = null
    this.refreshCarRules()
    this.timeAttackPaused = false
    this.timeAttackCountdownMs = 0
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.clear()
    this.timeAttackFinished = false
    this.wrongWayDetector.reset()
    this.activeTimeAttackShortcut = null
    this.timeAttackShortcutS = 0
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
    const preferredPathId = this.mode === 'time-attack' ? this.activeTimeAttackShortcut ?? this.track.id : this.track.id
    this.own.reset(this.track, preferredPathId)
    this.wrongWayDetector.reset()
    this.urgent = true
    this.cam.snapTo({ ...this.own, y: this.track.nearest(this.own.x, this.own.z, preferredPathId).y })
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
    this.world.setQuality(this.renderer.shadowMapSize)
    this.effects.dispose()
    this.effects = new TrackEffects(this.renderer.particleLimit)
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
  }

  step(seconds: number): void {
    this.own.capture()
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
    const input = racing ? this.driveInput(seconds) : IDLE_INPUT
    const stepDt = this.hitStopSeconds > 0 ? 0 : seconds
    this.hitStopSeconds = Math.max(0, this.hitStopSeconds - seconds)
    const wall = stepDt > 0 ? this.own.step(stepDt, input, this.track, this.carRules!, this.track.id) : 0
    if (racing) this.updateWrongWay(stepDt, this.track.id)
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
    let boostView = 0
    const state = this.state
    const timeAttack = this.mode === 'time-attack'
    if (this.mode === 'attract' || (!timeAttack && !state)) {
      // Orbit the grid rather than the gantry, so the title logo sits over the track, not a beam.
      this.cam.orbit(frameSeconds, this.track.pointAt(-40, 0))
      this.world.updateOverpassOcclusion(this.cam.camera, null, false)
      for (const seat of SEATS) {
        const point = this.grid[seat]
        this.views[seat].setVisible(true)
        const surface = this.track.nearest(point.x, point.z)
        this.views[seat].update(point.x, point.z, point.yaw, 0, 0, 0, frameSeconds, surface.y, surface.grade)
      }
      this.world.updateSun(this.world.start.x, this.world.start.z)
      this.audio.setEngine(0, 0)
      this.audio.setRemoteEngines([])
      this.audio.setDrift(0)
      this.audio.setBoost(false)
    } else {
      const now = Date.now()
      const ownPose = this.own.renderPose(alpha)
      const preferredOwnPath = timeAttack ? this.activeTimeAttackShortcut ?? this.track.id : this.track.id
      for (const seat of SEATS) {
        const seatState = state?.seats[seat]
        const remoteAlive = seat === this.role || !this.remote[seat].isStale(now)
        const shown = timeAttack ? seat === 'p1' : !!seatState && seatState.connected && remoteAlive && (seatState.playing || state!.phase === 'countdown' || state!.phase === 'waiting')
        this.views[seat].setVisible(shown)
        if (!shown) continue
        if (seat === this.role) {
          const surface = this.track.nearest(ownPose.x, ownPose.z, preferredOwnPath)
          this.views[seat].update(ownPose.x, ownPose.z, ownPose.yaw, this.own.vx, this.own.vz, this.steerVisual, frameSeconds, surface.y, surface.grade, this.own.boostRemaining > 0, this.input.brake > 0 || this.input.handbrake || this.input.brakeLightOverride === true)
          const live = this.ownsLiveCar()
          this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: ownPose.x, y: surface.y, z: ownPose.z, yaw: ownPose.yaw, vx: this.own.vx, vz: this.own.vz, drift: this.own.driftStrength, brake: live ? this.input.brake : 0, throttle: live ? this.input.throttle : 0, surface })
        } else {
          this.remote[seat].update(now, frameSeconds)
          const car = this.remote[seat]
          const surface = this.track.nearest(car.x, car.z)
          this.views[seat].update(car.x, car.z, car.yaw, car.vx, car.vz, car.steer, frameSeconds, surface.y, surface.grade, car.boosting, car.brake > 0)
          this.effectCars.push({ key: seat, spec: VEHICLE_MODELS[this.views[seat].vehicleId], x: car.x, y: surface.y, z: car.z, yaw: car.yaw, vx: car.vx, vz: car.vz, drift: car.driftStrength, brake: car.brake, throttle: car.throttle, surface })
        }
      }
      const focusSeat = SEATS.find(seat => state?.seats[seat].connected && state.seats[seat].playing) ?? 'p1'
      const focus = this.role === 'spectator' ? this.remote[focusSeat] : ownPose
      const focusY = this.track.nearest(focus.x, focus.z, this.role === 'spectator' ? this.track.id : preferredOwnPath).y
      this.cam.follow({ x: focus.x, z: focus.z, y: focusY, yaw: focus.yaw, lateral: this.role === 'spectator' ? 0 : this.own.lateral }, this.speedRatio(), frameSeconds, this.reducedMotion, this.role === 'spectator' ? 0 : this.own.driftCharge, this.role !== 'spectator' && this.own.boostRemaining > 0)
      if (this.role !== 'spectator' && !this.reducedMotion) boostView = this.own.boostRemaining > 0 ? 1 : Math.max(0, (this.speedRatio() - 0.8) / 0.2) * 0.3
      this.world.updateOverpassOcclusion(this.cam.camera, preferredOwnPath)
      this.world.updateSun(focus.x, focus.z, focus.yaw)
      const throttle = this.ownsLiveCar() ? this.input.throttle : 0
      this.gearbox.update(this.speedRatio(), throttle, frameSeconds)
      this.audio.setEngine(this.gearbox.rpm, throttle, this.gearbox.shifting)
      this.audio.setMusicDrive(timeAttack ? this.timeAttackCountdownMs <= 0 && !this.timeAttackFinished : state?.phase === 'live')
      this.audio.setRemoteEngines(timeAttack ? [] : this.remoteEngines(focus, frameSeconds, now))
      const speed = Math.abs(this.own.forward)
      const slipAngle = Math.atan2(Math.abs(this.own.lateral), Math.max(1, speed))
      const slipIntensity = speed > 3 ? Math.min(1, Math.max(0, (slipAngle - 0.07) / 0.65)) : 0
      const brakeIntensity = this.input.brake * Math.min(1, speed / 18) * 0.55
      const skidIntensity = this.role === 'spectator' ? 0 : Math.max(this.own.driftStrength, slipIntensity, brakeIntensity)
      this.audio.setDrift(skidIntensity)
      this.audio.setBoost(this.role !== 'spectator' && this.own.boostRemaining > 0)
      if (state) this.countdownBeep(state)
    }
    this.effects.update(frameSeconds, this.effectCars, boostView > 0 ? { vx: this.own.vx, vz: this.own.vz, level: boostView } : null, this.cam.camera)
    // 화면 가장자리 흐림은 부스터를 켜고 끌 때 서서히 바뀐다.
    this.boostView += ((boostView >= 1 ? 1 : 0) - this.boostView) * (1 - Math.exp(-frameSeconds * 6))
    this.world.scene.userData.boost = this.boostView
    this.world.scene.userData.motion = { enabled: !this.reducedMotion && this.mode !== 'attract', movers: SEATS.map(seat => this.views[seat].root) }
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  private refreshCarRules(): void {
    this.carRules = this.rules ? vehicleRules(this.rules, this.localVehicle) : null
    this.audio.setVehicle(this.localVehicle)
  }

  private driveInput(seconds: number): CarInput {
    return { ...this.input, steer: this.steering.advance(this.input.steer, this.input.digitalSteer === true, seconds) }
  }

  /** 달리는 상대 차의 엔진음. 듣는 쪽 차를 기준으로 방향과 거리를 정한다. */
  private remoteEngines(listener: { x: number; z: number; yaw: number }, seconds: number, nowMs: number): RemoteEngineState[] {
    const engines: RemoteEngineState[] = []
    if (this.state?.phase !== 'live') return engines
    for (const seat of SEATS) {
      const car = this.remote[seat]
      const seatState = this.state.seats[seat]
      if (seat === this.role || !seatState.playing || !seatState.connected || !car.hasPose || car.isStale(nowMs)) continue
      const gearbox = this.remoteGearboxes[seat]
      const top = vehicleRules(this.rules!, car.vehicle).maxSpeed
      gearbox.update(Math.hypot(car.vx, car.vz) / top, car.throttle, seconds)
      const dx = car.x - listener.x
      const dz = car.z - listener.z
      const distance = Math.hypot(dx, dz)
      const gain = Math.max(0, 1 - distance / REMOTE_ENGINE_RANGE) ** 2
      // 추적 카메라에서 차체의 +X 방향은 화면 왼쪽이다.
      const pan = distance > 0.5 ? -(dx * Math.cos(listener.yaw) - dz * Math.sin(listener.yaw)) / Math.max(8, distance) : 0
      engines.push({ seat, vehicle: car.vehicle, rpm: gearbox.rpm, gain, pan })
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

  private updateProgress(): void {
    if (this.progress.lap > this.track.laps) return
    const next = (this.progress.cp + 1) % this.track.checkpoints
    if (this.track.distanceToCheckpoint(this.own.x, this.own.z, next) > CHECKPOINT_REACH) return
    this.progress.cp = next
    this.urgent = true
    if (next !== 0) return
    this.progress.lap += 1
    if (this.progress.lap > 1) this.lapEnds[this.progress.lap - 2] = this.raceTimeMs
    if (this.progress.lap > this.track.laps) {
      this.audio.play('finish')
      this.audio.stopEngine()
      this.finalTime = this.raceTimeMs
    } else {
      this.audio.play('lap')
    }
  }

  private updateWrongWay(seconds: number, preferredPathId: string): void {
    const surface = this.track.nearest(this.own.x, this.own.z, preferredPathId)
    const alongTrackSpeed = this.own.vx * surface.tx + this.own.vz * surface.tz
    this.wrongWayDetector.update(alongTrackSpeed, seconds)
  }

  private stepTimeAttack(seconds: number): void {
    if (this.timeAttackFinished) {
      this.wrongWayDetector.reset()
      return
    }
    if (this.timeAttackPaused) return
    this.wallCooldown = Math.max(0, this.wallCooldown - seconds)
    if (this.timeAttackCountdownMs > 0) {
      this.timeAttackLaunchTiming.observe(this.input.throttle > 0, this.timeAttackCountdownMs)
      this.timeAttackCountdownMs = Math.max(0, this.timeAttackCountdownMs - seconds * 1000)
      if (this.timeAttackCountdownMs === 0) {
        if (this.timeAttackLaunchTiming.begin()) this.triggerLaunchBoost()
        this.audio.startEngine()
        this.hooks.timeAttackStart()
      }
      return
    }
    if (this.timeAttackLaunchTiming.advance(this.input.throttle > 0, seconds * 1000)) this.triggerLaunchBoost()
    const input = this.driveInput(seconds)
    const wall = this.own.step(seconds, input, this.track, this.carRules!, this.activeTimeAttackShortcut ?? this.track.id)
    this.updateWrongWay(seconds, this.activeTimeAttackShortcut ?? this.track.id)
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.playImpact(Math.min(1, wall / 16))
      this.cam.addShake(Math.min(0.9, wall * CONFIG.look.wallShake))
    }
    this.timeAttackElapsedMs += seconds * 1000
    this.updateTimeAttackProgress()
  }

  private updateTimeAttackProgress(): void {
    if (this.timeAttackFinished) return
    const surface = this.track.nearest(this.own.x, this.own.z, this.activeTimeAttackShortcut ?? this.track.id)
    const shortcut = this.track.shortcuts.find(route => route.id === surface.pathId)
    this.activeTimeAttackShortcut = shortcut?.id ?? null
    if (shortcut) {
      // 입구부터 이어서 달린 거리만 센다. 출구로 거꾸로 들어오면 올라가지 않는다.
      if (surface.pathS <= this.timeAttackShortcutS + 25) this.timeAttackShortcutS = Math.max(this.timeAttackShortcutS, surface.pathS)
      if (shortcut.fromCheckpoint === this.progress.cp && this.timeAttackShortcutS >= shortcut.length - CHECKPOINT_REACH) this.creditShortcut(shortcut)
      // 지름길 옆을 지나는 본선 체크포인트는 지름길 위에서 통과한 것으로 보지 않는다.
      return
    }
    // 합류 구간에서 끝까지 가지 않고 본선으로 넘어와도 지름길을 지나온 것으로 본다.
    const travelled = this.track.shortcuts.find(route => route.fromCheckpoint === this.progress.cp && this.timeAttackShortcutS > route.length * 0.6)
    this.timeAttackShortcutS = 0
    if (travelled) {
      this.creditShortcut(travelled)
      return
    }

    const next = (this.progress.cp + 1) % this.track.checkpoints
    if (this.track.distanceToCheckpoint(this.own.x, this.own.z, next) > CHECKPOINT_REACH) return
    this.advanceTimeAttackCheckpoint(next)
  }

  private creditShortcut(shortcut: TrackShortcut): void {
    for (const checkpoint of checkpointsForShortcut(shortcut.fromCheckpoint, shortcut.toCheckpoint, this.track.checkpoints)) {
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
      this.hooks.timeAttackFinish(this.finalTime, this.timeAttackSplits, this.lapTimesMs)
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
    const next = new CarView(SEAT_COLORS[seat], vehicle, SEATS.indexOf(seat) + 1)
    this.applyPaint(seat, next)
    next.root.position.copy(position)
    next.root.rotation.copy(rotation)
    next.setVisible(visible)
    this.views[seat] = next
    this.world.scene.add(next.root)
    next.setEffectsScene(this.world.scene)
  }

  private rebuild(rules: Rules, shortcuts?: TrackData['shortcuts']): void {
    const key = courseKey(rules.track, shortcuts)
    if (key === this.worldKey) {
      this.grid = gridFor(this.track)
      return
    }
    this.worldKey = key
    const previous = this.world
    this.track = new Track({ ...rules.track, version: 1, shortcuts })
    this.corners = new CornerMap(this.track)
    this.world = new World(this.track, this.renderer.shadowMapSize, this.renderer.gl)
    for (const seat of SEATS) {
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
    this.effects.setWorld(this.world.scene, this.track, this.world.dust)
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
