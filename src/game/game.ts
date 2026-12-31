import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { SEATS, type EventKind, type GridPoint, type RaceCollision, type Role, type RoomState, type Rules, type Seat, type Snapshot, type VehicleId, type Welcome } from '../net/protocol'
import { ChaseCamera } from './camera'
import { CarView, SEAT_COLORS } from './carView'
import { CONFIG } from './config'
import { IDLE_INPUT, OwnCar, type CarInput } from './localCar'
import { LaunchBoostTiming } from './launchBoostTiming'
import { angleDelta, RemoteCar } from './remoteCar'
import { WrongWayDetector } from './wrongWay'
import { DEFAULT_TRACK, Track, type TrackData } from './track'
import { checkpointsForShortcut, ProgressReconciler } from './progression'
import { timeAttackMaxSpeed, type TimeAttackTrack } from './tracks'
import { World } from './world'
import { DEFAULT_VEHICLE_ID } from './vehicles'
import rulesJson from '../../shared/rules.json'

export type Mode = 'attract' | 'online' | 'time-attack'
export type GameHooks = {
  /** A new server event (race start, lap, finish, race end) for the HUD. */
  event(kind: EventKind, state: RoomState): void
  contact(round: number, target: Seat): void
  launchBoost(): void
  timeAttackStart(): void
  timeAttackFinish(totalMs: number): void
}
/** The own car as `main.ts` publishes it. `urgent` asks for a pose now (a lap line or a wall). */
export type OwnPose = { round: number; x: number; z: number; vx: number; vz: number; yaw: number; lap: number; cp: number; steer: number; throttle: number; brake: number; drifting: boolean; boosting: boolean; vehicle: VehicleId; urgent: boolean }

/** Two staggered slots close to the start line, but outside the 14 m checkpoint trigger. */
const GRID_OFFSETS = [-16, -22, -28, -34]
const GRID_LANES = [3.6, -3.6, 7.2, -7.2]
const TIME_ATTACK_START_OFFSET = -5
/** A checkpoint counts when the car passes this close to its centre. */
const CHECKPOINT_REACH = 14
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

export function gridFor(track: Track): Record<Seat, GridPoint> {
  return {
    p1: track.pointAt(GRID_OFFSETS[0], GRID_LANES[0]),
    p2: track.pointAt(GRID_OFFSETS[1], GRID_LANES[1]),
    p3: track.pointAt(GRID_OFFSETS[2], GRID_LANES[2]),
    p4: track.pointAt(GRID_OFFSETS[3], GRID_LANES[3]),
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
  private track: Track
  private world: World
  /** 지금 월드를 만든 코스 데이터. 같은 코스를 다시 시작하면 월드를 재사용한다. */
  private worldKey = ''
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
  private grid: Record<Seat, GridPoint>
  private progress = { lap: 0, cp: 0 }
  private readonly progressReconciler = new ProgressReconciler()
  private input: CarInput = { ...IDLE_INPUT }
  private steerVisual = 0
  private lastEventSeq = -1
  private round = -1
  private phaseEndsAt = 0
  private raceStartedAt = 0
  private raceElapsed = 0
  private finalTime = 0
  private urgent = false
  private lastCount = 0
  private wallCooldown = 0
  private readonly contactCooldown: Record<Seat, number> = { p1: 0, p2: 0, p3: 0, p4: 0 }
  private readonly collisionIds = new Set<string>()
  private hitStopSeconds = 0
  private lastSnapshotFrame = -1
  private time = 0
  private timeAttackCountdownMs = 0
  private readonly onlineLaunchTiming = new LaunchBoostTiming()
  private readonly timeAttackLaunchTiming = new LaunchBoostTiming()
  private timeAttackElapsedMs = 0
  private timeAttackStartCrossed = false
  private activeTimeAttackShortcut: string | null = null
  private timeAttackBestTotal = 0
  private timeAttackPaused = false
  private timeAttackFinished = false

  constructor(private readonly renderer: Renderer, private readonly audio: Audio, private readonly hooks: GameHooks, initialVehicle: VehicleId = DEFAULT_VEHICLE_ID) {
    this.localVehicle = initialVehicle
    this.track = new Track(DEFAULT_TRACK)
    this.world = new World(this.track, renderer.shadowMapSize, renderer.gl)
    this.grid = gridFor(this.track)
    for (const seat of SEATS) {
      this.remote[seat] = new RemoteCar()
      this.views[seat] = new CarView(SEAT_COLORS[seat], seat === 'p1' ? initialVehicle : DEFAULT_VEHICLE_ID, renderer.particleLimit)
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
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

  setVehicle(vehicle: VehicleId): void {
    this.localVehicle = vehicle
    const seat = this.mode === 'online' && this.role !== 'spectator' ? this.role : 'p1'
    this.replaceView(seat, vehicle)
  }

  startTimeAttack(trackData: TimeAttackTrack, bestTotalMs: number): void {
    this.mode = 'time-attack'
    this.role = 'p1'
    this.replaceView('p1', this.localVehicle)
    for (const seat of SEATS) if (seat !== 'p1') this.replaceView(seat, DEFAULT_VEHICLE_ID)
    this.state = null
    this.rules = timeAttackRules(trackData)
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
    this.wrongWayDetector.reset()
    this.timeAttackBestTotal = bestTotalMs
    this.timeAttackPaused = false
    this.timeAttackFinished = false
    this.finalTime = 0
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
    this.state = null
    this.rules = message.rules
    this.lastEventSeq = -1
    this.round = message.round
    this.finalTime = 0
    this.lastSnapshotFrame = -1
    // A reconnect keeps the laps the server already validated for this seat.
    this.progress = { lap: message.progress.lap, cp: message.progress.cp }
    this.progressReconciler.reset()
    if (message.rules.track.id !== this.track.id || message.rules.track.laps !== this.track.laps || message.rules.track.width !== this.track.width) this.rebuild(message.rules)
    this.grid = message.grid
    this.placeAll()
    if (message.resumed && message.resume_pose && this.role !== 'spectator') {
      const pose = message.resume_pose
      this.own.place(pose.x, pose.z, pose.yaw)
      this.own.vx = pose.vx; this.own.vz = pose.vz
      this.own.forward = pose.vx * Math.sin(pose.yaw) + pose.vz * Math.cos(pose.yaw)
      this.own.lateral = pose.vx * Math.cos(pose.yaw) - pose.vz * Math.sin(pose.yaw)
      this.localVehicle = pose.vehicle
      this.steerVisual = pose.steer
      this.replaceView(this.role, pose.vehicle)
      this.cam.snapTo({ x: pose.x, z: pose.z, yaw: pose.yaw, y: this.track.nearest(pose.x, pose.z).y })
    } else {
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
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
      this.lastSnapshotFrame = -1
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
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
    const rightX = Math.cos(source.yaw)
    const rightZ = -Math.sin(source.yaw)
    const pan = distance > 0.01 ? Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / distance)) : 0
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
    this.state = null
    this.rules = null
    this.timeAttackPaused = false
    this.timeAttackCountdownMs = 0
    this.onlineLaunchTiming.clear()
    this.timeAttackLaunchTiming.clear()
    this.timeAttackFinished = false
    this.wrongWayDetector.reset()
    this.activeTimeAttackShortcut = null
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.finalTime = 0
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
    for (const seat of SEATS) this.views[seat].setParticleLimit(this.renderer.particleLimit)
  }

  step(seconds: number): void {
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
    const input = racing ? this.input : IDLE_INPUT
    const stepDt = this.hitStopSeconds > 0 ? 0 : seconds
    this.hitStopSeconds = Math.max(0, this.hitStopSeconds - seconds)
    const wall = stepDt > 0 ? this.own.step(stepDt, input, this.track, this.rules!.car, this.track.id) : 0
    if (racing) this.updateWrongWay(stepDt, this.track.id)
    else this.wrongWayDetector.reset()
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.play('wall')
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

  render(frameSeconds: number): void {
    this.time += frameSeconds
    for (const view of Object.values(this.views)) view.advanceEffects(frameSeconds)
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
        this.views[seat].update(point.x, point.z, point.yaw, 0, 0, 0, frameSeconds, 0, surface.y, surface.grade)
      }
      this.world.updateSun(this.world.start.x, this.world.start.z)
      this.audio.setEngine(0, 0)
      this.audio.setDrift(0)
      this.audio.setBoost(false)
    } else {
      const now = Date.now()
      const preferredOwnPath = timeAttack ? this.activeTimeAttackShortcut ?? this.track.id : this.track.id
      for (const seat of SEATS) {
        const seatState = state?.seats[seat]
        const remoteAlive = seat === this.role || !this.remote[seat].isStale(now)
        const shown = timeAttack ? seat === 'p1' : !!seatState && seatState.connected && remoteAlive && (seatState.playing || state!.phase === 'countdown')
        this.views[seat].setVisible(shown)
        if (!shown) continue
        if (seat === this.role) {
          const surface = this.track.nearest(this.own.x, this.own.z, preferredOwnPath)
          this.views[seat].update(this.own.x, this.own.z, this.own.yaw, this.own.vx, this.own.vz, this.steerVisual, frameSeconds, this.own.driftStrength, surface.y, surface.grade, this.own.boostRemaining > 0, this.input.brake > 0 || this.input.handbrake || this.input.brakeLightOverride === true)
        } else {
          this.remote[seat].update(now, frameSeconds)
          const car = this.remote[seat]
          const surface = this.track.nearest(car.x, car.z)
          this.views[seat].update(car.x, car.z, car.yaw, car.vx, car.vz, car.steer, frameSeconds, car.driftStrength, surface.y, surface.grade, car.boosting, car.brake > 0)
        }
      }
      const focusSeat = SEATS.find(seat => state?.seats[seat].connected && state.seats[seat].playing) ?? 'p1'
      const focus = this.role === 'spectator' ? this.remote[focusSeat] : this.own
      const focusY = this.track.nearest(focus.x, focus.z, this.role === 'spectator' ? this.track.id : preferredOwnPath).y
      this.cam.follow({ x: focus.x, z: focus.z, y: focusY, yaw: focus.yaw, lateral: 'lateral' in focus ? focus.lateral : 0 }, this.speedRatio(), frameSeconds, this.reducedMotion, this.role === 'spectator' ? 0 : this.own.driftCharge, this.role !== 'spectator' && this.own.boostRemaining > 0)
      this.world.updateOverpassOcclusion(this.cam.camera, preferredOwnPath)
      this.world.updateSun(this.own.x, this.own.z)
      this.audio.setEngine(this.speedRatio(), this.input.throttle)
      const speed = Math.abs(this.own.forward)
      const slipAngle = Math.atan2(Math.abs(this.own.lateral), Math.max(1, speed))
      const slipIntensity = speed > 3 ? Math.min(1, Math.max(0, (slipAngle - 0.07) / 0.65)) : 0
      const brakeIntensity = this.input.brake * Math.min(1, speed / 18) * 0.55
      const skidIntensity = this.role === 'spectator' ? 0 : Math.max(this.own.driftStrength, slipIntensity, brakeIntensity)
      this.audio.setDrift(skidIntensity)
      this.audio.setBoost(this.role !== 'spectator' && this.own.boostRemaining > 0)
      if (state) this.countdownBeep(state)
    }
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  private speedRatio(): number {
    const max = this.rules?.car.maxSpeed ?? 46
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
    const wall = this.own.step(seconds, this.input, this.track, this.rules!.car, this.activeTimeAttackShortcut ?? this.track.id)
    this.updateWrongWay(seconds, this.activeTimeAttackShortcut ?? this.track.id)
    this.steerVisual += (this.input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.play('wall')
      this.cam.addShake(Math.min(0.9, wall * CONFIG.look.wallShake))
    }
    this.timeAttackElapsedMs += seconds * 1000
    this.updateTimeAttackProgress()
  }

  private updateTimeAttackProgress(): void {
    if (this.timeAttackFinished) return
    const shortcut = this.track.shortcuts.find(route => route.fromCheckpoint === this.progress.cp)
    if (shortcut) {
      if (this.track.nearest(this.own.x, this.own.z, this.activeTimeAttackShortcut ?? this.track.id).pathId === shortcut.id) this.activeTimeAttackShortcut = shortcut.id
      if (this.activeTimeAttackShortcut === shortcut.id
        && Math.hypot(this.own.x - shortcut.samples[shortcut.samples.length - 1].x, this.own.z - shortcut.samples[shortcut.samples.length - 1].z) <= CHECKPOINT_REACH) {
        for (const checkpoint of checkpointsForShortcut(shortcut.fromCheckpoint, shortcut.toCheckpoint, this.track.checkpoints)) {
          this.advanceTimeAttackCheckpoint(checkpoint)
          if (this.timeAttackFinished) return
        }
        this.activeTimeAttackShortcut = null
        return
      }
    } else {
      this.activeTimeAttackShortcut = null
    }

    const next = (this.progress.cp + 1) % this.track.checkpoints
    if (this.track.distanceToCheckpoint(this.own.x, this.own.z, next) > CHECKPOINT_REACH) return
    this.activeTimeAttackShortcut = null
    this.advanceTimeAttackCheckpoint(next)
  }

  private advanceTimeAttackCheckpoint(next: number): void {
    this.progress.cp = next
    this.urgent = true
    if (next !== 0) return
    if (!this.timeAttackStartCrossed) {
      this.timeAttackStartCrossed = true
      return
    }
    this.audio.play('lap')
    this.progress.lap += 1
    if (this.progress.lap >= this.track.laps) {
      this.timeAttackFinished = true
      this.finalTime = this.timeAttackElapsedMs
      this.audio.play('finish')
      this.audio.stopEngine()
      this.hooks.timeAttackFinish(this.finalTime)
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
      this.views[seat].update(point.x, point.z, point.yaw, 0, 0, 0, 0, 0, surface.y, surface.grade)
    }
    this.urgent = false
    this.steerVisual = 0
    this.lastSnapshotFrame = -1
  }

  private replaceView(seat: Seat, vehicle: VehicleId): void {
    const current = this.views[seat]
    if (!current || current.vehicleId === vehicle) return
    const position = current.root.position.clone()
    const rotation = current.root.rotation.clone()
    const visible = current.root.visible
    current.dispose()
    const next = new CarView(SEAT_COLORS[seat], vehicle, this.renderer.particleLimit)
    next.root.position.copy(position)
    next.root.rotation.copy(rotation)
    next.setVisible(visible)
    this.views[seat] = next
    this.world.scene.add(next.root)
    next.setEffectsScene(this.world.scene)
  }

  private rebuild(rules: Rules, shortcuts?: TrackData['shortcuts']): void {
    const key = JSON.stringify([rules.track, shortcuts ?? null])
    if (key === this.worldKey) {
      this.grid = gridFor(this.track)
      return
    }
    this.worldKey = key
    const previous = this.world
    this.track = new Track({ ...rules.track, version: 1, shortcuts })
    this.world = new World(this.track, this.renderer.shadowMapSize, this.renderer.gl)
    for (const seat of SEATS) {
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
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
