import { expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { Airtime } from '../src/game/airtime'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'
import type { Rules } from '../src/net/protocol'

const rules = vehicleRules(rulesJson as unknown as Rules, 'kart')
const STEP = 1 / 60

/** 점프대 앞에서 `speed`로 출발해 길을 따라간다. 떠오른 높이, 난 거리와 벽에 부딪힌 세기를 잰다. */
function jump(track: Track, lipS: number, speed: number, boost: boolean) {
  const car = new OwnCar()
  const start = track.pointAt(lipS - 25, 0)
  car.place(start.x, start.z, start.yaw)
  Object.assign(car, { vx: Math.sin(start.yaw) * speed, vz: Math.cos(start.yaw) * speed, forward: speed, boostRemaining: boost ? 3 : 0 })
  const watcher = new Airtime()
  let highest = 0, wall = 0, landedAt = 0, apart = 0
  for (let t = 0; t < 4; t += STEP) {
    const near = track.nearest(car.x, car.z, track.id)
    if (near.pathS > lipS + 60) break
    const aim = track.pointAt(near.pathS + 18, 0)
    const error = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw
    wall = Math.max(wall, car.step(STEP, { ...IDLE_INPUT, throttle: speed > 20 ? 1 : 0, steer: Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 3)) }, track, rules, track.id))
    const here = track.nearest(car.x, car.z, track.id)
    watcher.update(track, here, car.vx * here.tx + car.vz * here.tz, STEP)
    apart = Math.max(apart, Math.abs(watcher.height - car.air.height))
    highest = Math.max(highest, car.air.height)
    if (car.landed) { car.landed = false; landedAt = here.pathS - lipS }
  }
  return { highest, wall, landedAt, apart }
}

it('본선 점프대에서는 부스터 없이도 떠오르고, 코너 전에 벽에 닿지 않고 내려앉는다', () => {
  for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
    const track = new Track(data)
    for (const { lipS } of track.jumps) for (const boost of [false, true]) {
      const { highest, wall, landedAt, apart } = jump(track, lipS, boost ? 56 : 42, boost)
      const where = `${data.id} ${lipS} ${boost}`
      expect(highest, where).toBeGreaterThan(0.8)
      expect(landedAt, where).toBeGreaterThan(18)
      expect(landedAt, where).toBeLessThan(58)
      expect(wall, where).toBe(0)
      // 자세만 아는 온라인 상대도 같은 높이로 보인다.
      expect(apart, where).toBeLessThan(0.5)
    }
  }
})

it('느린 차는 떠오르지 않고 점프대를 타고 넘는다', () => {
  const track = new Track(DEFAULT_TRACK)
  expect(jump(track, track.jumps[0].lipS, 13, false).highest).toBe(0)
})
