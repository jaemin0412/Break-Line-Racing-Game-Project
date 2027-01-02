import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import type { Rules, VehicleId } from '../src/net/protocol'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import { raceDistance } from '../src/game/shortcutRun'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { getTimeAttackTrack, TIME_ATTACK_TRACKS, timeAttackMaxSpeed } from '../src/game/tracks'
import { VEHICLES, vehicleRules, type VehicleCarRules } from '../src/game/vehicles'

const STEP = 1 / 60
const base = rulesJson as unknown as Omit<Rules, 'track'>

/** 앞쪽 곡률에 맞춰 감속하는 자동 주행으로 한 바퀴 시간을 잰다. */
function lapSeconds(track: Track, rules: VehicleCarRules): number {
  const car = new OwnCar()
  const start = track.pointAt(0, 0)
  car.place(start.x, start.z, start.yaw)
  let last = 0
  let driven = 0
  for (let t = 0; t < 120; t += STEP) {
    const near = track.nearest(car.x, car.z, track.id)
    // 지름길 입구에 살짝 걸친 순간에도 본선을 기준으로 센다.
    const s = raceDistance(track, near)
    driven += ((s - last + track.length * 1.5) % track.length) - track.length / 2
    last = s
    if (driven >= track.length) return t
    const speed = Math.max(0, car.forward)
    const target = track.pointAt(s + 6 + speed * 0.32, 0)
    const wanted = Math.atan2(target.x - car.x, target.z - car.z)
    const error = Math.atan2(Math.sin(wanted - car.yaw), Math.cos(wanted - car.yaw))
    let limit = Infinity
    for (let ahead = 4; ahead < 90; ahead += 6) {
      const a = track.pointAt(s + ahead, 0)
      const b = track.pointAt(s + ahead + 8, 0)
      const curvature = Math.abs(Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))) / 8
      // 접지력과 조향 속도 중 먼저 모자라는 쪽이 코너 속도를 정한다.
      const corner = Math.min(rules.turnRate * 0.8 / Math.max(curvature, 1e-4), Math.sqrt(rules.grip * 5 / Math.max(curvature, 1e-4)))
      limit = Math.min(limit, Math.sqrt(corner ** 2 + 2 * rules.brake * 0.7 * ahead))
    }
    car.step(STEP, { ...IDLE_INPUT, steer: Math.max(-1, Math.min(1, -error * 4)), throttle: speed < limit ? 1 : 0, brake: speed > limit + 2 ? 1 : 0 }, track, rules, track.id)
  }
  return Infinity
}

describe('vehicle balance', () => {
  const courses = [
    { id: 'online', track: new Track(DEFAULT_TRACK), maxSpeed: base.car.maxSpeed },
    ...TIME_ATTACK_TRACKS.map(data => ({ id: data.id, track: new Track(getTimeAttackTrack(data.id)), maxSpeed: timeAttackMaxSpeed(data) })),
  ]

  for (const { id, track, maxSpeed } of courses) {
    it(`keeps every vehicle competitive on ${id}`, () => {
      const times = Object.fromEntries(VEHICLES.map(({ id: vehicle }) => [vehicle, lapSeconds(track, vehicleRules({ ...base, car: { ...base.car, maxSpeed } }, vehicle))])) as Record<VehicleId, number>
      const values = Object.values(times)
      if (process.env.BALANCE_LOG) process.stderr.write(`${id} ${JSON.stringify(times)}\n`)
      expect(Math.max(...values), JSON.stringify(times)).toBeLessThan(Infinity)
      expect(Math.max(...values) / Math.min(...values), JSON.stringify(times)).toBeLessThan(1.05)
    }, 20_000)
  }
})
