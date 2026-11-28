import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { IDLE_INPUT, OwnCar, speedKmh, type CarInput } from '../src/game/localCar'

const track = new Track(DEFAULT_TRACK)
const rules = rulesJson.car
const STEP = 1 / 60

/** A very wide circular circuit: enough room to hold full throttle without meeting a wall. */
function wideTrack(): Track {
  const points = Array.from({ length: 12 }, (_, i): [number, number] => {
    const angle = (i / 12) * Math.PI * 2
    return [Math.cos(angle) * 400, Math.sin(angle) * 400]
  })
  return new Track({ version: 1, id: 'wide', name: 'Wide', width: 800, laps: 1, checkpoints: 12, points })
}

/** Runs `seconds` of fixed steps with the same input. */
function drive(car: OwnCar, input: CarInput, seconds: number): number {
  let wall = 0
  for (let t = 0; t < seconds; t += STEP) wall = Math.max(wall, car.step(STEP, input, track, rules))
  return wall
}

const throttle = (steer = 0, handbrake = false): CarInput => ({ ...IDLE_INPUT, throttle: 1, steer, handbrake })

function onGrid(lateral = 0): OwnCar {
  const car = new OwnCar()
  const point = track.pointAt(0, lateral)
  car.place(point.x, point.z, point.yaw)
  return car
}

describe('own car', () => {
  it('accelerates from rest along its heading', () => {
    const car = onGrid()
    drive(car, throttle(), 1)
    expect(car.forward).toBeGreaterThan(8)
    expect(car.forward).toBeLessThan(rules.maxSpeed)
    expect(speedKmh(car.vx, car.vz)).toBeGreaterThan(28)
    expect(car.distance).toBeGreaterThan(3)
  })

  it('reaches a top speed set by the server rules', () => {
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    for (let t = 0; t < 12; t += STEP) car.step(STEP, throttle(), wide, rules)
    expect(car.forward).toBeGreaterThan(rules.maxSpeed * 0.9)
    expect(car.forward).toBeLessThanOrEqual(rules.maxSpeed)
  })

  it('brakes to a stop and then reverses, never past maxReverse', () => {
    const car = onGrid()
    drive(car, throttle(), 2)
    const fast = car.forward
    drive(car, { ...IDLE_INPUT, brake: 1 }, 1)
    expect(car.forward).toBeLessThan(fast)
    drive(car, { ...IDLE_INPUT, brake: 1 }, 3)
    expect(car.forward).toBeLessThan(0)
    expect(car.forward).toBeGreaterThanOrEqual(-rules.maxReverse - 0.01)
  })

  it('coasts to a stop without input', () => {
    const car = onGrid()
    drive(car, throttle(), 1)
    drive(car, IDLE_INPUT, 8)
    expect(Math.abs(car.forward)).toBeLessThan(0.2)
  })

  it('steers right for a positive steer and left for a negative one', () => {
    const right = onGrid()
    drive(right, throttle(1), 1)
    const rightYaw = right.yaw
    const left = onGrid()
    drive(left, throttle(-1), 1)
    expect(rightYaw).toBeGreaterThan(0)
    expect(left.yaw).toBeLessThan(0)
    expect(rightYaw).toBeGreaterThan(0.15)
  })

  it('has no steering authority at a standstill', () => {
    const car = onGrid()
    drive(car, { ...IDLE_INPUT, steer: 1 }, 0.5)
    expect(car.yaw).toBeCloseTo(track.pointAt(0, 0).yaw, 6)
  })

  it('slides more with the handbrake than with grip', () => {
    const gripped = onGrid()
    drive(gripped, throttle(1), 1.5)
    const grippedLateral = Math.abs(gripped.lateral)
    const drifting = onGrid()
    drive(drifting, throttle(1, true), 1.5)
    expect(Math.abs(drifting.lateral)).toBeGreaterThan(grippedLateral * 1.5)
  })

  it('keeps the car inside the walls and reports the hit', () => {
    const car = onGrid(track.halfWidth + 4)
    const wall = car.step(STEP, IDLE_INPUT, track, rules)
    expect(wall).toBeGreaterThanOrEqual(0)
    const near = track.nearest(car.x, car.z)
    expect(Math.abs(near.lateral)).toBeLessThanOrEqual(track.halfWidth - rules.carRadius + 1e-6)
  })

  it('loses speed into a wall instead of gaining it', () => {
    const car = onGrid(track.halfWidth - rules.carRadius - 0.1)
    // Drive straight at the wall: the car is already angled across the track.
    car.yaw += Math.PI / 2
    drive(car, throttle(), 1.2)
    expect(Math.hypot(car.vx, car.vz)).toBeLessThan(rules.maxSpeed)
    expect(Math.abs(track.nearest(car.x, car.z).lateral)).toBeLessThanOrEqual(track.halfWidth - rules.carRadius + 1e-6)
  })

  it('resets onto the centreline, facing along the track', () => {
    const car = onGrid(track.halfWidth - 1)
    drive(car, throttle(1), 1.5)
    car.reset(track)
    const near = track.nearest(car.x, car.z)
    expect(near.distance).toBeLessThan(1.5)
    expect(Math.abs(car.forward)).toBeLessThan(1e-6)
    const sample = track.samples[near.index]
    expect(car.yaw).toBeCloseTo(Math.atan2(sample.tx, sample.tz), 6)
  })

  it('caps a long frame instead of teleporting', () => {
    const car = onGrid()
    car.step(2, throttle(), track, rules)
    expect(Math.hypot(car.vx, car.vz)).toBeLessThan(rules.maxSpeed * 0.06)
  })
})
