import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import { AiDriver } from '../src/game/aiDriver'
import { vehicleRules } from '../src/game/vehicles'
import type { Rules } from '../src/net/protocol'
import { CornerMap } from '../src/game/cornerPreview'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import { gridFor } from '../src/game/game'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { ONLINE_COURSES, TIME_ATTACK_TRACKS, timeAttackMaxSpeed } from '../src/game/tracks'

const COURSES = [
  { data: DEFAULT_TRACK, maxSpeed: rulesJson.car.maxSpeed },
  ...TIME_ATTACK_TRACKS.map(data => ({ data, maxSpeed: timeAttackMaxSpeed(data) })),
]
const STEP = 1 / 60
const REACH = 5
const DEGREE = Math.PI / 180

/** 중앙선을 따라가며 코너 앞에서 미리 줄이는 단순한 운전자. */
function lap(course: Track, maxSpeed: number, grip: number): { seconds: number; wall: number; slowest: number; fastest: number } {
  const { samples } = course
  const count = samples.length
  const limit = samples.map((_, i) => {
    const a = samples[(i - REACH + count) % count]
    const b = samples[(i + REACH) % count]
    const turn = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz))
    return Math.sqrt(grip / Math.max(1e-4, turn / (REACH * 2)))
  })
  const rules = { ...rulesJson.car, maxSpeed }
  const car = new OwnCar()
  const start = course.pointAt(0, 0)
  car.place(start.x, start.z, start.yaw)
  let travelled = 0
  let last = 0
  let wall = 0
  let slowest = Infinity
  let fastest = 0
  let seconds = 0
  let path = course.id
  while (travelled < course.length && seconds < 240) {
    const index = course.nearestMain(car.x, car.z).index
    path = course.nearest(car.x, car.z, path).pathId
    const moved = (index - last + count) % count
    if (moved < count / 2) { travelled += moved * course.length / count; last = index }
    let allowed = maxSpeed
    for (let d = 0; d < 110; d += 2) allowed = Math.min(allowed, Math.sqrt(limit[(index + d) % count] ** 2 + 2 * 9 * Math.max(0, d - 4)))
    const aim = samples[(index + Math.round(6 + car.forward * 0.3)) % count]
    const error = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw
    const steer = Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 2.5))
    wall = Math.max(wall, car.step(STEP, { ...IDLE_INPUT, steer, throttle: car.forward < allowed ? 1 : car.forward > allowed + 1.5 ? -1 : 0 }, course, rules, path))
    if (travelled > 120) { slowest = Math.min(slowest, car.forward); fastest = Math.max(fastest, car.forward) }
    seconds += STEP
  }
  return { seconds, wall, slowest, fastest }
}

describe('course layouts', () => {
  it('급코너로 이어지는 긴 직선마다 50m, 100m 표지가 코너 바깥쪽에 있다', () => {
    for (const { data } of COURSES) {
      const course = new Track(data)
      const map = new CornerMap(course)
      const markers = map.brakeMarkers()
      expect(markers.filter(marker => marker.distance === 50).length, data.id).toBeGreaterThanOrEqual(1)
      for (const { s, side, distance } of markers) {
        const corner = map.corners.find(value => Math.abs((value.start - s + course.length) % course.length - distance) < 1e-6)!
        // 코너를 지난 지점은 바깥쪽에서 멀어진다.
        const from = course.pointAt(corner.start, 0)
        const after = course.pointAt(corner.start + 25, 0)
        expect(Math.sign((after.x - from.x) * Math.cos(from.yaw) - (after.z - from.z) * Math.sin(from.yaw)), `${data.id} ${s}`).toBe(-side)
      }
    }
  })

  it('서버와 클라이언트가 온라인 코스의 목록, 최고 속도, 출발 위치를 같게 본다', async () => {
    // @ts-expect-error 서버 모듈에는 타입 선언이 없다.
    const { courseMaxSpeed, pointAt, sampleTrack } = await import('../server/track.mjs')
    expect(ONLINE_COURSES.map(course => course.id)).toEqual(['harbor-sprint', ...TIME_ATTACK_TRACKS.map(course => course.id)])
    expect(new Set(ONLINE_COURSES.map(course => course.name)).size).toBe(ONLINE_COURSES.length)
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      const sampled = sampleTrack(data)
      expect(courseMaxSpeed(sampled.length), data.id).toBe(timeAttackMaxSpeed(data))
      const spread = Math.min(1, (data.width / 2 - 1.8) / 7.2)
      const p4 = pointAt(sampled, -34, -7.2 * spread)
      const grid = gridFor(course).p4
      expect(Math.hypot(p4.x - grid.x, p4.z - grid.z), data.id).toBeLessThan(0.01)
      expect(Math.abs(course.nearest(grid.x, grid.z).lateral), data.id).toBeLessThan(course.halfWidth - 1)
    }
  })

  it('한 바퀴가 직선 3, 완만한 곡선 2, 90도 2, 180도 2, 기타 1의 비율로 되어 있다', () => {
    for (const { data } of COURSES) {
      const course = new Track(data)
      const { corners } = new CornerMap(course)
      const mix = { straight: 0, curve: 0, ninety: 0, hairpin: 0, other: 0 }
      let straight = 0
      corners.forEach((corner, i) => {
        const gap = (corners[(i + 1) % corners.length].start - corner.end + course.length) % course.length
        // 코너 사이의 짧은 연결 구간은 직선으로 세지 않는다.
        if (gap >= 120) { mix.straight += 1; straight += gap }
        expect(gap, `${data.id} 가장 긴 직선`).toBeLessThan(450)
        const turn = Math.abs(corner.turn) / DEGREE
        const radius = ((corner.end - corner.start + course.length) % course.length) / Math.abs(corner.turn)
        if (radius >= 64) mix.curve += 1
        else if (turn >= 150) mix.hairpin += 1
        else if (turn >= 74 && turn <= 106) mix.ninety += 1
        else mix.other += 1
      })
      expect(mix, data.id).toEqual({ straight: 6, curve: 4, ninety: 4, hairpin: 4, other: 2 })
      // 개수만이 아니라 달리는 거리로도 직선이 절반쯤이다.
      expect(straight / course.length, `${data.id} 직선 비중`).toBeGreaterThan(0.47)
    }
  })

  it('오르막과 내리막이 번갈아 나오고, 본선 점프대는 곧은 길에 있다', () => {
    for (const { data } of COURSES) {
      const course = new Track(data)
      const slopes = course.samples.filter(sample => !sample.lift && Math.abs(sample.grade) > 0.03).map(sample => Math.sign(sample.grade))
      expect(slopes.filter((sign, i) => sign !== slopes[(i + 1) % slopes.length]).length, `${data.id} 오르내림`).toBeGreaterThanOrEqual(12)
      expect(course.jumps.length, data.id).toBeGreaterThanOrEqual(1)
      for (const { lipS } of course.jumps) {
        const lip = course.pointAt(lipS, 0)
        for (let s = lipS - 24; s <= lipS + 52; s += 3) {
          const turn = course.pointAt(s, 0).yaw - lip.yaw
          expect(Math.cos(turn), `${data.id} ${lipS} ${s}`).toBeGreaterThan(0.97)
        }
        // 지름길이 갈라지거나 합쳐지는 곳에서는 솟지 않는다.
        for (const route of course.shortcuts) for (const s of [route.fromS, route.toS]) expect(Math.abs(s - lipS), `${data.id} ${route.id}`).toBeGreaterThan(24)
      }
    }
  })

  it('지름길 없이 보통으로 달리면 한 바퀴가 1분 25초를 넘고, 지름길이 두 개 이상 있다', () => {
    for (const { data } of COURSES) {
      const course = new Track({ ...data, laps: 2, shortcuts: undefined })
      const driver = new AiDriver(course, 'kart', vehicleRules(rulesJson as unknown as Rules, 'kart'), 'normal', 0)
      const start = course.pointAt(-16, 0)
      driver.place(start.x, start.z, start.yaw)
      for (let ms = 0; driver.laps < 2 && ms < 300_000; ms += STEP * 1000) driver.step(STEP, ms, [], 0)
      const seconds = (driver.lapEnds[1] - driver.lapEnds[0]) / 1000
      if (process.env.LAP_LOG) process.stderr.write(`${data.id} 보통 한 바퀴 ${seconds.toFixed(1)}초\n`)
      expect(seconds, data.id).toBeGreaterThan(85)
      expect(seconds, data.id).toBeLessThan(100)
      expect(data.shortcuts?.length ?? 0, data.id).toBeGreaterThanOrEqual(2)
    }
  }, 60_000)

  it('모든 코스를 벽에 닿지 않고 한 바퀴 돌 수 있다', () => {
    for (const { data, maxSpeed } of COURSES) {
      const result = lap(new Track(data), maxSpeed, 16)
      if (process.env.LAP_LOG) process.stderr.write(`${data.id} ${maxSpeed} ${JSON.stringify(result)}\n`)
      expect(result.seconds, `${data.id} 완주`).toBeLessThan(150)
      expect(result.wall, `${data.id} 벽`).toBe(0)
    }
  }, 30_000)
})
