/**
 * Wire format shared with `server/authoritative_server.mjs`.
 * Clients simulate their own cars immediately. The server owns rooms, readiness, race phases,
 * checkpoint/lap progress and ranks, and emits fixed-rate timestamped vehicle snapshots.
 */
import RULES from '../../shared/rules.json'
import { isPaint } from '../game/paint'
import type { TrackShortcutData } from '../game/track'

export const BUILD = 'brakeline-v4'
/** 서버가 보내는 메시지의 한도. 긴 코스는 제어점과 높이만 3KB가 넘는다. */
export const MAX_MESSAGE_BYTES = 16_384
export const MAX_PLAYERS = 4

export type Seat = 'p1' | 'p2' | 'p3' | 'p4'
export type Role = Seat | 'spectator'
/** 차종 목록은 서버와 함께 쓰는 `shared/rules.json`의 `vehicles`가 정한다. */
export type VehicleId = keyof typeof RULES.vehicles
export type Phase = 'waiting' | 'countdown' | 'live' | 'finished'
/** `start`: race went live. `lap`: `seat` completed a lap. `finish`: `seat` finished. `race`: round ended. */
export type EventKind = '' | 'start' | 'lap' | 'finish' | 'race'

export type TrackRules = { id: string; name: string; /** 배경 테마. */ theme?: string; width: number; laps: number; checkpoints: number; points: [number, number][]; heights?: number[]; /** 본선 점프대의 끝(출발선에서부터의 거리, m). */ jumps?: number[]; shortcuts?: TrackShortcutData[] }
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
/** 기본 차량 규칙에 곱하는 차종별 배율. mass는 충돌에서, driftCharge는 부스터 충전에서만 쓴다. */
export type VehicleTuning = {
  accel: number; brake: number; maxSpeed: number; grip: number; driftGrip: number
  turnRate: number; driftTurn: number; driftCharge: number; mass: number
}
export type CollisionRules = { restitution: number; max_impulse: number; cooldown_ms: number; pose_grace_ms: number }
export type Rules = { track: TrackRules; car: CarRules; collision: CollisionRules; countdown_ms: number; race_timeout_ms: number; vehicles?: Record<VehicleId, VehicleTuning> }
export type Point = { x: number; z: number }
export type GridPoint = Point & { yaw: number }
export type SeatState = {
  connected: boolean
  ready: boolean
  playing: boolean
  /** Current lap number: 0 before the start line, then 1..laps+1 = finished. */
  lap: number
  /** Last checkpoint reached, `0..checkpoints-1`. Starts at the last one so the line is next. */
  cp: number
  finished: boolean
  /** Server-computed live/final place; 1 = leader. */
  place: number
  /** Finish time in milliseconds from race start; 0 until finished. */
  time_ms: number
  /** 준비할 때 고른 차종. 대기실에서 상대 차를 그리는 데 쓴다. */
  vehicle?: VehicleId
  /** 준비할 때 고른 차체 색(#rrggbb). 고르지 않았으면 null이고 좌석 색으로 그린다. */
  paint?: string | null
  /** 고른 드라이버. 이 버전이 모르는 ID면 기본 드라이버로 그린다. */
  driver?: string
  /** 로그인한 회원의 닉네임. 비회원이면 null. */
  name?: string | null
  /** 가장 빠른 랩(ms). 끝낸 랩이 없으면 0. */
  best_lap_ms?: number
}

export type ResumePose = {
  x: number; z: number; vx: number; vz: number; yaw: number
  steer: number; throttle: number; brake: number; drifting: boolean; boosting: boolean; vehicle: VehicleId
}
export type Welcome = {
  type: 'welcome'
  marker: string
  room: string
  role: Role
  host: Seat | null
  max_players: number
  resume_token: string
  rules: Rules
  grid: Record<Seat, GridPoint>
  round: number
  phase: Phase
  resumed: boolean
  /** The seat's server-validated progress, so a reconnect keeps its laps. */
  progress: { lap: number; cp: number }
  /** Last accepted state for a returning driver; null for a new seat or spectator. */
  resume_pose: ResumePose | null
}
/** 방장이 코스를 바꾸면 방 전체에 새 코스의 규칙과 출발 위치를 보낸다. */
export type CourseUpdate = { type: 'course'; marker: string; room: string; rules: Rules; grid: Record<Seat, GridPoint> }
/** Room state is sent when lobby/race state changes. `event.seq` identifies each event once. */
export type RoomState = {
  type: 'room'
  marker: string
  room: string
  seq: number
  round: number
  phase: Phase
  phase_ends_in_ms: number
  race_elapsed_ms: number
  host: Seat | null
  /** 지금 고른 코스. `ONLINE_COURSES`의 id다. */
  course: string
  max_players: number
  seats: Record<Seat, SeatState>
  winner: Seat | ''
  event: { seq: number; kind: EventKind; seat: Seat | '' }
}
/** Input pose: accepted only from its owner's active seat and only for the current round. */
export type Pose = {
  type: 'pose'
  marker: string
  room: string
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
  steer: number
  throttle: number
  brake: number
  drifting: boolean
  boosting: boolean
  vehicle: VehicleId
}
/** One server-authored car sample in a fixed room snapshot. */
export type SnapshotCar = ResumePose & {
  seat: Seat
  seq: number
  lap: number
  cp: number
  lat: number
  /** 이 pose가 유효한 서버 시각. 스냅샷 전송 시각과 최대 수십 ms 다르다. */
  pose_time_ms?: number
  place: number
}
export type Snapshot = {
  type: 'snapshot'
  marker: string
  room: string
  frame: number
  round: number
  server_time_ms: number
  cars: Record<Seat, SnapshotCar | null>
}
export type CollisionImpulse = { vx: number; vz: number; yaw: number; roll: number }
export type CollisionOffset = { x: number; z: number }
export type RaceCollision = {
  type: 'race:collision'; marker: string; room: string; round: number; collisionId: string; serverTime: number
  carAId: Seat; carBId: Seat; contactPoint: Point; impulseA: CollisionImpulse; impulseB: CollisionImpulse
  separationA: CollisionOffset; separationB: CollisionOffset; severity: number
}
export type Pong = { type: 'pong'; marker: string; room: string; t: number; server_time_ms: number }
export type ErrorCode = 'invalid_message' | 'room_exists' | 'room_not_found' | 'not_host' | 'not_ready' | 'room_locked'
export type ServiceError = { type: 'error'; marker: string; room: string; code: ErrorCode }
export type Message = Welcome | CourseUpdate | RoomState | Pose | Snapshot | RaceCollision | Pong | ServiceError

export const SEATS: readonly Seat[] = ['p1', 'p2', 'p3', 'p4']
const PHASES: readonly string[] = ['waiting', 'countdown', 'live', 'finished']
const EVENTS: readonly string[] = ['', 'start', 'lap', 'finish', 'race']
const TYPES: readonly string[] = ['welcome', 'course', 'room', 'pose', 'snapshot', 'race:collision', 'pong', 'error']
const ERROR_CODES: readonly string[] = ['invalid_message', 'room_exists', 'room_not_found', 'not_host', 'not_ready', 'room_locked']
const VEHICLE_IDS: readonly string[] = Object.keys(RULES.vehicles)
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const WORLD_LIMIT = 500
/** 가장 긴 코스(약 3km)의 제어점이 280개쯤이다. */
const MAX_TRACK_POINTS = 512
const SPEED_LIMIT = 200
const MAX_LATENCY_MS = 1000

type Raw = Record<string, unknown>
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isUint = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const within = (value: unknown, limit: number): value is number => isNumber(value) && Math.abs(value) <= limit
const isSeat = (value: unknown): value is Seat => SEATS.includes(value as Seat)
const isPhase = (value: unknown): value is Phase => PHASES.includes(value as string)
const isVehicle = (value: unknown): value is VehicleId => VEHICLE_IDS.includes(value as string)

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
  const { id, name, theme, width, laps, checkpoints, points, heights, jumps, shortcuts } = raw
  if (typeof id !== 'string' || id.length < 1 || id.length > 32) return false
  if (typeof name !== 'string' || name.length < 1 || name.length > 48) return false
  if (theme !== undefined && (typeof theme !== 'string' || theme.length < 1 || theme.length > 32)) return false
  if (!within(width, 60) || width < 4) return false
  if (!isUint(laps) || laps < 1 || laps > 10) return false
  if (!isUint(checkpoints) || checkpoints < 2 || checkpoints > 32) return false
  if (!Array.isArray(points) || points.length < 8 || points.length > MAX_TRACK_POINTS) return false
  const validPoints = points.every(point => Array.isArray(point) && point.length === 2 && within(point[0], WORLD_LIMIT) && within(point[1], WORLD_LIMIT))
  const validHeights = heights === undefined || (Array.isArray(heights) && heights.length === points.length && heights.every(height => within(height, 80) && height >= 0))
  // 출발선에 걸친 점프대는 `Track`이 받아들이지 않는다.
  const validJumps = jumps === undefined || (Array.isArray(jumps) && jumps.length <= 8 && jumps.every(s => isNumber(s) && s >= 30 && s <= 20_000))
  return validPoints && validHeights && validJumps && (shortcuts === undefined || (Array.isArray(shortcuts) && shortcuts.length <= 6 && shortcuts.every(route => validShortcut(route, checkpoints, width))))
}

/** `Track`이 받아들이지 않는 지름길이면 게임이 멈추므로 여기서 거른다. */
function validShortcut(raw: unknown, checkpoints: number, width: number): raw is TrackShortcutData {
  if (!isObject(raw)) return false
  const { id, name, fromCheckpoint, toCheckpoint, points } = raw
  const optional = (key: string, low: number, high: number) => raw[key] === undefined || (isNumber(raw[key]) && raw[key] >= low && raw[key] <= high)
  return typeof id === 'string' && id.length > 0 && id.length <= 32 && typeof name === 'string' && name.length > 0 && name.length <= 48
    && isUint(fromCheckpoint) && isUint(toCheckpoint) && fromCheckpoint < toCheckpoint && toCheckpoint < checkpoints
    && optional('handle', 0, 110) && optional('exitHandle', 0, 110) && optional('fromOffset', 0, 500) && optional('toOffset', 0, 500)
    && optional('width', 6, width) && optional('bridgeLift', 0, 18) && optional('jumpRise', 0, 10) && optional('jumpGap', 0, 60) && (raw.joinSide === undefined || raw.joinSide === 1 || raw.joinSide === -1)
    && Array.isArray(points) && points.length <= 4 && points.every(point => Array.isArray(point) && point.length === 2 && within(point[0], WORLD_LIMIT) && within(point[1], WORLD_LIMIT))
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

const VEHICLE_TUNING_KEYS: (keyof VehicleTuning)[] = ['accel', 'brake', 'maxSpeed', 'grip', 'driftGrip', 'turnRate', 'driftTurn', 'driftCharge', 'mass']

/** 차종 배율이 없는 서버도 허용한다. 있으면 모든 차종이 0.5~2 범위여야 한다. */
function validVehicles(raw: unknown): boolean {
  if (raw === undefined) return true
  return isObject(raw) && VEHICLE_IDS.every(id => {
    const tuning = raw[id]
    return isObject(tuning) && VEHICLE_TUNING_KEYS.every(key => isNumber(tuning[key]) && tuning[key] >= 0.5 && tuning[key] <= 2)
  })
}

function validRules(raw: unknown): raw is Rules {
  if (!isObject(raw)) return false
  return validTrack(raw.track) && validCar(raw.car) && validCollision(raw.collision) && validVehicles(raw.vehicles)
    && isUint(raw.countdown_ms) && raw.countdown_ms <= 10_000
    && isUint(raw.race_timeout_ms) && raw.race_timeout_ms >= 1000 && raw.race_timeout_ms <= 300_000
}

function validGrid(raw: unknown): raw is Record<Seat, GridPoint> {
  return isObject(raw) && SEATS.every(seat => {
    const point = raw[seat]
    return isObject(point) && within(point.x, WORLD_LIMIT) && within(point.z, WORLD_LIMIT) && within(point.yaw, 20)
  })
}

function validProgress(raw: unknown, checkpoints: number): raw is { lap: number; cp: number } {
  return isObject(raw) && isUint(raw.lap) && raw.lap <= 99 && isUint(raw.cp) && raw.cp < checkpoints
}

function validResumePose(raw: unknown): raw is ResumePose {
  return isObject(raw)
    && within(raw.x, WORLD_LIMIT) && within(raw.z, WORLD_LIMIT) && within(raw.vx, SPEED_LIMIT) && within(raw.vz, SPEED_LIMIT)
    && within(raw.yaw, 20) && within(raw.steer, 1) && within(raw.throttle, 1) && raw.throttle >= 0
    && within(raw.brake, 1) && raw.brake >= 0
    && typeof raw.drifting === 'boolean' && typeof raw.boosting === 'boolean' && isVehicle(raw.vehicle)
}

function validSeat(raw: unknown, checkpoints: number): raw is SeatState {
  return isObject(raw)
    && typeof raw.connected === 'boolean'
    && typeof raw.ready === 'boolean'
    && typeof raw.playing === 'boolean'
    && typeof raw.finished === 'boolean'
    && isUint(raw.lap) && raw.lap <= 99
    && isUint(raw.cp) && raw.cp < checkpoints
    && isUint(raw.place) && raw.place <= MAX_PLAYERS
    && isUint(raw.time_ms) && raw.time_ms <= 86_400_000
    && (raw.vehicle === undefined || isVehicle(raw.vehicle))
    && (raw.paint === undefined || raw.paint === null || isPaint(raw.paint))
    && (raw.driver === undefined || (typeof raw.driver === 'string' && /^[a-z0-9-]{1,20}$/.test(raw.driver)))
    && (raw.name === undefined || raw.name === null || (typeof raw.name === 'string' && raw.name.length > 0 && raw.name.length <= 48))
    && (raw.best_lap_ms === undefined || (isUint(raw.best_lap_ms) && raw.best_lap_ms <= 86_400_000))
}

function validSnapshotCar(raw: unknown): raw is SnapshotCar {
  return isObject(raw) && isSeat(raw.seat) && isUint(raw.seq)
    && within(raw.x, WORLD_LIMIT) && within(raw.z, WORLD_LIMIT) && within(raw.vx, SPEED_LIMIT) && within(raw.vz, SPEED_LIMIT)
    && within(raw.yaw, 20) && isUint(raw.lap) && raw.lap <= 99 && isUint(raw.cp) && raw.cp <= 31
    && isUint(raw.lat) && raw.lat <= MAX_LATENCY_MS && within(raw.steer, 1)
    && within(raw.throttle, 1) && raw.throttle >= 0 && within(raw.brake, 1) && raw.brake >= 0
    && typeof raw.drifting === 'boolean' && typeof raw.boosting === 'boolean'
    && isVehicle(raw.vehicle) && isUint(raw.place) && raw.place <= MAX_PLAYERS
    && (raw.pose_time_ms === undefined || isUint(raw.pose_time_ms))
}

/**
 * Returns a message only when every field read by the game is present and bounded. `lastSeq` keeps
 * out-of-order room states out. Snapshot frame ordering is checked by the receiver.
 */
export function decode(text: string, room: string, lastSeq: number): Message | null {
  const raw = parseEnvelope(text)
  if (!raw || raw.marker !== BUILD || raw.room !== room) return null
  if (raw.type === 'error') return ERROR_CODES.includes(raw.code as string) ? (raw as ServiceError) : null
  if (raw.type === 'pong') return isUint(raw.t) && isUint(raw.server_time_ms) ? (raw as Pong) : null
  if (raw.type === 'welcome') {
    if (!(isSeat(raw.role) || raw.role === 'spectator') || typeof raw.resume_token !== 'string') return null
    if (raw.resume_token.length > 128 || (raw.role !== 'spectator' && raw.resume_token.length < 16)) return null
    if (!(raw.host === null || isSeat(raw.host)) || raw.max_players !== MAX_PLAYERS || !isUint(raw.round) || !isPhase(raw.phase) || typeof raw.resumed !== 'boolean') return null
    const progress = raw.progress
    const resumePose = raw.resume_pose
    const validPose = resumePose === null || validResumePose(resumePose)
    return validRules(raw.rules) && validGrid(raw.grid) && validProgress(progress, raw.rules.track.checkpoints) && validPose
      ? (raw as Welcome) : null
  }
  if (raw.type === 'course') return validRules(raw.rules) && validGrid(raw.grid) ? (raw as CourseUpdate) : null
  if (raw.type === 'pose') {
    const valid = isUint(raw.round) && isUint(raw.seq)
      && within(raw.x, WORLD_LIMIT) && within(raw.z, WORLD_LIMIT) && within(raw.vx, SPEED_LIMIT) && within(raw.vz, SPEED_LIMIT)
      && within(raw.yaw, 20) && isUint(raw.lap) && raw.lap <= 99 && isUint(raw.cp) && raw.cp <= 31
      && isUint(raw.lat) && raw.lat <= MAX_LATENCY_MS && within(raw.steer, 1)
      && within(raw.throttle, 1) && raw.throttle >= 0 && within(raw.brake, 1) && raw.brake >= 0
      && typeof raw.drifting === 'boolean' && typeof raw.boosting === 'boolean' && isVehicle(raw.vehicle)
    return valid ? (raw as Pose) : null
  }
  if (raw.type === 'snapshot') {
    const cars = raw.cars
    const valid = isUint(raw.frame) && isUint(raw.round) && isUint(raw.server_time_ms) && isObject(cars)
      && SEATS.every(seat => cars[seat] === null || validSnapshotCar(cars[seat]))
    return valid ? (raw as Snapshot) : null
  }
  if (raw.type === 'race:collision') {
    const validImpulse = (value: unknown) => isObject(value)
      && within(value.vx, 50) && within(value.vz, 50) && within(value.yaw, 2) && within(value.roll, 2)
    const validOffset = (value: unknown) => isObject(value) && within(value.x, 10) && within(value.z, 10)
    const valid = isUint(raw.round) && typeof raw.collisionId === 'string' && raw.collisionId.length > 0 && raw.collisionId.length <= 64
      && isUint(raw.serverTime) && isSeat(raw.carAId) && isSeat(raw.carBId) && raw.carAId !== raw.carBId
      && isObject(raw.contactPoint) && within(raw.contactPoint.x, WORLD_LIMIT) && within(raw.contactPoint.z, WORLD_LIMIT)
      && validImpulse(raw.impulseA) && validImpulse(raw.impulseB)
      && validOffset(raw.separationA) && validOffset(raw.separationB)
      && within(raw.severity, 1) && raw.severity >= 0
    return valid ? (raw as RaceCollision) : null
  }
  if (!isUint(raw.seq) || raw.seq <= lastSeq || !isUint(raw.round) || !isPhase(raw.phase) || !isUint(raw.phase_ends_in_ms)) return null
  if (!isUint(raw.race_elapsed_ms) || raw.race_elapsed_ms > 86_400_000 || !(raw.host === null || isSeat(raw.host)) || raw.max_players !== MAX_PLAYERS) return null
  if (typeof raw.course !== 'string' || raw.course.length > 32) return null
  const { seats, event } = raw
  if (!isObject(seats) || !isObject(event)) return null
  if (!SEATS.every(seat => validSeat(seats[seat], 32))) return null
  if (!(raw.winner === '' || isSeat(raw.winner)) || !isUint(event.seq) || !EVENTS.includes(event.kind as string)) return null
  if (!(event.seat === '' || isSeat(event.seat))) return null
  return raw as RoomState
}
