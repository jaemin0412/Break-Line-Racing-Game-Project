import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { DEFAULT_TRACK, GUARDRAIL_OFFSET, Track } from '../src/game/track'
import { BOOST_DURATION, IDLE_INPUT, OwnCar, speedKmh, type CarInput } from '../src/game/localCar'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'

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

const throttle = (steer = 0, handbrake = false): CarInput => ({ ...IDLE_INPUT, throttle: 1, steer, handbrake, handbrakeStrength: handbrake ? 1 : 0 })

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

  it('applies an authoritative collision velocity and damped yaw impulse', () => {
    const car = onGrid()
    car.applyImpact({ x: -0.2, z: 0.1 }, { vx: 5, vz: -2, yaw: 0.6 })
    expect(car.x).toBeCloseTo(track.pointAt(0, 0).x - 0.2)
    expect(car.vx).toBeCloseTo(5)
    expect(car.vz).toBeCloseTo(-2)
    expect(car.yawVelocity).toBeCloseTo(0.6)
    const yaw = car.yaw
    car.step(STEP, IDLE_INPUT, track, rules)
    expect(car.yaw).not.toBe(yaw)
    expect(car.yawVelocity).toBeLessThan(0.6)
  })

  it('climbs slower and descends faster under the same throttle', () => {
    const course = new Track(TIME_ATTACK_TRACKS[0])
    const runAtGrade = (gradeSign: 1 | -1): number => {
      const sample = course.samples.find(point => gradeSign > 0 ? point.grade > 0.04 : point.grade < -0.04)!
      const yaw = Math.atan2(sample.tx, sample.tz)
      const car = new OwnCar()
      car.place(sample.x, sample.z, yaw)
      car.vx = Math.sin(yaw) * 10
      car.vz = Math.cos(yaw) * 10
      car.forward = 10
      car.step(STEP, throttle(), course, rules)
      return car.forward
    }
    expect(runAtGrade(1)).toBeLessThan(runAtGrade(-1))
  })

  it('reaches a top speed set by the server rules', () => {
    expect(rules.maxSpeed).toBe(52)
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    for (let t = 0; t < 8; t += STEP) car.step(STEP, throttle(), wide, rules)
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

  it('turns toward the chase camera screen side requested by the steering input', () => {
    const start = track.pointAt(0, 0)
    const screenRight = (car: OwnCar) => (car.x - start.x) * -Math.cos(start.yaw) + (car.z - start.z) * Math.sin(start.yaw)
    const right = onGrid()
    drive(right, throttle(1), 0.35)
    const left = onGrid()
    drive(left, throttle(-1), 0.35)
    expect(right.yaw).toBeLessThan(start.yaw)
    expect(left.yaw).toBeGreaterThan(start.yaw)
    expect(screenRight(right)).toBeGreaterThan(0.02)
    expect(screenRight(left)).toBeLessThan(-0.02)
  })

  it('has no steering authority at a standstill', () => {
    const car = onGrid()
    drive(car, { ...IDLE_INPUT, steer: 1 }, 0.5)
    expect(car.yaw).toBeCloseTo(track.pointAt(0, 0).yaw, 4)
  })

  it('slides more with the handbrake than with grip', () => {
    const gripped = onGrid()
    drive(gripped, throttle(1), 1.5)
    const grippedLateral = Math.abs(gripped.lateral)
    const drifting = onGrid()
    drive(drifting, throttle(1, true), 1.5)
    expect(Math.abs(drifting.lateral)).toBeGreaterThan(grippedLateral * 1.5)
  })

  it('누르는 순간 확 꺾이지 않고, 세게 누를수록 더 꺾인다', () => {
    const wide = wideTrack()
    const start = wide.pointAt(0, 0)
    const turnAfter = (strength: number, seconds: number): number => {
      const car = new OwnCar()
      car.place(start.x, start.z, start.yaw)
      car.vx = Math.sin(start.yaw) * 24
      car.vz = Math.cos(start.yaw) * 24
      car.forward = 24
      for (let t = 0; t < seconds; t += STEP) car.step(STEP, {
        ...IDLE_INPUT, steer: 0.8, handbrake: true, handbrakeStrength: strength,
      }, wide, rules)
      return car.yaw - start.yaw
    }

    for (const strength of [0.35, 1]) expect(Math.abs(turnAfter(strength, STEP))).toBeLessThanOrEqual(Math.abs(turnAfter(0, STEP)) * 1.02)
    const gentle = turnAfter(0.35, 1.4)
    expect(Math.abs(gentle)).toBeGreaterThan(Math.abs(turnAfter(0, 1.4)) * 0.8)
    expect(Math.abs(gentle)).toBeLessThan(Math.abs(turnAfter(1, 1.4)))
  })

  it('깊게 누를수록 차가 더 꺾이고 게이지가 더 차며, 오래 눌러도 돌아 버리지 않는다', () => {
    const wide = wideTrack()
    const start = wide.pointAt(0, 0)
    const drift = (strength: number, seconds = 0.8) => {
      const car = new OwnCar()
      car.place(start.x, start.z, start.yaw)
      car.vx = Math.sin(start.yaw) * 30
      car.vz = Math.cos(start.yaw) * 30
      for (let t = 0; t < seconds; t += STEP) car.step(STEP, { ...throttle(1, true), handbrakeStrength: strength }, wide, { ...rules, maxSpeed: 40 })
      return { angle: Math.abs(Math.atan2(car.lateral, car.forward)) * 180 / Math.PI, charge: car.driftCharge }
    }
    const [light, middle, deep] = [0.25, 0.6, 1].map(strength => drift(strength))
    expect(middle.angle).toBeGreaterThan(light.angle + 8)
    expect(deep.angle).toBeGreaterThan(middle.angle + 8)
    const [lightCharge, middleCharge, deepCharge] = [0.25, 0.6, 1].map(strength => drift(strength, 0.4).charge)
    expect(middleCharge).toBeGreaterThan(lightCharge * 1.2)
    expect(deepCharge).toBeGreaterThan(middleCharge * 1.2)
    expect(drift(1, 1.4).angle).toBeLessThan(62)
  })

  it('stores drift charge and spends it when boost is pressed', () => {
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    for (let t = 0; t < 0.8; t += STEP) car.step(STEP, throttle(1, true), wide, rules)
    expect(car.driftCharge).toBeGreaterThan(0.35)

    // 놓은 뒤 저절로 끌리는 동안에도 차고, 풀리면 부스터가 된다.
    for (let t = 0; t < 0.9; t += STEP) car.step(STEP, throttle(), wide, rules)
    expect(car.driftCharge).toBe(0)
    expect(car.boostSlots).toBe(1)
    expect(car.boostCharge).toBeLessThan(0.02)

    const speedBeforeBoost = car.forward
    car.step(STEP, { ...throttle(), boost: true }, wide, rules)
    const remaining = car.boostRemaining
    expect(car.boostSlots).toBe(0)
    expect(remaining).toBeCloseTo(BOOST_DURATION - STEP, 5)
    for (let t = 0; t < 0.3; t += STEP) car.step(STEP, { ...throttle(), boost: true }, wide, rules)
    expect(car.boostRemaining).toBeLessThan(remaining)
    expect(car.boostRemaining).toBeGreaterThan(0)
    expect(car.forward).toBeGreaterThan(speedBeforeBoost + 3)
  })

  it('accumulates brief drifts into at most two boost slots', () => {
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    for (let t = 0; t < 2; t += STEP) car.step(STEP, throttle(), wide, rules)

    const briefDrift = () => {
      for (let t = 0; t < 0.16; t += STEP) car.step(STEP, throttle(0.25, true), wide, rules)
      // 이어 걸면 게이지가 더 차므로, 한 번씩 끊어서 건다.
      for (let t = 0; t < 0.6; t += STEP) car.step(STEP, throttle(), wide, rules)
    }
    briefDrift()
    briefDrift()
    expect(car.boostSlots).toBe(0)
    expect(car.boostCharge).toBeGreaterThan(0.8)
    car.step(STEP, { ...throttle(), boost: true }, wide, rules)
    expect(car.boostRemaining).toBe(0)
    car.step(STEP, throttle(), wide, rules)

    briefDrift()
    expect(car.boostSlots).toBe(1)
    expect(car.boostCharge).toBeGreaterThan(0.25)
    const fullDrift = () => {
      for (let t = 0; t < 0.55; t += STEP) car.step(STEP, throttle(0.25, true), wide, rules)
      car.step(STEP, throttle(), wide, rules)
    }
    fullDrift()
    fullDrift()
    expect(car.boostSlots).toBe(2)
    expect(car.boostCharge).toBe(0)
    fullDrift()
    expect(car.boostSlots).toBe(2)
    expect(car.boostCharge).toBe(0)
  })

  it('spends one slot per fresh boost press without auto-spending the next', () => {
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    for (let t = 0; t < 2; t += STEP) car.step(STEP, throttle(), wide, rules)
    const fullDrift = () => {
      for (let t = 0; t < 0.95; t += STEP) car.step(STEP, throttle(0.25, true), wide, rules)
      car.step(STEP, throttle(), wide, rules)
    }
    fullDrift()
    fullDrift()
    for (let t = 0; t < 0.9; t += STEP) car.step(STEP, throttle(), wide, rules)
    expect(car.boostSlots).toBe(2)

    const boost = { ...throttle(), boost: true }
    car.step(STEP, boost, wide, rules)
    expect(car.boostSlots).toBe(1)
    expect(car.boostRemaining).toBeCloseTo(BOOST_DURATION - STEP, 5)
    for (let t = 0; t < BOOST_DURATION + 0.1; t += STEP) car.step(STEP, boost, wide, rules)
    expect(car.boostRemaining).toBe(0)
    expect(car.boostSlots).toBe(1)

    car.step(STEP, throttle(), wide, rules)
    car.step(STEP, boost, wide, rules)
    expect(car.boostSlots).toBe(0)
    expect(car.boostRemaining).toBeCloseTo(BOOST_DURATION - STEP, 5)
  })

  it('keeps a launch boost for three seconds without spending stored slots', () => {
    const wide = wideTrack()
    const car = new OwnCar()
    const start = wide.pointAt(0, 0)
    car.place(start.x, start.z, start.yaw)
    car.boostSlots = 2
    car.activateLaunchBoost()
    car.step(STEP, throttle(), wide, rules)
    expect(car.boostRemaining).toBeCloseTo(3 - STEP, 5)
    expect(car.boostSlots).toBe(2)
    for (let t = STEP; t < 2.95; t += STEP) car.step(STEP, throttle(), wide, rules)
    expect(car.boostRemaining).toBeGreaterThan(0)
    for (let t = 0; t < 0.12; t += STEP) car.step(STEP, throttle(), wide, rules)
    expect(car.boostRemaining).toBe(0)
    expect(car.boostSlots).toBe(2)
  })

  it('keeps the car inside the guardrails and reports the hit', () => {
    const course = wideTrack()
    const start = course.pointAt(0, course.halfWidth + 4)
    const car = new OwnCar()
    car.place(start.x, start.z, start.yaw)
    const wall = car.step(STEP, IDLE_INPUT, course, rules)
    expect(wall).toBeGreaterThanOrEqual(0)
    const near = course.nearest(car.x, car.z)
    expect(Math.abs(near.lateral)).toBeLessThanOrEqual(course.halfWidth + GUARDRAIL_OFFSET - rules.carRadius + 1e-6)
  })

  it('allows the car onto kerbs and runoff instead of colliding at the painted road edge', () => {
    const course = wideTrack()
    const start = course.pointAt(0, course.halfWidth + 0.5)
    const car = new OwnCar()
    car.place(start.x, start.z, start.yaw)
    car.step(STEP, IDLE_INPUT, course, rules)
    const near = course.nearest(car.x, car.z)
    expect(Math.abs(near.lateral)).toBeGreaterThan(course.halfWidth - rules.carRadius)
    expect(Math.abs(near.lateral)).toBeLessThanOrEqual(course.halfWidth + GUARDRAIL_OFFSET - rules.carRadius)
  })

  it('prevents high-speed boundary penetration on every time-attack circuit', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      const sample = course.samples[Math.floor(course.samples.length * 0.17)]
      const limit = course.halfWidth + GUARDRAIL_OFFSET - rules.carRadius
      const yaw = Math.atan2(sample.rx, sample.rz)
      const car = new OwnCar()
      car.place(sample.x + sample.rx * (limit - 0.25), sample.z + sample.rz * (limit - 0.25), yaw)
      car.vx = Math.sin(yaw) * rules.maxSpeed
      car.vz = Math.cos(yaw) * rules.maxSpeed
      car.forward = rules.maxSpeed
      car.step(0.05, IDLE_INPUT, course, rules)
      expect(Math.abs(course.nearest(car.x, car.z).lateral), data.id).toBeLessThanOrEqual(limit + 1e-6)
    }
  })

  it('loses speed into a wall instead of gaining it', () => {
    const course = wideTrack()
    const limit = course.halfWidth + GUARDRAIL_OFFSET - rules.carRadius
    const start = course.pointAt(0, limit - 0.1)
    const car = new OwnCar()
    car.place(start.x, start.z, start.yaw)
    // Drive straight at the wall: the car is already angled across the track.
    car.yaw += Math.PI / 2
    for (let elapsed = 0; elapsed < 1.2; elapsed += STEP) car.step(STEP, throttle(), course, rules)
    expect(Math.hypot(car.vx, car.vz)).toBeLessThan(rules.maxSpeed)
    expect(Math.abs(course.nearest(car.x, car.z).lateral)).toBeLessThanOrEqual(limit + 1e-6)
  })

  it('resets onto the centreline, facing along the track', () => {
    const car = onGrid(track.halfWidth - 1)
    drive(car, throttle(1), 1.5)
    car.reset(track)
    const near = track.nearest(car.x, car.z)
    expect(near.distance).toBeLessThan(1.5)
    expect(Math.abs(car.forward)).toBeLessThan(1e-6)
    expect(car.yaw).toBeCloseTo(Math.atan2(near.tx, near.tz), 6)
  })

  it('resets to the active shortcut layer when routes overlap in X-Z', () => {
    const course = new Track(TIME_ATTACK_TRACKS.find(item => item.id === 'sunset-coast')!)
    const route = course.shortcuts[0]
    const sample = route.samples[Math.floor(route.samples.length * 0.58)]
    const car = new OwnCar()
    car.place(sample.x + 0.18, sample.z - 0.12, 0)
    car.reset(course, route.id)
    expect(course.nearest(car.x, car.z, route.id).pathId).toBe(route.id)
    expect(Math.hypot(car.x - sample.x, car.z - sample.z)).toBeLessThan(1.5)
  })

  it('본선에서 지름길로 들어가 다시 본선으로 나올 때까지 벽에 걸리거나 튀지 않는다', () => {
    for (const data of TIME_ATTACK_TRACKS) for (let n = 0; n < 3; n += 1) {
      const course = new Track(data)
      const route = course.shortcuts[n]
      const line = [
        ...Array.from({ length: 30 }, (_, i) => course.pointAt(route.fromS - 30 + i, route.joinSide * route.joinOffset)),
        ...route.samples,
        ...Array.from({ length: 30 }, (_, i) => course.pointAt(route.toS + 1 + i, route.joinSide * route.joinOffset)),
      ]
      const car = new OwnCar()
      const start = course.pointAt(route.fromS - 30, route.joinSide * route.joinOffset)
      car.place(start.x, start.z, start.yaw)
      let at = 0
      let path = course.id
      const paths = [path]
      let wall = 0
      let height = course.nearest(car.x, car.z, path).y
      for (let t = 0; t < 30 && at < line.length - 8; t += STEP) {
        while (at < line.length - 1 && Math.hypot(line[at + 1].x - car.x, line[at + 1].z - car.z) <= Math.hypot(line[at].x - car.x, line[at].z - car.z)) at += 1
        const aim = line[Math.min(line.length - 1, at + 7)]
        const error = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw
        const steer = Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 2.5))
        const before = { x: car.x, z: car.z }
        // 점프대 앞까지는 천천히, 그다음은 부스터로 건넌다.
        const near = course.nearest(car.x, car.z, path)
        const jumping = path === route.id && near.pathS > route.jump!.takeoffS - 45 && near.pathS < route.jump!.takeoffS
        if (jumping && car.boostRemaining <= 0) car.boostSlots = 1
        // 내려앉은 뒤에는 바로 이어지는 코너에 맞춰 줄인다.
        const landed = at > 30 + route.jump!.landS
        wall = Math.max(wall, car.step(STEP, { ...throttle(steer), throttle: jumping || car.forward < 15 ? 1 : 0, brake: landed && car.forward > 26 ? 1 : 0, boost: jumping }, course, rules, path))
        expect(Math.hypot(car.x - before.x, car.z - before.z), `${data.id} 순간 이동`).toBeLessThan(1.1)
        const surface = course.nearest(car.x, car.z, path)
        path = surface.pathId
        // 다시 겹친 합류 구간은 한 노면이라 잠깐 본선으로 잡혀도 된다.
        const merging = at - 30 > route.clearTo && path === route.id
        if (path !== paths[paths.length - 1] && !merging) paths.push(path)
        expect(Math.abs(surface.y - height), `${data.id} 높이`).toBeLessThan(Math.max(0.25, car.forward * STEP * 0.47))
        height = surface.y
      }
      expect(at, data.id).toBeGreaterThanOrEqual(line.length - 8)
      expect(wall, `${data.id} 벽`).toBe(0)
      expect(paths, data.id).toEqual([course.id, route.id, course.id])
    }
  }, 60_000)

  it('caps a long frame instead of teleporting', () => {
    const car = onGrid()
    car.step(2, throttle(), track, rules)
    expect(Math.hypot(car.vx, car.vz)).toBeLessThan(rules.maxSpeed * 0.06)
  })
})
