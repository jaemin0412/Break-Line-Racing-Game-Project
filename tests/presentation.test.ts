import { describe, expect, it } from 'vitest'
import { CourseIntro, cruise, finishShot, INTRO_MS, replayShot } from '../src/game/cinematics'
import { CONFIG } from '../src/game/config'
import { CornerMap } from '../src/game/cornerPreview'
import { OwnCar } from '../src/game/localCar'
import { REPLAY_SAMPLE_MS, ReplayRecording, type ReplayFrame } from '../src/game/replay'
import { Track } from '../src/game/track'
import { TIME_ATTACK_TRACKS, timeAttackMaxSpeed } from '../src/game/tracks'
import { courseShape } from '../src/ui/coursePanel'
import { steerFromOffset } from '../src/ui/touchControls'
import rules from '../shared/rules.json'

const chase = { ...CONFIG.camera }
const frame = (x: number, extra: Partial<ReplayFrame> = {}): ReplayFrame => ({ x, z: 0, yaw: 0, vx: 0, vz: 0, steer: 0, drift: 0, throttle: 1, brake: 0, boosting: false, ...extra })

describe('연출 카메라', () => {
  it('코스 소개는 추적 카메라 자리에서 끝나 출발 장면으로 이어진다', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const track = new Track(data)
      const start = track.pointAt(-5, 0)
      const intro = new CourseIntro(track, new CornerMap(track), () => 0, start, chase)
      const last = intro.at(INTRO_MS)
      expect(Math.hypot(last.x - (start.x - Math.sin(start.yaw) * chase.distance), last.z - (start.z - Math.cos(start.yaw) * chase.distance))).toBeLessThan(0.01)
      expect(last.fov).toBeCloseTo(chase.fov)
      for (let ms = 0; ms <= INTRO_MS; ms += 200) expect(Object.values(intro.at(ms)).every(Number.isFinite)).toBe(true)
    }
  })

  it('결승 장면은 차 뒤에서 시작해 앞으로 돌아간다', () => {
    const car = { x: 0, y: 0, z: 0, yaw: 0 }
    expect(finishShot(car, 0, chase).z).toBeCloseTo(-chase.distance)
    expect(finishShot(car, 2.6, chase).z).toBeGreaterThan(3)
  })

  it('리플레이 중계는 위치만으로 정해지고 지름길에서는 위에서 따라간다', () => {
    const track = new Track(TIME_ATTACK_TRACKS[0])
    const at = (s: number) => replayShot(track, track.pointAt(s, 0), 'auto', () => 0)
    expect(at(300)).toEqual(at(300))
    expect(new Set(Array.from({ length: 40 }, (_, i) => at(i * track.length / 40).key.replace(/\d+/, ''))).size).toBeGreaterThanOrEqual(4)
    const middle = track.shortcuts[0].samples[Math.floor(track.shortcuts[0].samples.length / 2)]
    expect(replayShot(track, { ...middle, yaw: 0 }, 'trackside', () => 0).key).toMatch(/^air/)
  })

  it('결승선을 지난 차는 벽에 박지 않고 길을 따라간다', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const track = new Track(data)
      const car = new OwnCar()
      const start = track.pointAt(2, 2)
      car.place(start.x, start.z, start.yaw)
      const speed = timeAttackMaxSpeed(data)
      car.vx = Math.sin(start.yaw) * speed
      car.vz = Math.cos(start.yaw) * speed
      car.forward = speed
      let wall = 0
      for (let i = 0; i < 60 * 15; i += 1) {
        const input = { handbrake: false, handbrakeStrength: 0, boost: false, ...cruise(track, car) }
        wall = Math.max(wall, car.step(1 / 60, input, track, { ...rules.car, maxSpeed: speed }, track.id))
      }
      expect(wall, data.id).toBeLessThan(2.5)
      expect(car.forward, data.id).toBeGreaterThan(4)
    }
  })
})

describe('리플레이 기록', () => {
  it('일정 간격으로 남기고 사이를 잇는다', () => {
    const recording = new ReplayRecording()
    let x = 0
    recording.step(0, () => [{ seat: 'p1', vehicle: 'kart', frame: frame(0) }])
    for (let i = 0; i < 60; i += 1) recording.step(1 / 60, () => [{ seat: 'p1', vehicle: 'kart', frame: frame(x += 1) }])
    expect(recording.durationMs).toBe(1000)
    const track = recording.tracks.get('p1')!
    expect(track.at(REPLAY_SAMPLE_MS * 2.5).x).toBeCloseTo(2.5)
    expect(track.at(99_999).x).toBe(20)
    recording.close()
    recording.step(1, () => { throw new Error('닫힌 뒤에는 읽지 않는다') })
  })

  it('트랙 복귀로 순간 이동한 구간은 미끄러지듯 잇지 않는다', () => {
    const recording = new ReplayRecording()
    recording.step(0, () => [{ seat: 'p1', vehicle: 'kart', frame: frame(0) }])
    recording.step(0.05, () => [{ seat: 'p1', vehicle: 'kart', frame: frame(80) }])
    expect(recording.tracks.get('p1')!.at(25).x).toBe(0)
  })
})

describe('코스 선택과 터치', () => {
  it('모든 코스의 지도가 그림 칸 안에 들어간다', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const shape = courseShape(data)
      const numbers = [shape.road, ...shape.shortcuts].join(' ').match(/-?\d+(\.\d+)?/g)!.map(Number)
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(5)
      expect(Math.max(...numbers)).toBeLessThanOrEqual(95)
      expect(shape.corners).toBeGreaterThan(5)
    }
  })

  it('조향판은 가운데에서 꺾이지 않고 끝에 닿기 전에 끝까지 꺾인다', () => {
    expect(steerFromOffset(0.03)).toBeCloseTo(0)
    expect(steerFromOffset(0.75)).toBe(1)
    expect(steerFromOffset(-1)).toBe(-1)
    expect(steerFromOffset(0.3)).toBeGreaterThan(0.1)
    expect(steerFromOffset(0.3)).toBeLessThan(0.5)
  })
})
