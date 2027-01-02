import { describe, expect, it } from 'vitest'
import { IDLE_INPUT, OwnCar, type CarInput } from '../src/game/localCar'
import { SteeringRamp } from '../src/game/steering'
import { easeDraft, slipstream } from '../src/game/slipstream'
import { CornerMap } from '../src/game/cornerPreview'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'
import { StuckDetector } from '../src/game/wrongWay'
import type { Rules } from '../src/net/protocol'
import rulesJson from '../shared/rules.json'

const track = new Track(DEFAULT_TRACK)
const rules = { ...vehicleRules(rulesJson as unknown as Rules, 'kart'), maxSpeed: 50 }
const gas: CarInput = { ...IDLE_INPUT, throttle: 1 }

/** 힘만 보려고 벽과 경사가 없는 평지를 달린다. */
const open = { id: 'open', nearest: () => ({ grade: 0, lateral: 0, halfWidth: 1e6 }), gapAt: () => null } as unknown as Track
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

describe('instant boost', () => {
  /** 모은 게이지가 `charge`인 드리프트를 막 푼 차. */
  const released = (charge: number, input: CarInput = gas) => {
    const car = carAt(35)
    Object.assign(car, { drifting: true, driftCharge: charge })
    car.step(1 / 60, input, open, rules)
    return car
  }
  const repress = (car: OwnCar, wait = 0.1) => {
    run(car, wait, IDLE_INPUT)
    car.step(1 / 60, gas, open, rules)
    return car.turboRemaining
  }

  it('needs a real drift and a fresh throttle press, and is longer after a deeper one', () => {
    const held = released(1)
    run(held, 0.5)
    expect(held.turboRemaining).toBe(0)
    expect(repress(released(0.15))).toBe(0)
    expect(repress(released(0.4))).toBeGreaterThan(0.4)
    expect(repress(released(1))).toBeGreaterThan(0.75)
  })

  it('must be pressed soon after the drift', () => {
    const car = released(1)
    expect(car.instantReady).toBe(true)
    expect(repress(car, 0.9)).toBe(0)
    expect(car.instantReady).toBe(false)
  })

  it('fires by itself when the throttle is automatic', () => {
    expect(released(1, { ...gas, autoInstant: true }).turboRemaining).toBeGreaterThan(0.75)
  })

  it('waits for a boost pack to finish', () => {
    const car = released(1)
    car.boostRemaining = 0.5
    const turbo = repress(car)
    run(car, 0.3)
    expect(car.turboRemaining).toBe(turbo)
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

describe('ending and chaining drifts', () => {
  const drift = (car: OwnCar, steer: number, strength: number) => car.step(1 / 60, { ...gas, steer, handbrake: true, handbrakeStrength: strength }, open, rules)
  const slide = (strength: number) => {
    const car = carAt(45)
    for (let i = 0; i < 50; i += 1) drift(car, -1, strength)
    return car
  }

  it('Shift를 놓아도 저절로 조금 더 끌리다가, 아무 키를 누르지 않아도 풀린다', () => {
    for (const strength of [0.3, 1]) for (const steer of [0, -1]) {
      const car = slide(strength)
      run(car, 0.3, { ...gas, steer })
      expect(car.drifting).toBe(false)
      expect(car.driftStrength).toBeGreaterThan(0)
      run(car, 0.6, { ...gas, steer })
      expect(car).toMatchObject({ driftStrength: 0, driftCharge: 0 })
      run(car, 0.6)
      expect(Math.abs(Math.atan2(car.lateral, car.forward))).toBeLessThan(0.03)
    }
  })

  it('끌리는 동안 반대키를 누르면 바로 끊기고, 그때 차체는 아직 정면을 보지 않는다', () => {
    const cut = (strength: number) => {
      const car = slide(strength)
      run(car, 0.1)
      let seconds = 0
      while (car.driftStrength > 0) { car.step(1 / 60, { ...gas, steer: 1 }, open, rules); seconds += 1 / 60 }
      expect(Math.abs(Math.atan2(car.lateral, car.forward)) * 180 / Math.PI).toBeGreaterThan(9)
      return seconds
    }
    expect(cut(0.3)).toBeLessThan(0.15)
    expect(cut(1)).toBeLessThan(0.35)
    // 얕은 드리프트일수록 빨리 끊긴다.
    expect(cut(0.3)).toBeLessThan(cut(1))
  })

  it('Shift를 누른 채 반대키를 눌러도 반대쪽 드리프트로 넘어가지 않고 끊긴다', () => {
    const car = slide(0.5)
    for (let i = 0; i < 30; i += 1) drift(car, 1, 0.6)
    expect(car.drifting).toBe(false)
    expect(car.driftStrength).toBe(0)
  })

  it('carries the depth into a second drift pressed before the car straightens', () => {
    const car = slide(1)
    run(car, 0.15, { ...gas, steer: -1 })
    drift(car, -1, 0.25)
    expect(car.driftStrength).toBeGreaterThan(0.6)
    expect(car.redriftSeconds).toBeGreaterThan(0)
    const other = slide(1)
    run(other, 0.15)
    drift(other, 1, 0.25)
    expect(other).toMatchObject({ drifting: true, driftStrength: 0.25 })
    expect(other.redriftSeconds).toBeGreaterThan(0)
  })

  it('straightens faster and keeps more speed when cutting, but does not need it', () => {
    const settle = (steer: number) => {
      const car = slide(1)
      let seconds = 0
      do { car.step(1 / 60, { ...gas, steer }, open, rules); seconds += 1 / 60 } while (Math.abs(Math.atan2(car.lateral, car.forward)) > 0.1)
      return { seconds, car }
    }
    const [plain, cut] = [settle(0), settle(1)]
    expect(plain.seconds).toBeLessThan(1)
    expect(cut.seconds).toBeLessThan(plain.seconds * 0.65)
    expect(cut.car.forward).toBeGreaterThan(plain.car.forward - 3)
    expect(cut.car.cutSeconds).toBeGreaterThan(0)
    expect(plain.car.cutSeconds).toBe(0)
  })

  it('starts a fresh drift once the car has straightened', () => {
    const car = slide(1)
    run(car, 1.5)
    drift(car, -1, 0.25)
    expect(car.driftStrength).toBe(0.25)
    expect(car.redriftSeconds).toBe(0)
  })
})

describe('톡톡이와 숏드리프트', () => {
  const press = (steer: number, handbrake = false, strength = handbrake ? 1 : 0): CarInput => ({ ...gas, steer, steerIntent: steer, handbrake, handbrakeStrength: strength })
  const deep = (strength = 1, seconds = 0.7) => {
    const car = carAt(45)
    run(car, seconds, press(1, true, strength))
    return car
  }

  it('놓은 뒤 같은 방향키를 톡톡 치면 더 끌리며 게이지가 찬다', () => {
    const plain = deep(0.5, 0.25)
    const tapped = deep(0.5, 0.25)
    for (let i = 0; i < 5; i += 1) {
      run(plain, 0.2, press(0))
      run(tapped, 0.08, press(0))
      run(tapped, 0.12, press(1))
    }
    expect(tapped.technique.id).toBe('tap')
    expect(tapped.drifting).toBe(false)
    expect(Math.abs(tapped.lateral)).toBeGreaterThan(Math.abs(plain.lateral) + 3)
    const gauge = (car: OwnCar) => car.boostSlots + car.boostCharge + car.driftCharge
    expect(gauge(tapped)).toBeGreaterThan(gauge(plain) + 0.1)
  })

  it('계속 쳐도 점점 얕아져 끝나고, 반대로 꺾으면 바로 끊긴다', () => {
    const car = deep()
    for (let i = 0; i < 20; i += 1) { run(car, 0.06, press(0)); run(car, 0.08, press(1)) }
    expect(car.driftStrength).toBe(0)
    const cut = deep()
    run(cut, 0.06, press(0)); run(cut, 0.06, press(1))
    expect(cut.driftStrength).toBeGreaterThan(0)
    run(cut, 0.3, press(-1))
    expect(cut.driftStrength).toBe(0)
  })

  it('방향키를 그대로 누르고 있으면 톡톡이가 걸리지 않는다', () => {
    const car = deep()
    run(car, 0.9, press(1))
    expect(car.technique.left).toBe(0)
    expect(car.driftStrength).toBe(0)
  })

  it('Shift를 짧게 누르면 속도를 거의 잃지 않고 그쪽으로 자리를 옮긴다', () => {
    const shifted = carAt(45)
    const steered = carAt(45)
    run(shifted, 0.1, press(1, true, 0.3)); run(shifted, 0.5, press(0))
    run(steered, 0.1, press(1)); run(steered, 0.5, press(0))
    expect(shifted.technique.id).toBe('short')
    expect(Math.abs(shifted.x)).toBeGreaterThan(Math.abs(steered.x) * 1.3)
    expect(shifted.forward).toBeGreaterThan(steered.forward - 1)
    expect(Math.abs(shifted.lateral)).toBeLessThan(1)
  })

  it('드리프트를 하지 않아도 달리면 게이지가 조금씩 차고, 서 있으면 차지 않는다', () => {
    const car = carAt(45)
    run(car, 10)
    expect(car.boostCharge).toBeCloseTo(0.4, 1)
    const parked = carAt(0)
    run(parked, 10, IDLE_INPUT)
    expect(parked.boostCharge).toBe(0)
  })
})

it('Shift와 방향키를 함께 눌러도 확 꺾이지 않고, 누르는 동안 비스듬한 각도가 고르게 깊어진다', () => {
  for (const vehicle of Object.keys(rulesJson.vehicles) as (keyof typeof rulesJson.vehicles)[]) for (const boosting of [false, true]) {
    const own = { ...vehicleRules(rulesJson as unknown as Rules, vehicle), maxSpeed: 50 }
    const turn = (drift: boolean) => {
      const car = carAt(boosting ? 58 : 46)
      if (boosting) car.boostRemaining = 3
      const ramp = new SteeringRamp()
      const yaws = [0], slips = [0], paths = [0]
      for (let t = 1; t <= 72; t += 1) {
        car.step(1 / 60, { ...gas, steer: ramp.advance(-1, true, 1 / 60), handbrake: drift, handbrakeStrength: drift ? Math.min(1, 0.25 + 0.75 * t / 72) : 0 }, open, own)
        yaws.push(car.yaw)
        slips.push(Math.atan2(Math.abs(car.lateral), car.forward))
        paths.push(Math.atan2(car.vx, car.vz))
      }
      return { yaws, slips, paths }
    }
    const { yaws, slips, paths } = turn(true)
    const steered = turn(false)
    const where = `${vehicle} ${boosting ? '부스터' : ''}`
    // 키를 누른 순간부터 차 머리는 그냥 방향을 튼 것에 가깝게 돈다. 많이 덜 돌면 둔하게 느껴진다.
    for (const at of [3, 6, 12, 24]) expect(yaws[at], `${where} ${at}`).toBeGreaterThanOrEqual(steered.yaws[at] * 0.8)
    // 처음 0.25초 동안 나아가는 방향은 그냥 방향을 튼 것보다 앞서지 않는다. 앞서면 안쪽으로 확 꺾이는 느낌이 난다. 부스터 중에는 벽에 박지 않게 접지력을 더하므로 조금 넉넉하다.
    expect(yaws[15], where).toBeLessThan(steered.yaws[15] * 1.2)
    expect(paths[15], where).toBeLessThan(steered.paths[15] * (boosting ? 1.15 : 1.05))
    for (let i = 7; i < slips.length; i += 6) {
      const grown = (slips[i] - slips[i - 6]) * 180 / Math.PI
      expect(grown, `${where} ${i}`).toBeGreaterThan(0)
      expect(grown, `${where} ${i}`).toBeLessThan(7.5)
    }
    expect(slips.at(-1)! * 180 / Math.PI, where).toBeGreaterThan(28)
    // 오래 눌러도 어느 순간 확 꺾이지 않는다. 0.1초마다 도는 각도가 크게 뛰지 않고 끝까지 일정한 범위에 머문다.
    const turned = Array.from({ length: 12 }, (_, i) => (yaws[(i + 1) * 6] - yaws[i * 6]) * 180 / Math.PI)
    for (let i = 3; i < turned.length; i += 1) expect(turned[i] - turned[i - 1], `${where} 회전 ${i}`).toBeLessThan(2.2)
    expect(Math.max(...turned), where).toBeLessThan(18)
  }
})

describe('두개 먹기', () => {
  /** 부스터를 켜고 얇게 드리프트, 저절로 끌기, 반대키로 끊기를 같은 쪽으로 두 번 잇는다. 벽에 닿으면 그만둔다. */
  const attempt = (course: Track, s: number, side: number, lateral: number, hold: number, drag: number) => {
    const car = new OwnCar()
    const from = course.pointAt(s, lateral)
    car.place(from.x, from.z, from.yaw)
    Object.assign(car, { vx: Math.sin(from.yaw) * 58, vz: Math.cos(from.yaw) * 58, forward: 58, boostRemaining: 3.3 })
    const ramp = new SteeringRamp()
    let wall = 0
    let straightest = Infinity
    const go = (steer: number, handbrake: boolean, held = 0) => {
      wall = Math.max(wall, car.step(1 / 60, { ...gas, steer: ramp.advance(steer, true, 1 / 60), steerIntent: steer, handbrake, handbrakeStrength: handbrake ? 0.25 + 0.75 * Math.min(1, held / 1.2) : 0 }, course, rules, course.id))
    }
    for (let round = 0; round < 2; round += 1) {
      for (let t = 0; t < hold; t += 1 / 60) go(side, true, t)
      for (let t = 0; t < drag; t += 1 / 60) go(0, false)
      for (let i = 0; i < 40 && car.driftStrength > 0; i += 1) go(-side, false)
      straightest = Math.min(straightest, Math.abs(Math.atan2(car.lateral, car.forward)) * 180 / Math.PI)
    }
    return { car, wall, straightest }
  }

  it('차체가 정면을 보기 전에 다음 드리프트를 걸어 부스터 두 개를 모은다', () => {
    for (const vehicle of ['kart'] as const) for (const side of [-1, 1]) {
      const flat = Object.assign(Object.create(open) as Track, { pointAt: () => ({ x: 0, z: 0, yaw: 0 }) })
      const { car, straightest } = attempt(flat, 0, side, 0, 0.35, 0.4)
      expect(car.boostSlots, vehicle).toBe(2)
      expect(car.technique.id).toBe('double')
      expect(straightest).toBeGreaterThan(8)
    }
  })

  it('코스의 거의 모든 코너에서 벽에 닿지 않고 할 수 있다', () => {
    for (const id of ['sunset-cliffs', 'canyon-rim']) {
      const course = new Track({ ...TIME_ATTACK_TRACKS.find(item => item.id === id)!, shortcuts: undefined })
      const { corners } = new CornerMap(course)
      const possible = corners.filter(({ start, turn }) => {
        for (const back of [10, -10, -30, -50]) for (const hold of [0.25, 0.35, 0.5]) for (const drag of [0.3, 0.45]) {
          const { car, wall } = attempt(course, (start + back + course.length) % course.length, -Math.sign(turn), -Math.sign(turn) * course.halfWidth * 0.6, hold, drag)
          if (wall === 0 && car.boostSlots === 2) return true
        }
        return false
      })
      expect(possible.length, id).toBeGreaterThanOrEqual(corners.length - 3)
    }
  }, 60_000)
})
