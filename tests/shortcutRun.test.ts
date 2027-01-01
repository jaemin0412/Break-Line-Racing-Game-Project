import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import { lapWithShortcut } from './lapPaths'
import { GapFall, raceDistance, ShortcutRun } from '../src/game/shortcutRun'
import { DEFAULT_TRACK, Track, type TrackShortcut } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'
import type { Rules } from '../src/net/protocol'
// @ts-expect-error 서버 모듈에는 타입 선언이 없다.
import { RECORD_COURSES, verifyRun } from '../server/verifyRun.mjs'

const rules = vehicleRules(rulesJson as unknown as Rules, 'kart')

/** 지름길의 표본을 차례로 밟으며, 지름길로 체크포인트를 건너뛴 횟수를 센다. */
function drive(track: Track, route: TrackShortcut, samples: readonly { x: number; z: number }[], cp = route.fromCheckpoint) {
  const run = new ShortcutRun()
  const credited: string[] = []
  for (const sample of samples) {
    const passed = run.update(track, sample.x, sample.z, cp)
    if (passed.length === 0) continue
    if (passed.length > 1) credited.push(route.id)
    cp = passed[passed.length - 1]
  }
  return credited
}

/** 점프 지름길로 들어가는 길을 따라 입력만으로 달린다. */
function jump(track: Track, route: TrackShortcut, boost: boolean) {
  const car = new OwnCar()
  const start = route.samples[10]
  car.place(start.x, start.z, Math.atan2(start.tx, start.tz))
  Object.assign(car, { vx: start.tx * 45, vz: start.tz * 45, forward: 45, boostSlots: 1 })
  let deepest = 0
  for (let t = 0; t < 8 && !car.fallen; t += 1 / 60) {
    const near = track.nearest(car.x, car.z, route.id)
    if (near.pathId !== route.id || near.pathS > route.length - 12) break
    const aim = route.samples[Math.min(route.samples.length - 1, near.index + 18)]
    const error = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw
    car.step(1 / 60, { ...IDLE_INPUT, throttle: 1, steer: Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 3)), boost }, track, rules, route.id)
    deepest = Math.max(deepest, car.drop)
  }
  return { car, deepest }
}

describe('점프 지름길', () => {
  for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
    const track = new Track(data)
    it(`${data.name}: 부스터를 켜면 건너고, 아니면 떨어져 갈림목 앞으로 돌아온다`, () => {
      expect(track.shortcuts).toHaveLength(3)
      for (const route of track.shortcuts) {
        expect(route.jump, route.id).not.toBeNull()
        const over = jump(track, route, true)
        expect([over.car.fallen, over.car.landed, over.deepest], route.id).toEqual([false, true, 0])
        const { car, deepest } = jump(track, route, false)
        expect(car.fallen, route.id).toBe(true)
        expect(deepest, route.id).toBeGreaterThan(3)
        expect(car.reset(track, route.id, 8), route.id).toBe(track.id)
        const near = track.nearest(car.x, car.z, track.id)
        expect(Math.abs(route.fromS - near.pathS - 12), route.id).toBeLessThan(1.5)
        expect([car.fallen, car.drop, car.flight, car.boostSlots]).toEqual([false, 0, null, 1])
      }
    })
  }

  it('순간 부스터만으로는 건너지 못한다', () => {
    const track = new Track(DEFAULT_TRACK)
    const [route] = track.shortcuts
    const lip = route.samples.findIndex(sample => sample.s > route.jump!.takeoffS - 3)
    const sample = route.samples[lip]
    const car = new OwnCar()
    car.place(sample.x, sample.z, Math.atan2(sample.tx, sample.tz))
    Object.assign(car, { vx: sample.tx * 56, vz: sample.tz * 56, forward: 56, turboRemaining: 1 })
    for (let t = 0; t < 0.2; t += 1 / 60) car.step(1 / 60, { ...IDLE_INPUT, throttle: 1 }, track, rules, route.id)
    expect(car.flight).toBe('fall')
  })

  it('자세만 아는 상대도 부스터 없이 틈에 들어서면 떨어져 보인다', () => {
    const track = new Track(DEFAULT_TRACK)
    const [route] = track.shortcuts
    const middle = route.samples.find(sample => sample.s > route.jump!.takeoffS + 10)!
    const near = track.nearest(middle.x, middle.z, route.id)
    const falling = new GapFall(), flying = new GapFall()
    for (let i = 0; i < 20; i += 1) { falling.update(track, near, false, 1 / 60); flying.update(track, near, true, 1 / 60) }
    expect(falling.drop).toBeGreaterThan(0.8)
    expect(flying.drop).toBe(0)
  })
})

describe('지름길 통과', () => {
  it('서버의 기록 검사도 본선 반대쪽에서 늦게 옮겨 탄 지름길을 인정한다', () => {
    for (const data of TIME_ATTACK_TRACKS) for (const route of new Track(data).shortcuts) {
      const track = new Track({ ...data, laps: 1 })
      const lap = lapWithShortcut(track, route, -1, 1).slice(11)
      const from = track.pointAt(-5, 0)
      const bytes: number[] = []
      // 서서히 속도를 올려 초속 30m로 한 바퀴를 돈다.
      let walked = 0
      for (let i = 0, next = 0; i < lap.length; i += 1) {
        const at = i < 20 ? { x: from.x + (lap[i].x - from.x) * i / 20, z: from.z + (lap[i].z - from.z) * i / 20 } : lap[i]
        const before = i > 0 ? lap[i - 1] : at
        walked += Math.hypot(at.x - before.x, at.z - before.z)
        const time = (bytes.length / 3) * 0.1
        if (walked < next) continue
        bytes.push(Math.round(at.x * 32), Math.round(at.z * 32), 0)
        next = walked + Math.min(3, 0.3 + time * 0.4)
      }
      const path = Buffer.from(new Int16Array(bytes).buffer).toString('base64')
      const points = bytes.length / 3
      const result = verifyRun({ ...RECORD_COURSES.get(data.id), laps: 1 }, 'kart', (points - 1) * 100, path)
      expect([null, 'finish'], `${route.id} ${result}`).toContain(result)
    }
  }, 60_000)

  for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
    const track = new Track(data)
    it(`${data.name}: 모든 지름길을 끝까지 달리면 한 번만 인정한다`, () => {
      for (const route of track.shortcuts) {
        const entry = Array.from({ length: 30 }, (_, i) => track.pointAt(route.fromS - 30 + i, 0))
        const exit = Array.from({ length: 30 }, (_, i) => track.pointAt(route.toS + i, 0))
        expect(drive(track, route, [...entry, ...route.samples, ...exit]), route.id).toEqual([route.id])
      }
    })

    it(`${data.name}: 중간부터 들어오거나 거꾸로 달리거나 본선으로 지나면 인정하지 않는다`, () => {
      for (const route of track.shortcuts) {
        expect(drive(track, route, route.samples.slice(Math.floor(route.samples.length / 2))), route.id).toEqual([])
        expect(drive(track, route, [...route.samples].reverse()), route.id).toEqual([])
        expect(drive(track, route, track.samples.filter(sample => sample.s > route.fromS - 20 && sample.s < route.toS + 20)), route.id).toEqual([])
      }
    })

    it(`${data.name}: 어느 쪽으로 달리다 언제 옮겨 타도 지름길을 탄 바퀴가 그대로 올라간다`, () => {
      for (const route of track.shortcuts) for (const side of [-1, 0, 1]) for (const late of [0, 0.5, 1]) {
        const run = new ShortcutRun()
        let cp = track.checkpoints - 1
        let crossed = 0
        for (const { x, z } of lapWithShortcut(track, route, side, late)) for (const next of run.update(track, x, z, cp)) {
          expect(next).toBe((cp + 1) % track.checkpoints)
          cp = next
          if (cp === 0) crossed += 1
        }
        expect(crossed, `${route.id} ${side} ${late}`).toBe(2)
      }
    }, 60_000)

    it(`${data.name}: 지름길 위의 거리는 입구에서 출구까지 이어진다`, () => {
      for (const route of track.shortcuts) {
        expect(raceDistance(track, { pathId: route.id, pathS: 0 })).toBeCloseTo(route.fromS)
        expect(raceDistance(track, { pathId: route.id, pathS: route.length })).toBeCloseTo(route.toS)
      }
    })
  }
})
