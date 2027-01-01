import { describe, expect, it } from 'vitest'
import { IDLE_INPUT, OwnCar, type CarInput } from '../src/game/localCar'
import { easeDraft, slipstream } from '../src/game/slipstream'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { vehicleRules } from '../src/game/vehicles'
import { StuckDetector } from '../src/game/wrongWay'
import type { Rules } from '../src/net/protocol'
import rulesJson from '../shared/rules.json'

const track = new Track(DEFAULT_TRACK)
const rules = { ...vehicleRules(rulesJson as unknown as Rules, 'kart'), maxSpeed: 50 }
const gas: CarInput = { ...IDLE_INPUT, throttle: 1 }

/** 힘만 보려고 벽과 경사가 없는 평지를 달린다. */
const open = { id: 'open', nearest: () => ({ grade: 0, lateral: 0, halfWidth: 1e6 }) } as unknown as Track
function carAt(speed: number): OwnCar {
  const car = new OwnCar()
  car.place(0, 0, 0)
  car.vz = car.forward = speed
  return car
}
const run = (car: OwnCar, seconds: number, input = gas) => { for (let t = 0; t < seconds; t += 1 / 60) car.step(1 / 60, input, open, rules) }

describe('slipstream', () => {
  const me = { x: 0, z: 0, vx: 0, vz: 40 }
  it('works only close behind a car going the same way', () => {
    expect(slipstream(me, [{ x: 0, z: 8, vx: 0, vz: 40 }])).toBeGreaterThan(0.85)
    expect(slipstream(me, [{ x: 0, z: 22, vx: 0, vz: 40 }])).toBeLessThan(0.75)
    for (const other of [
      { x: 0, z: 45, vx: 0, vz: 40 }, { x: 6, z: 8, vx: 0, vz: 40 }, { x: 0, z: -8, vx: 0, vz: 40 },
      { x: 0, z: 8, vx: 0, vz: -40 }, { x: 0, z: 8, vx: 0, vz: 2 },
    ]) expect(slipstream(me, [other])).toBe(0)
    expect(slipstream({ ...me, vz: 10 }, [{ x: 0, z: 8, vx: 0, vz: 20 }])).toBe(0)
  })

  it('builds up, lingers and raises the top speed', () => {
    expect(easeDraft(0, 1, 0.1)).toBeCloseTo(0.1 / 0.45)
    expect(easeDraft(1, 0, 0.1)).toBeGreaterThan(0.85)
    const drafting = carAt(50)
    drafting.draft = 1
    run(drafting, 2)
    const alone = carAt(50)
    run(alone, 2)
    expect(alone.forward).toBeLessThanOrEqual(50)
    expect(drafting.forward).toBeGreaterThan(51.5)
    expect(drafting.forward).toBeLessThanOrEqual(53.01)
  })
})

describe('mini turbo', () => {
  it('pushes longer after a deeper drift and not after a tap', () => {
    const release = (charge: number) => {
      const car = carAt(35)
      Object.assign(car, { drifting: true, driftSide: 1, driftStrength: 0.001, driftLocked: true })
      car.driftCharge = charge
      car.step(1 / 60, { ...gas, steer: -1 }, open, rules)
      return car.turboRemaining
    }
    expect(release(0.3)).toBe(0)
    expect(release(0.5)).toBeGreaterThan(0.4)
    expect(release(1)).toBeGreaterThan(0.85)
  })

  it('never stacks above the boost limits the record check uses', () => {
    const car = carAt(30)
    Object.assign(car, { boostRemaining: 3, turboRemaining: 3, draft: 1 })
    const before = car.forward
    run(car, 0.5)
    expect(car.forward - before).toBeLessThan((rules.accel + 22) * 0.52)
    run(car, 2)
    expect(car.forward).toBeLessThanOrEqual(50 * 1.24 + 1e-6)
  })
})

it('eases back to the normal top speed after a boost', () => {
  const car = carAt(60)
  car.step(1 / 60, gas, open, rules)
  expect(car.forward).toBeGreaterThan(59)
  run(car, 2)
  expect(car.forward).toBeLessThanOrEqual(50)
})

it('scrubs less speed for a graze than for a hard hit', () => {
  const hit = (outward: number) => {
    const at = track.pointAt(0, 0)
    const near = track.nearest(at.x, at.z)
    const car = new OwnCar()
    car.place(near.cx + near.rx * 40, near.cz + near.rz * 40, at.yaw)
    car.vx = near.tx * 40 + near.rx * outward
    car.vz = near.tz * 40 + near.rz * outward
    car.step(1 / 120, IDLE_INPUT, track, rules)
    const edge = track.nearest(car.x, car.z)
    return car.vx * edge.tx + car.vz * edge.tz
  }
  expect(hit(1)).toBeGreaterThan(hit(14) + 1)
  expect(hit(1)).toBeGreaterThan(38.5)
})

it('keeps stored boosts when returning to the track', () => {
  const car = carAt(3)
  Object.assign(car, { boostSlots: 2, boostCharge: 0.4, boostRemaining: 1, turboRemaining: 1 })
  car.reset(track, track.id, 8)
  expect(car).toMatchObject({ boostSlots: 2, boostCharge: 0.4, boostRemaining: 0, turboRemaining: 0 })
  expect(Math.hypot(car.vx, car.vz)).toBeCloseTo(8)
})

it('suggests a reset only after pushing without moving', () => {
  const stuck = new StuckDetector()
  stuck.update(0, 0, 5)
  expect(stuck.active).toBe(false)
  for (let i = 0; i < 13; i += 1) stuck.update(0.5, 1, 0.1)
  expect(stuck.active).toBe(true)
  stuck.update(8, 1, 0.1)
  expect(stuck.active).toBe(false)
})

it('turns as tightly in a deep drift while boosting as without a boost', () => {
  for (const vehicle of ['kart', 'formula', 'aero', 'turbo'] as const) {
    const own = { ...vehicleRules(rulesJson as unknown as Rules, vehicle), maxSpeed: 50 }
    /** 진행 방향이 90도 꺾일 때까지 앞으로 밀려 나간 거리. */
    const reach = (boosting: boolean) => {
      const car = carAt(boosting ? 55 : 47.5)
      if (boosting) car.boostRemaining = 3
      for (let t = 1; t <= 180 && car.vz > 0; t += 1) {
        car.step(1 / 60, { ...gas, steer: -1, handbrake: true, handbrakeStrength: Math.min(1, 0.25 + 0.79 * t / 60) }, open, own)
      }
      expect(car.vz).toBeLessThanOrEqual(0)
      return car.z
    }
    expect(reach(true), vehicle).toBeLessThan(reach(false) * 1.1)
  }
})

describe('ending a drift', () => {
  /** 왼쪽으로 `held`초 드리프트한 뒤 Shift를 놓은 차. */
  const slide = (held: number) => {
    const car = carAt(45)
    for (let t = 1 / 60; t <= held; t += 1 / 60) car.step(1 / 60, { ...gas, steer: -1, handbrake: true, handbrakeStrength: Math.min(1, 0.25 + 0.79 * t) }, open, rules)
    return car
  }
  const release = (car: OwnCar, steer: number) => {
    let seconds = 0
    while (car.drifting && seconds < 2) { car.step(1 / 60, { ...gas, steer }, open, rules); seconds += 1 / 60 }
    return seconds
  }

  it('keeps sliding toward the drift side after Shift is released', () => {
    for (const steer of [0, -1]) {
      const car = slide(0.5)
      const { yaw } = car
      expect(release(car, steer)).toBeGreaterThan(1.9)
      expect(car.yaw).toBeGreaterThan(yaw + 0.5)
    }
  })

  it('needs counter-steering in proportion to the depth of the slide', () => {
    const [light, deep] = [slide(0.35), slide(1)]
    const lightSeconds = release(light, 1)
    const deepSeconds = release(deep, 1)
    expect(lightSeconds).toBeLessThan(0.27)
    expect(deepSeconds).toBeGreaterThan(lightSeconds * 1.6)
    expect(deepSeconds).toBeLessThan(0.5)
    expect(deep.boostSlots).toBe(1)
    expect(deep.turboRemaining).toBeGreaterThan(0)
    // 살짝만 꺾으면 그만큼 오래 걸린다.
    expect(release(slide(1), 0.5)).toBeGreaterThan(deepSeconds * 1.8)
  })

  it('lets a shallow drift end as soon as Shift is released', () => {
    const car = slide(0.25)
    expect(car.driftLocked).toBe(false)
    expect(release(car, -1)).toBeLessThan(0.02)
    expect(slide(0.4).driftLocked).toBe(true)
  })

  it('chains a second drift before the car has straightened', () => {
    const car = slide(1)
    for (let i = 0; i < 9; i += 1) car.step(1 / 60, { ...gas, steer: 1 }, open, rules)
    const left = car.driftStrength
    expect(left).toBeGreaterThan(0.4)
    expect(Math.abs(Math.atan2(car.lateral, car.forward))).toBeGreaterThan(0.2)
    const again = (steer: number, strength = 0.25) => car.step(1 / 60, { ...gas, steer, handbrake: true, handbrakeStrength: strength }, open, rules)
    again(-1)
    // 첫 드리프트의 몫은 바로 받고, 남은 깊이에서 새 드리프트가 이어진다.
    expect(car).toMatchObject({ drifting: true, driftSide: -1, boostSlots: 1, driftStrength: left })
    expect(car.turboRemaining).toBeGreaterThan(0.8)
    expect(car.driftCharge).toBeLessThan(0.05)
    for (let i = 0; i < 60; i += 1) again(-1, 1)
    expect(car.driftCharge).toBeGreaterThan(0.9)
    // 반대 방향키와 함께 다시 누르면 푸는 과정 없이 반대쪽으로 이어진다.
    car.step(1 / 60, { ...gas, steer: 0 }, open, rules)
    again(1)
    expect(car).toMatchObject({ drifting: true, driftSide: 1, driftLocked: false, boostSlots: 2 })
  })

  it('does not keep charging after Shift is released and can be cancelled', () => {
    const car = slide(0.4)
    const charge = car.driftCharge
    run(car, 0.3, { ...gas, steer: -1 })
    expect(car.driftCharge).toBe(charge)
    car.releaseDrift()
    expect(car).toMatchObject({ drifting: false, driftSide: 0, driftStrength: 0, turboRemaining: 0, boostCharge: charge })
  })
})
