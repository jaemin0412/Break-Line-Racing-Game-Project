import { describe, expect, it } from 'vitest'
import {
  BUILD,
  decode,
  generateRoom,
  MAX_MESSAGE_BYTES,
  parseEnvelope,
  sanitizeRoom,
  validRoom,
  type Pose,
  type RoomState,
  type Welcome,
} from '../src/net/protocol'

const TRACK = {
  id: 'harbor-tech-loop',
  name: '하버 테크 루프',
  width: 18,
  laps: 3,
  checkpoints: 12,
  points: [[0, 0], [40, 0], [60, 30], [40, 60], [0, 60], [-30, 40], [-40, 10], [-20, -10]] as [number, number][],
}
const CAR = {
  accel: 26, brake: 42, reverseAccel: 12, maxSpeed: 46, maxReverse: 9, drag: 0.06, rolling: 2.2,
  grip: 7.5, driftGrip: 0.95, turnRate: 2, driftTurn: 1.55, carRadius: 1.15,
}
const ROOM = 'ABC123'

const welcome = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  type: 'welcome', marker: BUILD, room: ROOM, role: 'p1', resume_token: 'x'.repeat(24),
  rules: { track: TRACK, car: CAR, collision: { restitution: 0.28, max_impulse: 12, cooldown_ms: 250, pose_grace_ms: 180 }, countdown_ms: 3000, race_timeout_ms: 45000 },
  grid: { p1: { x: 1, z: 2, yaw: 0.5 }, p2: { x: -1, z: -2, yaw: 0.5 } },
  progress: { lap: 0, cp: 11 },
  ...overrides,
})

const room = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  type: 'room', marker: BUILD, room: ROOM, seq: 4, round: 1, phase: 'live', phase_ends_in_ms: 0,
  race_elapsed_ms: 1200,
  seats: {
    p1: { connected: true, playing: true, lap: 1, cp: 3, finished: false, place: 0, time_ms: 0 },
    p2: { connected: true, playing: true, lap: 1, cp: 2, finished: false, place: 0, time_ms: 0 },
  },
  winner: '', event: { seq: 2, kind: 'start', seat: '' },
  ...overrides,
})

const pose = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  type: 'pose', marker: BUILD, room: ROOM, seat: 'p2', round: 1, seq: 9,
  x: 12, z: -4, vx: 3, vz: 20, yaw: 0.4, lap: 1, cp: 3, lat: 40,
  ...overrides,
})

describe('room codes', () => {
  it('generates six characters from an unambiguous alphabet', () => {
    const code = generateRoom(() => 0.5)
    expect(code).toHaveLength(6)
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(generateRoom()).not.toBe(generateRoom())
  })

  it('sanitizes typed codes and rejects impossible ones', () => {
    expect(sanitizeRoom(' ab-c1 23! ')).toBe('ABC123')
    expect(sanitizeRoom(null)).toBe('')
    expect(validRoom('ABC123')).toBe(true)
    expect(validRoom('ABC')).toBe(false)
    expect(validRoom('ABCDEFGHI')).toBe(false)
  })
})

describe('envelope', () => {
  it('reads the type before full validation', () => {
    expect(parseEnvelope(JSON.stringify({ type: 'room', marker: 'other' }))?.marker).toBe('other')
    expect(parseEnvelope('{"type":"unknown"}')).toBeNull()
    expect(parseEnvelope('not json')).toBeNull()
    expect(parseEnvelope(JSON.stringify({ type: 'pose', pad: 'x'.repeat(MAX_MESSAGE_BYTES) }))).toBeNull()
  })
})

describe('welcome', () => {
  it('accepts a complete message', () => {
    const message = decode(welcome(), ROOM, -1) as Welcome
    expect(message?.role).toBe('p1')
    expect(message.rules.track.laps).toBe(3)
    expect(message.grid.p2.x).toBe(-1)
    expect(message.progress.cp).toBe(11)
  })

  it('rejects another build, room or missing progress', () => {
    expect(decode(welcome({ marker: 'ring-out-v2' }), ROOM, -1)).toBeNull()
    expect(decode(welcome(), 'ZZZ999', -1)).toBeNull()
    expect(decode(welcome({ progress: undefined }), ROOM, -1)).toBeNull()
    expect(decode(welcome({ progress: { lap: -1, cp: 0 } }), ROOM, -1)).toBeNull()
  })

  it('requires a real resume token for a seat but not for a spectator', () => {
    expect(decode(welcome({ resume_token: 'short' }), ROOM, -1)).toBeNull()
    expect(decode(welcome({ role: 'spectator', resume_token: '' }), ROOM, -1)).not.toBeNull()
    expect(decode(welcome({ role: 'p3' }), ROOM, -1)).toBeNull()
  })

  it('decodes bounded shared impacts and rejects malformed corrections', () => {
    const impact = JSON.stringify({ type: 'impact', marker: BUILD, room: ROOM, round: 1, id: 1, cars: { p1: { dx: -0.5, dz: 0, dvx: -4, dvz: 0 }, p2: { dx: 0.5, dz: 0, dvx: 4, dvz: 0 } } })
    expect(decode(impact, ROOM, -1)?.type).toBe('impact')
    expect(decode(impact.replace('dvx\":-4', 'dvx\":400'), ROOM, -1)).toBeNull()
  })

  it('rejects rules that cannot describe this game', () => {
    const bad = (patch: Record<string, unknown>) => decode(welcome({ rules: { ...JSON.parse(welcome()).rules, ...patch } }), ROOM, -1)
    expect(bad({ track: { ...TRACK, points: [[0, 0], [1, 1]] } })).toBeNull()
    expect(bad({ track: { ...TRACK, laps: 0 } })).toBeNull()
    expect(bad({ car: { ...CAR, maxSpeed: 0 } })).toBeNull()
    expect(bad({ countdown_ms: 99_000 })).toBeNull()
    expect(bad({ race_timeout_ms: 10 })).toBeNull()
  })
})

describe('room state', () => {
  it('accepts a snapshot with both seats', () => {
    const message = decode(room(), ROOM, 3) as RoomState
    expect(message?.seats.p1.lap).toBe(1)
    expect(message.race_elapsed_ms).toBe(1200)
  })

  it('drops a replayed or out-of-order snapshot', () => {
    expect(decode(room(), ROOM, 4)).toBeNull()
    expect(decode(room(), ROOM, 9)).toBeNull()
  })

  it('rejects unbounded or incomplete fields', () => {
    expect(decode(room({ phase: 'racing' }), ROOM, 0)).toBeNull()
    expect(decode(room({ race_elapsed_ms: -1 }), ROOM, 0)).toBeNull()
    expect(decode(room({ race_elapsed_ms: undefined }), ROOM, 0)).toBeNull()
    expect(decode(room({ winner: 'p3' }), ROOM, 0)).toBeNull()
    expect(decode(room({ event: { seq: 1, kind: 'explode', seat: '' } }), ROOM, 0)).toBeNull()
    const seats = JSON.parse(room()).seats
    expect(decode(room({ seats: { ...seats, p2: { ...seats.p2, lap: -2 } } }), ROOM, 0)).toBeNull()
    expect(decode(room({ seats: { ...seats, p2: { ...seats.p2, cp: 32 } } }), ROOM, 0)).toBeNull()
    expect(decode(room({ seats: { p1: seats.p1 } }), ROOM, 0)).toBeNull()
  })
})

describe('pose', () => {
  it('accepts a bounded report', () => {
    expect((decode(pose(), ROOM, 0) as Pose).seat).toBe('p2')
  })

  it('accepts an optional boolean boost effect flag and rejects other types', () => {
    expect((decode(pose({ boosting: true }), ROOM, 0) as Pose).boosting).toBe(true)
    expect((decode(pose({ boosting: false }), ROOM, 0) as Pose).boosting).toBe(false)
    expect(decode(pose({ boosting: 'yes' }), ROOM, 0)).toBeNull()
    expect(decode(pose(), ROOM, 0)).not.toBeNull()
  })

  it('accepts known cosmetic vehicle IDs and rejects unknown values', () => {
    expect((decode(pose({ vehicle: 'bike' }), ROOM, 0) as Pose).vehicle).toBe('bike')
    expect((decode(pose({ vehicle: 'atv' }), ROOM, 0) as Pose).vehicle).toBe('atv')
    expect(decode(pose({ vehicle: 'truck' }), ROOM, 0)).toBeNull()
    expect(decode(pose(), ROOM, 0)).not.toBeNull()
  })

  it('rejects values a car cannot produce', () => {
    expect(decode(pose({ vx: 900 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ x: 9000 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ yaw: 40 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ lap: 100 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ cp: 32 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ lat: 5000 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ seq: -1 }), ROOM, 0)).toBeNull()
    expect(decode(pose({ seat: 'p3' }), ROOM, 0)).toBeNull()
  })
})

describe('pong and errors', () => {
  it('accepts a pong and only the known error code', () => {
    expect(decode(JSON.stringify({ type: 'pong', marker: BUILD, room: ROOM, t: 12 }), ROOM, 0)?.type).toBe('pong')
    expect(decode(JSON.stringify({ type: 'error', marker: BUILD, room: ROOM, code: 'invalid_message' }), ROOM, 0)?.type).toBe('error')
    expect(decode(JSON.stringify({ type: 'error', marker: BUILD, room: ROOM, code: 'nope' }), ROOM, 0)).toBeNull()
  })
})
