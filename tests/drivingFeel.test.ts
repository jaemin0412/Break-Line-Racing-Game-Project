import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import type { Rules } from '../src/net/protocol'
import { crossfadeLoop } from '../src/engine/audio'
import { musicStep, STEPS_PER_BAR } from '../src/engine/music'
import { CornerMap } from '../src/game/cornerPreview'
import { Gearbox } from '../src/game/gearbox'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import { SteeringRamp } from '../src/game/steering'
import { DEFAULT_TRACK, GUARDRAIL_OFFSET, Track } from '../src/game/track'
import { getTimeAttackTrack, TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'

const STEP = 1 / 60
const rules = rulesJson as unknown as Omit<Rules, 'track'>

describe('vehicle rules', () => {
  it('keeps the kart on the base rules and trades speed for grip on the others', () => {
    const kart = vehicleRules(rules, 'kart')
    const bike = vehicleRules(rules, 'bike')
    const atv = vehicleRules(rules, 'atv')
    expect(kart).toMatchObject(rules.car)
    expect(bike.maxSpeed).toBeGreaterThan(kart.maxSpeed)
    expect(bike.grip).toBeLessThan(kart.grip)
    expect(atv.maxSpeed).toBeLessThan(kart.maxSpeed)
    expect(atv.grip).toBeGreaterThan(kart.grip)
  })

  it('treats every vehicle the same when the server sends no tuning', () => {
    expect(vehicleRules({ car: rules.car }, 'bike')).toEqual(vehicleRules({ car: rules.car }, 'atv'))
  })
})

describe('steering ramp', () => {
  it('reaches full lock in about a tenth of a second and releases faster', () => {
    const ramp = new SteeringRamp()
    expect(ramp.advance(1, true, STEP)).toBeLessThan(0.25)
    for (let i = 0; i < 5; i += 1) ramp.advance(1, true, STEP)
    expect(ramp.value).toBeCloseTo(1, 5)
    for (let i = 0; i < 5; i += 1) ramp.advance(0, true, STEP)
    expect(ramp.value).toBe(0)
  })

  it('passes analog input straight through', () => {
    expect(new SteeringRamp().advance(-0.63, false, STEP)).toBe(-0.63)
  })
})

describe('render pose', () => {
  it('blends the last two steps and does not smear a teleport', () => {
    const track = new Track(DEFAULT_TRACK)
    const start = track.pointAt(0, 0)
    const car = new OwnCar()
    car.place(start.x, start.z, start.yaw)
    expect(car.renderPose(0)).toEqual({ x: start.x, z: start.z, yaw: start.yaw })
    car.vx = Math.sin(start.yaw) * 30
    car.vz = Math.cos(start.yaw) * 30
    car.capture()
    car.step(STEP, IDLE_INPUT, track, rules.car)
    const half = car.renderPose(0.5)
    expect(half.x).toBeCloseTo((start.x + car.x) / 2)
    expect(half.z).toBeCloseTo((start.z + car.z) / 2)
    expect(car.renderPose(1)).toEqual({ x: car.x, z: car.z, yaw: car.yaw })
  })
})

describe('gearbox', () => {
  it('climbs through six gears, dropping rpm at each shift, without hunting', () => {
    const box = new Gearbox()
    let shifts = 0
    for (let ratio = 0; ratio <= 1; ratio += 0.002) if (box.update(ratio, 1, STEP)) {
      shifts += 1
      expect(box.shifting).toBe(true)
    }
    expect(shifts).toBe(5)
    expect(box.gear).toBe(6)
    const steady = new Gearbox()
    let changes = 0
    let gear = steady.gear
    for (let i = 0; i < 600; i += 1) {
      steady.update(0.378 + Math.sin(i) * 0.006, 1, STEP)
      if (steady.gear !== gear) { changes += 1; gear = steady.gear }
      expect(steady.rpm).toBeGreaterThan(0)
      expect(steady.rpm).toBeLessThanOrEqual(1)
    }
    expect(changes).toBeLessThanOrEqual(3)
  })
})

describe('corner preview', () => {
  it('announces the side the road actually bends to', () => {
    for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const track = new Track(data)
      const map = new CornerMap(track)
      expect(map.corners.length, data.id).toBeGreaterThan(3)
      for (const corner of map.corners) {
        const s = (corner.start - 5 + track.length) % track.length
        const preview = map.ahead(s, 60)!
        const before = track.pointAt(corner.start - 5, 0)
        const after = track.pointAt(corner.end + 5, 0)
        // yaw 0에서 +X가 화면 왼쪽이므로, 코너 뒤의 점이 +X 쪽이면 왼쪽 코너다.
        const left = (after.x - before.x) * Math.cos(before.yaw) - (after.z - before.z) * Math.sin(before.yaw)
        if (Math.abs(corner.turn) < 2.6 && preview.distance > 4) expect(preview.direction, `${data.id} ${corner.start}`).toBe(left > 0 ? 'left' : 'right')
      }
    }
  })

  it('stays quiet when nothing starts within range', () => {
    const track = new Track(DEFAULT_TRACK)
    const map = new CornerMap(track)
    expect(map.ahead(map.corners[0].start + 0.5, 0.1)).toBeNull()
  })
})

describe('neon jetty start', () => {
  it('leaves room for the inner guardrail in the final hairpin', () => {
    const track = new Track(getTimeAttackTrack('neon-jetty'))
    const { samples } = track
    for (let i = 0; i < samples.length; i += 1) {
      if (samples[i].s > 60 && samples[i].s < track.length - 60) continue
      const a = samples[i]
      const b = samples[(i + 3) % samples.length]
      const turn = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz))
      const radius = 3 * track.length / samples.length / Math.max(turn, 1e-6)
      expect(radius, `s=${a.s}`).toBeGreaterThan(track.halfWidth + GUARDRAIL_OFFSET)
    }
  })

  it('knows which roadside points lie on another stretch of road', () => {
    const track = new Track(getTimeAttackTrack('neon-jetty'))
    const point = track.pointAt(200, 0)
    expect(track.overRoad(point.x, point.z)).toBe(true)
    expect(track.overRoad(400, 400, 5)).toBe(false)
  })
})

describe('audio helpers', () => {
  it('joins the end of a loop to its beginning', () => {
    const input = Float32Array.from({ length: 1000 }, (_, i) => i)
    const loop = crossfadeLoop(input, 50, 100)
    expect(loop.length).toBe(800)
    // 첫 샘플은 마지막 샘플 바로 다음 값이어야 이음매가 들리지 않는다.
    expect(loop[0]).toBeCloseTo(loop[loop.length - 1] + 1, 3)
    expect(crossfadeLoop(new Float32Array(100), 50, 100).length).toBe(100)
  })

  it('adds drums and bass only while driving', () => {
    const steps = Array.from({ length: STEPS_PER_BAR * 4 }, (_, i) => i)
    expect(steps.some(i => { const s = musicStep(i, false); return s.kick || s.snare || s.hat > 0 || s.bass > 0 })).toBe(false)
    expect(steps.filter(i => musicStep(i, true).kick).length).toBe(16)
    expect(steps.some(i => musicStep(i, true).bass > 0)).toBe(true)
  })
})
