import { describe, expect, it } from 'vitest'
import rules from '../shared/rules.json'
import { DEFAULT_TRACK } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { BUILD, decode, generateRoom, MAX_MESSAGE_BYTES, parseEnvelope, sanitizeRoom, validRoom, type Pose, type RoomState, type Welcome } from '../src/net/protocol'

const ROOM = 'ABC123'
const TRACK = { id: 'harbor-tech-loop', name: '하버 테크 루프', width: 18, laps: 3, checkpoints: 12, points: [[0, 0], [40, 0], [60, 30], [40, 60], [0, 60], [-30, 40], [-40, 10], [-20, -10]] as [number, number][] }
const CAR = { accel: 26, brake: 42, reverseAccel: 12, maxSpeed: 46, maxReverse: 9, drag: 0.06, rolling: 2.2, grip: 7.5, driftGrip: 0.95, turnRate: 2, driftTurn: 1.55, carRadius: 1.15 }
const seats = () => Object.fromEntries(['p1', 'p2', 'p3', 'p4'].map((seat, index) => [seat, { connected: index < 2, ready: index < 2, playing: index < 2, lap: 1, cp: 3, finished: false, place: index + 1, time_ms: 0 }]))
const grid = () => Object.fromEntries(['p1', 'p2', 'p3', 'p4'].map((seat, index) => [seat, { x: index, z: -index, yaw: 0.5 }]))
const baseWelcome = () => ({ type: 'welcome', marker: BUILD, room: ROOM, role: 'p1', host: 'p1', max_players: 4, resume_token: 'x'.repeat(24), rules: { track: TRACK, car: CAR, collision: { restitution: 0.28, max_impulse: 12, cooldown_ms: 250, pose_grace_ms: 180 }, countdown_ms: 3000, race_timeout_ms: 45000 }, grid: grid(), round: 1, phase: 'waiting', resumed: false, progress: { lap: 0, cp: 11 }, resume_pose: null })
const welcome = (overrides: Record<string, unknown> = {}) => JSON.stringify({ ...baseWelcome(), ...overrides })
const baseRoom = () => ({ type: 'room', marker: BUILD, room: ROOM, seq: 4, round: 1, phase: 'live', phase_ends_in_ms: 0, race_elapsed_ms: 1200, host: 'p1', course: 'harbor-sprint', max_players: 4, seats: seats(), winner: '', event: { seq: 2, kind: 'start', seat: '' } })
const room = (overrides: Record<string, unknown> = {}) => JSON.stringify({ ...baseRoom(), ...overrides })
const pose = (overrides: Record<string, unknown> = {}) => JSON.stringify({ type: 'pose', marker: BUILD, room: ROOM, round: 1, seq: 9, x: 12, z: -4, vx: 3, vz: 20, yaw: 0.4, lap: 1, cp: 3, lat: 40, steer: -0.2, throttle: 0.8, brake: 0, drifting: false, boosting: true, vehicle: 'kart', ...overrides })
const car = (seat: string, place: number) => ({ seat, seq: 3, x: 12, z: -4, vx: 3, vz: 20, yaw: 0.4, steer: -0.2, throttle: 0.8, brake: 0, drifting: false, boosting: true, vehicle: 'kart', lap: 1, cp: 3, lat: 20, place })

describe('room codes and envelope', () => {
  it('generates and sanitizes room codes', () => {
    expect(generateRoom(() => 0.5)).toHaveLength(6)
    expect(generateRoom(() => 0.5)).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(sanitizeRoom(' ab-c1 23! ')).toBe('ABC123')
    expect(sanitizeRoom(null)).toBe('')
    expect(validRoom('ABC123')).toBe(true)
    expect(validRoom('ABC')).toBe(false)
  })
  it('parses only bounded known envelopes', () => {
    expect(parseEnvelope(JSON.stringify({ type: 'room', marker: 'other' }))?.marker).toBe('other')
    expect(parseEnvelope('not json')).toBeNull()
    expect(parseEnvelope(JSON.stringify({ type: 'pose', pad: 'x'.repeat(MAX_MESSAGE_BYTES) }))).toBeNull()
  })
})

describe('v3 room lifecycle', () => {
  it('decodes the complete welcome, host, grid, reconnect fields and four seats', () => {
    const message = decode(welcome(), ROOM, -1) as Welcome
    expect(message.role).toBe('p1')
    expect(message.max_players).toBe(4)
    expect(message.grid.p4.x).toBe(3)
    expect(message.resume_pose).toBeNull()
  })
  it('rejects incomplete or out-of-range welcome values', () => {
    expect(decode(welcome({ marker: 'brakeline-v2' }), ROOM, -1)).toBeNull()
    expect(decode(welcome(), 'ZZZ999', -1)).toBeNull()
    expect(decode(welcome({ progress: undefined }), ROOM, -1)).toBeNull()
    expect(decode(welcome({ max_players: 8 }), ROOM, -1)).toBeNull()
    expect(decode(welcome({ role: 'p5' }), ROOM, -1)).toBeNull()
  })
  it('온라인에서 고를 수 있는 모든 코스를 받아들인다', () => {
    for (const { id, name, width, laps, checkpoints, points, heights } of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const message = baseWelcome()
      const text = welcome({ rules: { ...rules, ...message.rules, vehicles: rules.vehicles, track: { id, name, width, laps, checkpoints, points, heights } } })
      // 서버가 덧붙이는 값이 늘어도 한도를 넘지 않게 여유를 둔다.
      expect(text.length, name).toBeLessThan(MAX_MESSAGE_BYTES * 0.8)
      expect(decode(text, ROOM, -1), name).not.toBeNull()
    }
  })
  it('accepts optional vehicle tuning only when every vehicle is bounded', () => {
    const tuning = { accel: 1, brake: 1, maxSpeed: 1, grip: 1, driftGrip: 1, turnRate: 1, driftTurn: 1, driftCharge: 1, mass: 1 }
    const withVehicles = (vehicles: unknown) => {
      const message = baseWelcome()
      return decode(JSON.stringify({ ...message, rules: { ...message.rules, vehicles } }), ROOM, 0)
    }
    const all = Object.fromEntries(Object.keys(rules.vehicles).map(id => [id, tuning]))
    expect(withVehicles(all)).not.toBeNull()
    expect(withVehicles({ kart: tuning, bike: tuning })).toBeNull()
    expect(withVehicles({ ...all, bike: { ...tuning, maxSpeed: 9 } })).toBeNull()
  })

  it('validates room readiness and drops stale state sequence numbers', () => {
    const message = decode(room(), ROOM, 3) as RoomState
    expect(message.seats.p2.ready).toBe(true)
    expect(message.seats.p4.connected).toBe(false)
    expect(message.host).toBe('p1')
    expect(decode(room(), ROOM, 4)).toBeNull()
    expect(decode(room({ phase: 'racing' }), ROOM, 0)).toBeNull()
    expect(decode(room({ seats: { ...seats(), p4: { connected: false } } }), ROOM, 0)).toBeNull()
    const painted = (paint: unknown) => decode(room({ seats: { ...seats(), p1: { ...seats().p1, paint } } }), ROOM, 0)
    expect((painted('#2376ff') as RoomState).seats.p1.paint).toBe('#2376ff')
    expect(painted(null)).not.toBeNull()
    expect(painted('red')).toBeNull()
    const driven = (driver: unknown) => decode(room({ seats: { ...seats(), p1: { ...seats().p1, driver } } }), ROOM, 0)
    expect((driven('robot') as RoomState).seats.p1.driver).toBe('robot')
    expect(driven(undefined)).not.toBeNull()
    expect(driven('<b>')).toBeNull()
  })
  it('닉네임과 최고 랩, 코스 변경 메시지를 검사한다', () => {
    const named = (name: unknown) => decode(room({ seats: { ...seats(), p1: { ...seats().p1, name, best_lap_ms: 41_200 } } }), ROOM, 0) as RoomState | null
    expect(named('번개')?.seats.p1.name).toBe('번개')
    expect(named(null)).not.toBeNull()
    expect(named('x'.repeat(60))).toBeNull()
    expect(decode(room({ course: 3 }), ROOM, 0)).toBeNull()
    const { rules } = baseWelcome()
    const course = { type: 'course', marker: BUILD, room: ROOM, rules, grid: grid() }
    expect(decode(JSON.stringify(course), ROOM, -1)?.type).toBe('course')
    expect(decode(JSON.stringify({ ...course, grid: null }), ROOM, -1)).toBeNull()
  })
  it('rejects invalid finish events and ranks', () => {
    expect(decode(room({ winner: 'p5' }), ROOM, 0)).toBeNull()
    expect(decode(room({ event: { seq: 1, kind: 'explode', seat: '' } }), ROOM, 0)).toBeNull()
    expect(decode(room({ seats: { ...seats(), p1: { ...seats().p1, place: 9 } } }), ROOM, 0)).toBeNull()
  })
})

describe('inputs and snapshots', () => {
  it('accepts bounded inputs and rejects unknown vehicle/input fields', () => {
    expect((decode(pose(), ROOM, 0) as Pose).throttle).toBe(0.8)
    expect(decode(pose({ vehicle: 'truck' }), ROOM, 0)).toBeNull()
    expect(decode(pose({ steer: 2 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ drifting: 'yes' }), ROOM, 0)).toBeNull()
    expect(decode(pose({ x: 9999 }), ROOM, 0)).toBeNull()
  })
  it('decodes timestamped fixed-rate snapshots of every seat', () => {
    const snapshot = JSON.stringify({ type: 'snapshot', marker: BUILD, room: ROOM, frame: 12, round: 1, server_time_ms: 123456, cars: { p1: car('p1', 1), p2: car('p2', 2), p3: null, p4: null } })
    expect(decode(snapshot, ROOM, -1)?.type).toBe('snapshot')
    expect(decode(snapshot.replace('server_time_ms":123456', 'server_time_ms":-1'), ROOM, -1)).toBeNull()
  })
})

describe('collision, ping and errors', () => {
  it('validates one bounded, timestamped collision event and its two impulses', () => {
    const collision = { type: 'race:collision', marker: BUILD, room: ROOM, round: 1, collisionId: '1:5', serverTime: 123456,
      carAId: 'p1', carBId: 'p2', contactPoint: { x: 12, z: -4 },
      impulseA: { vx: -8, vz: 0, yaw: -0.2, roll: -0.1 }, impulseB: { vx: 8, vz: 0, yaw: 0.2, roll: 0.1 },
      separationA: { x: -0.2, z: 0 }, separationB: { x: 0.2, z: 0 }, severity: 0.7 }
    expect(decode(JSON.stringify(collision), ROOM, -1)?.type).toBe('race:collision')
    expect(decode(JSON.stringify({ ...collision, carBId: 'p1' }), ROOM, -1)).toBeNull()
    expect(decode(JSON.stringify({ ...collision, severity: 1.1 }), ROOM, -1)).toBeNull()
    expect(decode(JSON.stringify({ ...collision, impulseA: { ...collision.impulseA, yaw: 4 } }), ROOM, -1)).toBeNull()
    expect(decode(JSON.stringify({ type: 'pong', marker: BUILD, room: ROOM, t: 12, server_time_ms: 100 }), ROOM, -1)?.type).toBe('pong')
    expect(decode(JSON.stringify({ type: 'pong', marker: BUILD, room: ROOM, t: 12 }), ROOM, -1)).toBeNull()
  })
  it('accepts only known error codes', () => {
    expect(decode(JSON.stringify({ type: 'error', marker: BUILD, room: ROOM, code: 'room_locked' }), ROOM, -1)?.type).toBe('error')
    expect(decode(JSON.stringify({ type: 'error', marker: BUILD, room: ROOM, code: 'nope' }), ROOM, -1)).toBeNull()
  })
})
