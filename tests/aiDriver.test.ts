import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { AiDriver, RaceDistance } from '../src/game/aiDriver'
import { AI_LEVELS, type AiLevel } from '../src/game/aiLevels'
import { resolveContact } from '../src/game/carContact'
import { gridFor } from '../src/game/game'
import type { Rules } from '../src/net/protocol'
import { DEFAULT_TRACK, Track, type TrackData } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'

const STEP = 1 / 60
const SEATS = ['p2', 'p3', 'p4'] as const
const VEHICLES = ['car', 'bike', 'atv'] as const

/** 세 대를 함께 출발시켜 모두 한 바퀴를 돌 때까지 돌린다. */
function race(data: TrackData, level: AiLevel): { times: number[]; walls: number; contacts: number; shortcuts: number } {
  const track = new Track({ ...data, laps: 1 })
  const rules = { ...rulesJson, car: { ...rulesJson.car, maxSpeed: rulesJson.car.maxSpeed } } as unknown as Rules
  const grid = gridFor(track)
  const drivers = SEATS.map((seat, i) => {
    const driver = new AiDriver(track, VEHICLES[i], vehicleRules(rules, VEHICLES[i]), level, i)
    driver.place(grid[seat].x, grid[seat].z, grid[seat].yaw)
    driver.launch()
    return driver
  })
  let walls = 0
  let contacts = 0
  const ridden = drivers.map(() => new Set<string>())
  for (let ms = STEP * 1000; ms < 900_000 && drivers.some(driver => driver.finishMs === 0); ms += STEP * 1000) {
    const traffic = drivers.map(driver => ({ total: driver.distance.total, lateral: driver.lateral, speed: driver.car.forward }))
    drivers.forEach((driver, i) => {
      driver.step(STEP, ms, traffic.filter((_, j) => j !== i), 0)
      const near = track.nearest(driver.car.x, driver.car.z)
      // 입구만 스친 것은 빼고, 지름길의 한가운데를 지난 것만 센다.
      const route = track.shortcuts.find(({ id }) => id === near.pathId)
      if (route && Math.abs(near.pathS / route.length - 0.5) < 0.1) ridden[i].add(route.id)
      if (Math.abs(near.lateral) > near.halfWidth + 0.9) walls += 1
    })
    for (let i = 0; i < 3; i += 1) for (let j = i + 1; j < 3; j += 1) {
      const contact = resolveContact(drivers[i].car, drivers[j].car, 1, 1, rules.car.carRadius, rules.collision)
      if (!contact) continue
      contacts += 1
      drivers[i].car.applyImpact(contact.separationA, contact.impulseA)
      drivers[j].car.applyImpact(contact.separationB, contact.impulseB)
    }
  }
  return { times: drivers.map(driver => driver.finishMs / 1000), walls, contacts, shortcuts: ridden.reduce((sum, paths) => sum + paths.size, 0) }
}

describe('AI 상대', () => {
  it('모든 코스를 난이도마다 완주하고, 어려울수록 빠르다', () => {
    for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const results = AI_LEVELS.map(level => race(data, level))
      if (process.env.LAP_LOG) console.log(data.id, results.map(({ times, walls, contacts }) => `${times.map(time => time.toFixed(1)).join(' ')} 벽${walls} 충돌${contacts}`).join(' | '))
      for (const { times } of results) expect(Math.min(...times), data.id).toBeGreaterThan(0)
      // 세 대가 한 바퀴에 타는 지름길: 쉬움 0개, 보통 한 개씩, 어려움 두 개씩.
      expect(results.map(({ shortcuts }) => shortcuts), data.id).toEqual([0, 3, 6])
      const best = results.map(({ times }) => Math.min(...times))
      expect(best[0], data.id).toBeGreaterThan(best[1])
      expect(best[1], data.id).toBeGreaterThan(best[2])
    }
  }, 150_000)

  it('출발선 앞뒤와 역주행을 거리로 구분한다', () => {
    const distance = new RaceDistance(1000)
    distance.reset(984)
    expect(distance.total).toBe(-16)
    distance.update(4)
    expect(distance.total).toBe(4)
    distance.update(990)
    expect(distance.total).toBe(-10)
  })

  it('떨어져 있으면 부딪히지 않고, 부딪히면 서로 반대로 밀려난다', () => {
    const a = { x: 0, z: 0, yaw: 0, vx: 0, vz: 20 }
    const b = { x: 0, z: 2, yaw: 0, vx: 0, vz: 5 }
    expect(resolveContact(a, { ...b, z: 5 }, 1, 1, 1.15, rulesJson.collision)).toBeNull()
    const contact = resolveContact(a, b, 1, 1.3, 1.15, rulesJson.collision)!
    expect(contact.impulseA.vz).toBeLessThan(0)
    expect(contact.impulseB.vz).toBeGreaterThan(0)
    // 가벼운 차가 더 많이 밀린다.
    expect(-contact.impulseA.vz).toBeGreaterThan(contact.impulseB.vz)
  })
})
