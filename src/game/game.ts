import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { SEATS, type EventKind, type GridPoint, type Impact, type Pose, type Role, type RoomState, type Rules, type Seat, type VehicleId, type Welcome } from '../net/protocol'
import { ChaseCamera } from './camera'
import { CarView, SEAT_COLORS } from './carView'
import { CONFIG } from './config'
import { IDLE_INPUT, OwnCar, type CarInput } from './localCar'
import { RemoteCar } from './remoteCar'
import { DEFAULT_TRACK, Track, type TrackData } from './track'
import { checkpointsForShortcut } from './progression'
import { timeAttackMaxSpeed, type TimeAttackTrack } from './tracks'
import { World } from './world'
import { DEFAULT_VEHICLE_ID } from './vehicles'
import rulesJson from '../../shared/rules.json'

export type Mode = 'attract' | 'online' | 'time-attack'
export type GameHooks = {
  /** A new server event (race start, lap, finish, race end) for the HUD. */
  event(kind: EventKind, state: RoomState): void
  contact(round: number): void
  launchBoost(): void
  timeAttackStart(): void
  timeAttackLap(lapMs: number): void
  timeAttackFinish(totalMs: number): void
}
/** The own car as `main.ts` publishes it. `urgent` asks for a pose now (a lap line or a wall). */
export type OwnPose = { round: number; x: number; z: number; vx: number; vz: number; yaw: number; lap: number; cp: number; boosting: boolean; vehicle: VehicleId; urgent: boolean }

/** Two staggered slots close to the start line, but outside the 14 m checkpoint trigger. */
const GRID_OFFSETS = [-16, -22]
const GRID_LANES = [3.6, -3.6]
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
  private readonly cam = new ChaseCamera()
  private readonly own = new OwnCar()
  private readonly remote = {} as Record<Seat, RemoteCar>
  private readonly views = {} as Record<Seat, CarView>
  private readonly hudMapCache: { track: Track; own: { x: number; z: number; yaw: number }; opponent: { x: number; z: number; yaw: number } | null } = {
    track: null as unknown as Track, own: this.own, opponent: null,
  }
  private localVehicle: VehicleId
  private grid: Record<Seat, GridPoint>
  private progress = { lap: 0, cp: 0 }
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
  private contactCooldown = 0
  private time = 0
  private timeAttackCountdownMs = 0
  private onlineLaunchWindowMs = 0
  private timeAttackLaunchArmed = false
  private timeAttackElapsedMs = 0
  private timeAttackLapStartedMs = 0
  private timeAttackStartCrossed = false
  private activeTimeAttackShortcut: string | null = null
  private timeAttackBestMs = 0
  private timeAttackPaused = false
  private timeAttackFinished = false

  constructor(private readonly renderer: Renderer, private readonly audio: Audio, private readonly hooks: GameHooks, initialVehicle: VehicleId = DEFAULT_VEHICLE_ID) {
    this.localVehicle = initialVehicle
    this.track = new Track(DEFAULT_TRACK)
    this.world = new World(this.track, renderer.shadowMapSize)
    this.grid = gridFor(this.track)
    for (const seat of SEATS) {
      this.remote[seat] = new RemoteCar()
      this.views[seat] = new CarView(SEAT_COLORS[seat], seat === 'p1' ? initialVehicle : DEFAULT_VEHICLE_ID, renderer.particleLimit)
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
    this.placeAll()
    void this.renderer.warmup(this.world.scene, this.cam.camera).catch(error => console.warn('Renderer warmup failed', error))
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.camera
  }

  /** Stable, read-only world references used by the 2D HUD minimap. */
  get hudMapData(): typeof this.hudMapCache {
    this.hudMapCache.track = this.track
    if (this.mode === 'time-attack') {
      this.hudMapCache.own = this.own
      this.hudMapCache.opponent = null
    } else if (this.role === 'spectator') {
      this.hudMapCache.own = this.remote.p1
      this.hudMapCache.opponent = this.remote.p2
    } else {
      this.hudMapCache.own = this.own
      this.hudMapCache.opponent = this.remote[this.role === 'p1' ? 'p2' : 'p1']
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
    if (this.mode === 'time-attack') return this.timeAttackFinished ? this.finalTime : Math.max(0, this.timeAttackElapsedMs - this.timeAttackLapStartedMs)
    if (this.finalTime > 0) return this.finalTime
    if (this.state?.phase === 'live' && this.raceStartedAt > 0) return performance.now() - this.raceStartedAt
    return this.raceElapsed
  }

  /** 1 or 2, from validated lap/checkpoint progress of both cars. */
  get place(): number {
    if (this.role === 'spectator' || !this.state) return 0
    const mine = this.rank(this.role)
    let ahead = 0
    for (const seat of SEATS) {
      if (seat === this.role || !this.state.seats[seat].playing) continue
      if (this.rank(seat) > mine) ahead += 1
    }
    return ahead + 1
  }

  /** Seconds left in the current timed phase (countdown). */
  phaseSeconds(nowMs = performance.now()): number {
    if (this.mode === 'time-attack') return Math.max(0, this.timeAttackCountdownMs / 1000)
    return Math.max(0, (this.phaseEndsAt - nowMs) / 1000)
  }

  get timeAttackBestLapMs(): number { return this.timeAttackBestMs }

  get driftCharge(): number { return this.own.driftCharge }
  get boostCharge(): number { return this.own.boostCharge }
  get boostSlots(): number { return this.own.boostSlots }
  get drifting(): boolean { return this.own.drifting }
  get boosting(): boolean { return this.own.boostRemaining > 0 }

  setVehicle(vehicle: VehicleId): void {
    this.localVehicle = vehicle
    const seat = this.mode === 'online' && this.role !== 'spectator' ? this.role : 'p1'
    this.replaceView(seat, vehicle)
  }

  startTimeAttack(trackData: TimeAttackTrack, bestLapMs: number): void {
    this.mode = 'time-attack'
    this.role = 'p1'
    this.replaceView('p1', this.localVehicle)
    this.replaceView('p2', DEFAULT_VEHICLE_ID)
    this.state = null
    this.rules = timeAttackRules(trackData)
    this.rebuild(this.rules, trackData.shortcuts)
    this.round = 0
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.timeAttackCountdownMs = this.rules.countdown_ms
    this.timeAttackLaunchArmed = true
    this.onlineLaunchWindowMs = 0
    this.timeAttackElapsedMs = 0
    this.timeAttackLapStartedMs = 0
    this.timeAttackStartCrossed = false
    this.activeTimeAttackShortcut = null
    this.timeAttackBestMs = bestLapMs
    this.timeAttackPaused = false
    this.timeAttackFinished = false
    this.finalTime = 0
    this.placeAll()
    this.cam.snapTo({ ...this.grid.p1, y: this.track.nearest(this.grid.p1.x, this.grid.p1.z).y })
  }

  setTimeAttackBestLap(bestLapMs: number): void { this.timeAttackBestMs = bestLapMs }

  setTimeAttackPaused(paused: boolean): void { this.timeAttackPaused = paused }

  welcome(message: Welcome): void {
    this.mode = 'online'
    this.role = message.role
    for (const seat of SEATS) this.replaceView(seat, seat === message.role ? this.localVehicle : DEFAULT_VEHICLE_ID)
    this.state = null
    this.rules = message.rules
    this.lastEventSeq = -1
    this.round = -1
    this.finalTime = 0
    // A reconnect keeps the laps the server already validated for this seat.
    this.progress = { lap: message.progress.lap, cp: message.progress.cp }
    if (message.rules.track.id !== this.track.id || message.rules.track.laps !== this.track.laps || message.rules.track.width !== this.track.width) this.rebuild(message.rules)
    this.grid = message.grid
    this.placeAll()
    this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
  }

  /** A validated `room` message. */
  room(state: RoomState, nowMs: number): void {
    this.phaseEndsAt = nowMs + state.phase_ends_in_ms
    const previous = this.state
    this.state = state
    if (state.round !== this.round) {
      // A new race: everyone returns to the grid.
      this.round = state.round
      this.onlineLaunchWindowMs = 0
      this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
      this.raceStartedAt = 0
      this.raceElapsed = 0
      this.finalTime = 0
      this.placeAll()
      this.cam.snapTo(this.grid[this.role === 'spectator' ? 'p1' : this.role])
    }
    if (state.phase === 'live' && previous?.phase !== 'live') {
      this.raceStartedAt = nowMs
      this.raceElapsed = 0
      this.lastCount = 0
    }
    if (state.phase === 'live' && previous?.phase === 'countdown' && this.role !== 'spectator') this.onlineLaunchWindowMs = 350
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

  /** A validated pose of the other car. `latency` is this client's one-way latency in seconds. */
  pose(pose: Pose, latency: number, nowMs: number): void {
    if (!this.state || pose.round !== this.state.round || pose.seat === this.role) return
    this.remote[pose.seat].push(pose, latency, nowMs / 1000)
    this.replaceView(pose.seat, this.remote[pose.seat].vehicle)
  }

  impact(event: Impact): void {
    if (!this.state || event.round !== this.state.round || event.room !== this.state.room) return
    if (this.role !== 'spectator') this.own.applyImpact(event.cars[this.role])
    for (const seat of SEATS) if (seat !== this.role) this.remote[seat].applyImpact(event.cars[seat])
    const delta = this.role === 'spectator' ? event.cars.p1 : event.cars[this.role]
    this.cam.addShake(Math.min(0.7, Math.hypot(delta.dvx, delta.dvz) * 0.025))
    this.urgent = true
  }

  /** The own car to publish, or null when it is not racing. */
  ownPose(): OwnPose | null {
    if (!this.state || !this.ownsLiveCar()) return null
    const { x, z, vx, vz, yaw } = this.own
    return { round: this.state!.round, x, z, vx, vz, yaw, lap: this.progress.lap, cp: this.progress.cp, boosting: this.own.boostRemaining > 0, vehicle: this.localVehicle, urgent: this.urgent }
  }

  posted(): void {
    this.urgent = false
  }

  /** Back to the title orbit; the connection is already closed by the caller. */
  leave(): void {
    this.mode = 'attract'
    this.role = 'spectator'
    this.replaceView('p1', this.localVehicle)
    this.replaceView('p2', DEFAULT_VEHICLE_ID)
    this.state = null
    this.rules = null
    this.timeAttackPaused = false
    this.timeAttackCountdownMs = 0
    this.onlineLaunchWindowMs = 0
    this.timeAttackLaunchArmed = false
    this.timeAttackFinished = false
    this.activeTimeAttackShortcut = null
    this.progress = { lap: 0, cp: this.track.checkpoints - 1 }
    this.finalTime = 0
    this.raceStartedAt = 0
    this.audio.stopEngine()
    this.placeAll()
  }

  setInput(input: CarInput): void {
    this.input = input
  }

  /** Puts the own car back on the racing line when it is stuck against a wall. */
  resetCar(): void {
    if (!this.ownsLiveCar()) return
    this.own.reset(this.track)
    this.urgent = true
    this.cam.snapTo({ ...this.own, y: this.track.nearest(this.own.x, this.own.z).y })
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
    this.contactCooldown = Math.max(0, this.contactCooldown - seconds)
    const racing = this.ownsLiveCar()
    const coasting = this.state?.phase === 'live' && this.role !== 'spectator' && this.state.seats[this.role].finished
    if (this.onlineLaunchWindowMs > 0) {
      if (this.input.throttle > 0 && this.role !== 'spectator') this.triggerLaunchBoost()
      this.onlineLaunchWindowMs = Math.max(0, this.onlineLaunchWindowMs - seconds * 1000)
    }
    if (!racing && !coasting) return
    const input = racing ? this.input : IDLE_INPUT
    const wall = this.own.step(seconds, input, this.track, this.rules!.car, this.track.id)
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, seconds * 12)
    if (wall > 2.5 && this.wallCooldown <= 0) {
      this.wallCooldown = 0.25
      this.audio.play('wall')
      this.cam.addShake(Math.min(0.9, wall * CONFIG.look.wallShake))
    }
    if (racing) {
      const opponent = this.remote[this.role === 'p1' ? 'p2' : 'p1']
      opponent.update(performance.now() / 1000, seconds)
      const d = Math.hypot(this.own.x - opponent.x, this.own.z - opponent.z)
      if (d < this.rules!.car.carRadius * 2 + 0.35 && this.contactCooldown <= 0) {
        this.contactCooldown = 0.18
        this.hooks.contact(this.state!.round)
      }
      this.updateProgress()
    }
  }

  render(frameSeconds: number): void {
    this.time += frameSeconds
    const state = this.state
    const timeAttack = this.mode === 'time-attack'
    if (this.mode === 'attract' || (!timeAttack && !state)) {
      // Orbit the grid rather than the gantry, so the title logo sits over the track, not a beam.
      this.cam.orbit(frameSeconds, this.track.pointAt(-40, 0))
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
      const now = performance.now() / 1000
      const preferredOwnPath = timeAttack ? this.activeTimeAttackShortcut ?? this.track.id : this.track.id
      for (const seat of SEATS) {
        const seatState = state?.seats[seat]
        const shown = timeAttack ? seat === 'p1' : !!seatState && (seatState.playing || (state!.phase === 'countdown' && seatState.connected))
        this.views[seat].setVisible(shown)
        if (!shown) continue
        if (seat === this.role) {
          const surface = this.track.nearest(this.own.x, this.own.z, preferredOwnPath)
          this.views[seat].update(this.own.x, this.own.z, this.own.yaw, this.own.vx, this.own.vz, this.steerVisual, frameSeconds, this.own.driftStrength, surface.y, surface.grade, this.own.boostRemaining > 0, this.input.brake > 0 || this.input.handbrake || this.input.brakeLightOverride === true)
        } else {
          this.remote[seat].update(now, frameSeconds)
          const car = this.remote[seat]
          const surface = this.track.nearest(car.x, car.z)
          this.views[seat].update(car.x, car.z, car.yaw, car.vx, car.vz, 0, frameSeconds, 0, surface.y, surface.grade, car.boosting)
        }
      }
      const focus = this.role === 'spectator' ? this.remote.p1 : this.own
      const focusY = this.track.nearest(focus.x, focus.z, this.role === 'spectator' ? this.track.id : preferredOwnPath).y
      this.cam.follow({ x: focus.x, z: focus.z, y: focusY, yaw: focus.yaw, lateral: 'lateral' in focus ? focus.lateral : 0 }, this.speedRatio(), frameSeconds, this.reducedMotion, this.role === 'spectator' ? 0 : this.own.driftCharge, this.role !== 'spectator' && this.own.boostRemaining > 0)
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

  private stepTimeAttack(seconds: number): void {
    if (this.timeAttackPaused || this.timeAttackFinished) return
    this.wallCooldown = Math.max(0, this.wallCooldown - seconds)
    if (this.timeAttackCountdownMs > 0) {
      this.timeAttackCountdownMs = Math.max(0, this.timeAttackCountdownMs - seconds * 1000)
      if (this.timeAttackCountdownMs === 0) {
        if (this.timeAttackLaunchArmed && this.input.throttle > 0) this.triggerLaunchBoost()
        this.timeAttackLaunchArmed = false
        this.audio.startEngine()
        this.hooks.timeAttackStart()
      }
      return
    }
    const wall = this.own.step(seconds, this.input, this.track, this.rules!.car, this.activeTimeAttackShortcut ?? this.track.id)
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
        && this.track.distanceToCheckpoint(this.own.x, this.own.z, shortcut.toCheckpoint) <= CHECKPOINT_REACH) {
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
      this.timeAttackLapStartedMs = this.timeAttackElapsedMs
      return
    }
    const lapMs = this.timeAttackElapsedMs - this.timeAttackLapStartedMs
    if (lapMs > 0) {
      this.hooks.timeAttackLap(lapMs)
      this.audio.play('lap')
    }
    this.progress.lap += 1
    if (this.progress.lap >= this.track.laps) {
      this.timeAttackFinished = true
      this.finalTime = this.timeAttackElapsedMs
      this.audio.play('finish')
      this.audio.stopEngine()
      this.hooks.timeAttackFinish(this.finalTime)
      return
    }
    this.timeAttackLapStartedMs = this.timeAttackElapsedMs
  }

  private triggerLaunchBoost(): void {
    this.own.activateLaunchBoost()
    this.hooks.launchBoost()
    this.onlineLaunchWindowMs = 0
    this.timeAttackLaunchArmed = false
  }

  private rank(seat: Seat): number {
    if (seat === this.role) {
      const next = (this.progress.cp + 1) % this.track.checkpoints
      const gap = this.track.distanceToCheckpoint(this.own.x, this.own.z, next)
      return this.progress.lap * 1000 + this.progress.cp * 10 - Math.min(9.9, gap / 20)
    }
    const seatState = this.state?.seats[seat]
    const car = this.remote[seat]
    const lap = seatState?.lap ?? 0
    const cp = seatState?.cp ?? 0
    const next = (cp + 1) % this.track.checkpoints
    const gap = this.track.distanceToCheckpoint(car.x, car.z, next)
    return lap * 1000 + cp * 10 - Math.min(9.9, gap / 20)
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
    this.track = new Track({ ...rules.track, version: 1, shortcuts })
    this.world = new World(this.track, this.renderer.shadowMapSize)
    for (const seat of SEATS) {
      this.world.scene.add(this.views[seat].root)
      this.views[seat].setEffectsScene(this.world.scene)
    }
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
