import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import rulesJson from '../shared/rules.json'
import storedPaths from '../shared/shortcut-paths.json'
import { GhostPlayer, GhostRecorder, parseGhost, readGhost, recordGhost, type Ghost } from '../src/game/ghost'
import { IDLE_INPUT, OwnCar } from '../src/game/localCar'
import type { Rules } from '../src/net/protocol'
import { shortcutPaths } from '../src/game/shortcutPaths'
import { recordBestTotal } from '../src/game/timeAttackRecord'
import { Track, type TrackSample } from '../src/game/track'
import { TIME_ATTACK_TRACKS, timeAttackMaxSpeed, type TimeAttackTrack } from '../src/game/tracks'
import { vehicleRules } from '../src/game/vehicles'
import type { VehicleId } from '../src/net/protocol'
// @ts-expect-error 서버 모듈에는 타입 선언이 없다.
import { RECORD_COURSES, verifyRun } from '../server/verifyRun.mjs'

const STEP = 1 / 60

/** 3랩을 중앙선(또는 지름길)을 따라 달리고 게임과 같은 방법으로 자취를 남긴다. */
function drive(data: TimeAttackTrack, { shortcut = false, vehicle = 'kart' as VehicleId, boost = false, resetAt = 0, stops = false, fall = false } = {}): Ghost {
  const track = new Track(data)
  const rules = vehicleRules({ ...rulesJson, car: { ...rulesJson.car, maxSpeed: timeAttackMaxSpeed(data) } } as unknown as Rules, vehicle)
  const lap: TrackSample[] = shortcut
    ? track.shortcuts.flatMap((route, i) => [
        ...track.samples.filter(sample => sample.s > (track.shortcuts[i - 1]?.toS ?? -1) && sample.s < route.fromS), ...route.samples,
        ...(i === track.shortcuts.length - 1 ? track.samples.filter(sample => sample.s > route.toS) : []),
      ])
    : track.samples
  const line = [...track.samples.slice(-5), ...Array.from({ length: track.laps }, () => lap).flat(), ...track.samples.slice(0, 60)]
  const end = 5 + lap.length * track.laps
  const speeds = line.map((_, i) => {
    const a = line[Math.max(0, i - 5)]
    const b = line[Math.min(line.length - 1, i + 5)]
    return Math.sqrt(13 / Math.max(1e-4, Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz)) / 10))
  })
  for (let i = speeds.length - 2; i >= 0; i -= 1) speeds[i] = Math.min(speeds[i], Math.sqrt(speeds[i + 1] ** 2 + 24))
  const car = new OwnCar()
  const start = track.pointAt(-5, 0)
  car.place(start.x, start.z, start.yaw)
  if (boost) car.activateLaunchBoost()
  const recorder = new GhostRecorder()
  recorder.record(0, car)
  let index = 0
  let path = track.id
  let ms = 0
  while (ms < 900_000) {
    // 15초마다 거의 멈췄다가 복귀하고, 바로 부스터를 쓴다.
    const beat = ms % 15_000
    const stopping = stops && ms > 15_000 && beat < 3000
    while (index < line.length - 1 && Math.hypot(line[index + 1].x - car.x, line[index + 1].z - car.z) <= Math.hypot(line[index].x - car.x, line[index].z - car.z)) index += 1
    const aim = line[Math.min(line.length - 1, index + Math.round(6 + car.forward * 0.3))]
    const error = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw
    const over = car.forward - speeds[Math.min(line.length - 1, index + 6)]
    if (boost && car.boostSlots === 0 && over < -12) car.boostSlots = 1
    // 점프대 앞에서 부스터를 켠다. `fall`이면 첫 지름길에서 켜지 않아 떨어진다.
    const near = track.nearest(car.x, car.z, path)
    const takeoffS = track.shortcuts.find(({ id }) => id === near.pathId)?.jump?.takeoffS ?? 0
    const jump = takeoffS > near.pathS && takeoffS - near.pathS < 70
    if (jump && !fall) car.boostSlots = 1
    car.step(STEP, { ...IDLE_INPUT, steer: Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 2.5)), throttle: !stopping && over < 0 ? 1 : 0, brake: stopping ? (car.forward > 1 ? 1 : 0) : over > 1 ? 1 : 0, boost: (jump || (boost && !stopping && over < -12)) && car.boostRemaining <= 0 }, track, rules, path)
    ms += STEP * 1000
    if (resetAt > 0 && ms >= resetAt) { car.reset(track, path, 8); resetAt = 0 }
    if (stopping && beat + STEP * 1000 >= 3000) { car.reset(track, path, 8); car.boostSlots = 1 }
    if (car.fallen) {
      path = car.reset(track, path, 8)
      fall = false
      const from = Math.max(0, index - 250)
      const distance = (i: number) => Math.hypot(line[i].x - car.x, line[i].z - car.z)
      index = Array.from({ length: index - from }, (_, i) => from + i).reduce((best, i) => (distance(i) < distance(best) ? i : best), from)
    }
    path = track.nearest(car.x, car.z, path).pathId
    recorder.record(ms, car)
    if (index > end - 40 && track.distanceToCheckpoint(car.x, car.z, 0) <= 14) break
  }
  return recorder.finish(ms, car, vehicle, null)!
}

const check = (data: { id: string }, ghost: Ghost): string | null => verifyRun(RECORD_COURSES.get(data.id), ghost.vehicle, ghost.totalMs, ghost.path)

/** 자취의 점을 바꿔 다시 만든다. */
function rewrite(ghost: Ghost, edit: (points: Buffer[]) => Buffer[]): Ghost {
  const bytes = Buffer.from(ghost.path, 'base64')
  const points = edit(Array.from({ length: bytes.length / 6 }, (_, i) => Buffer.from(bytes.subarray(i * 6, i * 6 + 6))))
  return { ...ghost, totalMs: (points.length - 1) * 100, path: Buffer.concat(points).toString('base64') }
}

describe('고스트', () => {
  it('저장했다 읽어도 같은 자리를 같은 시각에 지난다', () => {
    const recorder = new GhostRecorder()
    const at = (ms: number) => ({ x: 200 + ms * 0.03, z: -150 + Math.sin(ms / 900) * 20, yaw: 3 + ms / 1000 })
    for (let step = 0; step <= 330; step += 1) recorder.record(step * 1000 / 60, at(step * 1000 / 60))
    const ghost = recorder.finish(5504.3, at(5504.3), 'bike', '#123456')!
    expect(parseGhost(JSON.parse(JSON.stringify(ghost)))).toEqual(ghost)
    const player = new GhostPlayer(ghost)
    for (const ms of [0, 50, 1234, 5480, 5503]) {
      const pose = player.at(ms)!
      expect(Math.hypot(pose.x - at(ms).x, pose.z - at(ms).z), String(ms)).toBeLessThan(0.15)
      expect(Math.cos(pose.yaw - at(ms).yaw)).toBeGreaterThan(0.999)
    }
    expect(player.at(5504)).toBeNull()
  })

  it('최고 기록과 짝이 맞는 고스트만 돌려준다', () => {
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
    const recorder = new GhostRecorder()
    recorder.record(0, { x: 0, z: 0, yaw: 0 })
    const ghost = recorder.finish(80, { x: 1, z: 1, yaw: 0 }, 'kart', null)!
    recordGhost('sunset-coast', ghost, storage)
    expect(readGhost('sunset-coast', storage)).toBeNull()
    recordBestTotal('sunset-coast', 80, storage)
    expect(readGhost('sunset-coast', storage)).toEqual(ghost)
    recordBestTotal('sunset-coast', 70, storage)
    expect(readGhost('sunset-coast', storage)).toBeNull()
    expect(parseGhost({ ...ghost, totalMs: 9000 })).toBeNull()
    expect(parseGhost({ ...ghost, path: '!!' })).toBeNull()
  })
})

describe('서버의 기록 검사', () => {
  it('복귀하자마자 부스터를 써도 통과한다', () => {
    for (const data of TIME_ATTACK_TRACKS) expect(check(data, drive(data, { boost: true, vehicle: 'turbo', stops: true })), data.id).toBeNull()
  }, 120_000)

  it('서버가 쓰는 지름길 파일이 지금 코스와 맞다', () => {
    // 다르면 node scripts/build-shortcut-paths.mjs를 실행한다.
    expect(storedPaths).toEqual(JSON.parse(JSON.stringify(shortcutPaths())))
  })

  it('실제로 달린 기록은 모든 코스에서 통과한다', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      expect(check(data, drive(data, { boost: true, vehicle: 'bike' })), data.id).toBeNull()
      expect(check(data, drive(data, { shortcut: true, resetAt: 20_000 })), `${data.id} 지름길`).toBeNull()
      expect(check(data, drive(data, { shortcut: true, fall: true })), `${data.id} 틈에 떨어짐`).toBeNull()
    }
  }, 180_000)

  it('서버 테스트가 쓰는 예시 기록이 지금 코스에서 통과한다', () => {
    const file = new URL('../server/fixtures/runs.json', import.meta.url)
    const data = TIME_ATTACK_TRACKS[0]
    // 코스나 주행 규칙을 바꿔 실패하면 UPDATE_FIXTURES=1로 한 번 실행해 다시 만든다.
    if (process.env.UPDATE_FIXTURES) writeFileSync(file, `${JSON.stringify({ course: data.id, fast: drive(data, { boost: true }), slow: drive(data) })}\n`)
    const { course, fast, slow } = JSON.parse(readFileSync(file, 'utf8')) as { course: string; fast: Ghost; slow: Ghost }
    expect([check({ id: course }, fast), check({ id: course }, slow)]).toEqual([null, null])
    expect(fast.totalMs).toBeLessThan(slow.totalMs)
  }, 20_000)

  it('꾸며 낸 기록은 거른다', () => {
    const data = TIME_ATTACK_TRACKS[0]
    const ghost = drive(data)
    expect(check(data, ghost)).toBeNull()
    expect(check(data, { ...ghost, totalMs: ghost.totalMs - 5000 })).toBe('path')
    // 점을 하나씩 건너뛰면 두 배로 빠르게 달린 것이 된다.
    expect(check(data, rewrite(ghost, points => points.filter((_, i) => i % 2 === 0)))).toBe('acceleration')
    expect(check(data, rewrite(ghost, points => points.slice(0, Math.floor(points.length * 0.7))))).toBe('checkpoints')
    expect(check(data, rewrite(ghost, points => points.slice(50)))).toBe('start')
    expect(check(data, rewrite(ghost, points => [...points, ...Array<Buffer>(8).fill(points[points.length - 1])]))).toBe('finish')
    // 도로 밖으로 가로지르는 길.
    expect(check(data, rewrite(ghost, points => points.map((point, i) => {
      const moved = Buffer.from(point)
      moved.writeInt16LE(moved.readInt16LE(0) + Math.min(i * 32, 60 * 32), 0)
      return moved
    })))).toBe('road')
    expect(check({ id: 'neon-jetty' }, ghost)).toBe('start')
  }, 30_000)
})
