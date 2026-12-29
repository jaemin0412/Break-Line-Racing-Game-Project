/**
 * Wire format shared with `server/authoritative_server.mjs`.
 *
 * Each client simulates its own car and publishes a `pose`; the server relays poses, owns rooms,
 * seats, phases and the race clock, validates checkpoint order and decides the finishing order.
 * The client validates everything it receives before the game reads it.
 */
export const BUILD = 'brakeline-v2'
export const MAX_MESSAGE_BYTES = 4096

export type Seat = 'p1' | 'p2'
export type Role = Seat | 'spectator'
export type VehicleId = 'kart' | 'bike' | 'atv'
export type Phase = 'waiting' | 'countdown' | 'live' | 'finished'
/** `start`: the race went live. `lap`: `seat` completed a lap. `finish`: `seat` finished. `race`: the race is over. */
export type EventKind = '' | 'start' | 'lap' | 'finish' | 'race'

export type TrackRules = { id: string; name: string; width: number; laps: number; checkpoints: number; points: [number, number][]; heights?: number[] }
export type CarRules = {
  accel: number
  brake: number
  reverseAccel: number
  maxSpeed: number
  maxReverse: number
  drag: number
  rolling: number
  grip: number
  driftGrip: number
  turnRate: number
  driftTurn: number
  carRadius: number
}
export type CollisionRules = { restitution: number; max_impulse: number; cooldown_ms: number; pose_grace_ms: number }
export type Rules = { track: TrackRules; car: CarRules; collision: CollisionRules; countdown_ms: number; race_timeout_ms: number }
export type Point = { x: number; z: number }
export type GridPoint = Point & { yaw: number }
export type SeatState = {
  connected: boolean
  playing: boolean
  /** Current lap number: 0 before the start line, then 1, 2, 3, 4 = finished. */
  lap: number
  /** Last checkpoint reached, `0..checkpoints-1`. Starts at the last one so the line is next. */
  cp: number
  finished: boolean
  /** 1 = winner; 0 while unfinished. */
  place: number
  /** Finish time in milliseconds from the race start; 0 until finished. */
  time_ms: number
}

export type Welcome = {
  type: 'welcome'
  marker: string
  room: string
  role: Role
  resume_token: string
  rules: Rules
  grid: Record<Seat, GridPoint>
  /** The seat's validated progress, so a reconnect mid-race keeps its laps. */
  progress: { lap: number; cp: number }
}
/** Room state. The server sends it only when something changes; `event.seq` identifies each event once. */
export type RoomState = {
  type: 'room'
  marker: string
  room: string
  seq: number
  round: number
  phase: Phase
  phase_ends_in_ms: number
  /** Time since the race went live, in milliseconds; 0 outside a live race. */
  race_elapsed_ms: number
  seats: Record<Seat, SeatState>
  winner: Seat | ''
  event: { seq: number; kind: EventKind; seat: Seat | '' }
}
/** A car's own report. `lat` is that client's one-way latency estimate in milliseconds. */
export type Pose = {
  type: 'pose'
  marker: string
  room: string
  seat: Seat
  round: number
  seq: number
  x: number
  z: number
  vx: number
  vz: number
  yaw: number
  lap: number
  cp: number
  lat: number
  /** Cosmetic only: lets other clients render the exhaust effect while this car boosts. */
  boosting?: boolean
  /** Cosmetic only; every vehicle uses the same race physics. */
  vehicle?: VehicleId
}
export type Impact = { type: 'impact'; marker: string; room: string; round: number; id: number; cars: Record<Seat, { dx: number; dz: number; dvx: number; dvz: number }> }
export type Pong = { type: 'pong'; marker: string; room: string; t: number }
export type ServiceError = { type: 'error'; marker: string; room: string; code: 'invalid_message' }
export type Message = Welcome | RoomState | Pose | Impact | Pong | ServiceError

export const SEATS: readonly Seat[] = ['p1', 'p2']
const PHASES: readonly string[] = ['waiting', 'countdown', 'live', 'finished']
const EVENTS: readonly string[] = ['', 'start', 'lap', 'finish', 'race']
const TYPES: readonly string[] = ['welcome', 'room', 'pose', 'impact', 'pong', 'error']
const VEHICLE_IDS: readonly string[] = ['kart', 'bike', 'atv']
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const WORLD_LIMIT = 500
const SPEED_LIMIT = 200
const MAX_LATENCY_MS = 1000

type Raw = Record<string, unknown>
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isUint = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const within = (value: unknown, limit: number): value is number => isNumber(value) && Math.abs(value) <= limit
const isSeat = (value: unknown): value is Seat => SEATS.includes(value as Seat)

export function validRoom(value: string): boolean {
  return /^[A-Z0-9]{4,8}$/.test(value)
}

export function sanitizeRoom(value: string | null | undefined): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

export function generateRoom(random: () => number = Math.random): string {
  let code = ''
  for (let i = 0; i < 6; i += 1) code += ROOM_ALPHABET[Math.floor(random() * ROOM_ALPHABET.length)]
  return code
}

/** Parses only the envelope so a different `marker` can be reported as an update, not as noise. */
export function parseEnvelope(text: string): Raw | null {
  if (new TextEncoder().encode(text).length > MAX_MESSAGE_BYTES) return null
  try {
    const raw: unknown = JSON.parse(text)
    return isObject(raw) && TYPES.includes(raw.type as string) ? raw : null
  } catch {
    return null
  }
}

function validTrack(raw: unknown): raw is TrackRules {
  if (!isObject(raw)) return false
  const { id, name, width, laps, checkpoints, points, heights } = raw
  if (typeof id !== 'string' || id.length < 1 || id.length > 32) return false
  if (typeof name !== 'string' || name.length < 1 || name.length > 48) return false
  if (!within(width, 60) || width < 4) return false
  if (!isUint(laps) || laps < 1 || laps > 10) return false
  if (!isUint(checkpoints) || checkpoints < 2 || checkpoints > 32) return false
  if (!Array.isArray(points) || points.length < 8 || points.length > 64) return false
  const validPoints = points.every(point => Array.isArray(point) && point.length === 2 && within(point[0], WORLD_LIMIT) && within(point[1], WORLD_LIMIT))
  const validHeights = heights === undefined || (Array.isArray(heights) && heights.length === points.length && heights.every(height => within(height, 80) && height >= 0))
  return validPoints && validHeights
}

function validCar(raw: unknown): raw is CarRules {
  if (!isObject(raw)) return false
  const keys: (keyof CarRules)[] = ['accel', 'brake', 'reverseAccel', 'maxSpeed', 'maxReverse', 'drag', 'rolling', 'grip', 'driftGrip', 'turnRate', 'driftTurn', 'carRadius']
  return keys.every(key => isNumber(raw[key]) && raw[key] >= 0 && (raw[key] as number) <= 400)
    && (raw.maxSpeed as number) > 1
    && (raw.carRadius as number) > 0.1
    && (raw.carRadius as number) < 5
}

function validCollision(raw: unknown): raw is CollisionRules {
  return isObject(raw) && within(raw.restitution, 1) && raw.restitution >= 0 && within(raw.max_impulse, 50) && raw.max_impulse > 0 && isUint(raw.cooldown_ms) && raw.cooldown_ms <= 5000 && isUint(raw.pose_grace_ms) && raw.pose_grace_ms <= 1000
}

function validRules(raw: unknown): raw is Rules {
  if (!isObject(raw)) return false
  return validTrack(raw.track) && validCar(raw.car) && validCollision(raw.collision)
    && isUint(raw.countdown_ms) && raw.countdown_ms <= 10_000
    && isUint(raw.race_timeout_ms) && raw.race_timeout_ms >= 1000 && raw.race_timeout_ms <= 300_000
}

function validGrid(raw: unknown): raw is Record<Seat, GridPoint> {
  return isObject(raw) && SEATS.every(seat => {
    const point = raw[seat]
    return isObject(point) && within(point.x, WORLD_LIMIT) && within(point.z, WORLD_LIMIT) && within(point.yaw, 20)
  })
}

function validSeat(raw: unknown, checkpoints: number): raw is SeatState {
  return isObject(raw)
    && typeof raw.connected === 'boolean'
    && typeof raw.playing === 'boolean'
    && typeof raw.finished === 'boolean'
    && isUint(raw.lap) && raw.lap <= 99
    && isUint(raw.cp) && raw.cp < checkpoints
    && isUint(raw.place) && raw.place <= SEATS.length
    && isUint(raw.time_ms) && raw.time_ms <= 86_400_000
}

/**
 * Returns a message only when every field the game reads is present and bounded. `lastSeq` keeps
 * out-of-order room states out; poses are ordered per seat by the game.
 */
export function decode(text: string, room: string, lastSeq: number): Message | null {
  const raw = parseEnvelope(text)
  if (!raw || raw.marker !== BUILD || raw.room !== room) return null
  if (raw.type === 'error') return raw.code === 'invalid_message' ? (raw as ServiceError) : null
  if (raw.type === 'pong') return isUint(raw.t) ? (raw as Pong) : null
  if (raw.type === 'welcome') {
    if (!(isSeat(raw.role) || raw.role === 'spectator') || typeof raw.resume_token !== 'string') return null
    if (raw.resume_token.length > 128 || (raw.role !== 'spectator' && raw.resume_token.length < 16)) return null
    const progress = raw.progress
    const validProgress = isObject(progress) && isUint(progress.lap) && progress.lap <= 99 && isUint(progress.cp) && progress.cp <= 31
    return validRules(raw.rules) && validGrid(raw.grid) && validProgress ? (raw as Welcome) : null
  }
  if (raw.type === 'pose') {
    const valid = isSeat(raw.seat) && isUint(raw.round) && isUint(raw.seq)
      && within(raw.x, WORLD_LIMIT) && within(raw.z, WORLD_LIMIT) && within(raw.vx, SPEED_LIMIT) && within(raw.vz, SPEED_LIMIT)
      && within(raw.yaw, 20) && isUint(raw.lap) && raw.lap <= 99 && isUint(raw.cp) && raw.cp <= 31
      && isUint(raw.lat) && raw.lat <= MAX_LATENCY_MS
      && (raw.boosting === undefined || typeof raw.boosting === 'boolean')
      && (raw.vehicle === undefined || VEHICLE_IDS.includes(raw.vehicle as string))
    return valid ? (raw as Pose) : null
  }
  if (raw.type === 'impact') {
    const cars = raw.cars
    const valid = isUint(raw.round) && isUint(raw.id) && isObject(cars) && SEATS.every(seat => {
      const delta = cars[seat]
      return isObject(delta) && within(delta.dx, 10) && within(delta.dz, 10) && within(delta.dvx, 50) && within(delta.dvz, 50)
    })
    return valid ? (raw as Impact) : null
  }
  if (!isUint(raw.seq) || raw.seq <= lastSeq || !isUint(raw.round) || !PHASES.includes(raw.phase as string) || !isUint(raw.phase_ends_in_ms)) return null
  if (!isUint(raw.race_elapsed_ms) || raw.race_elapsed_ms > 86_400_000) return null
  const { seats, event } = raw
  if (!isObject(seats) || !isObject(event)) return null
  // The checkpoint count is validated by the welcome rules; seats only need to stay bounded.
  if (!SEATS.every(seat => validSeat(seats[seat], 32))) return null
  if (!(raw.winner === '' || isSeat(raw.winner)) || !isUint(event.seq) || !EVENTS.includes(event.kind as string)) return null
  if (!(event.seat === '' || isSeat(event.seat))) return null
  return raw as RoomState
}
