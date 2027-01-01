import { afterEach, describe, expect, it, vi } from 'vitest'
import { CoverDrive } from '../src/game/cover'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { openedByInvite } from '../src/net/session'

describe('시작 화면의 주행 장면', () => {
  it('모든 코스에서 차와 카메라가 도로 안에 머물고 튀지 않는다', () => {
    for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const track = new Track(data)
      const cover = new CoverDrive(track)
      let last = cover.car(0)
      for (let i = 0; i < 60 * 45; i += 1) {
        cover.step(1 / 60)
        const own = cover.car(0)
        expect(Math.hypot(own.x - last.x, own.z - last.z)).toBeLessThan(1)
        last = own
        if (i % 20) continue
        const cars = [0, 1, 2, 3].map(index => cover.car(index))
        for (const car of cars) expect(track.nearest(car.x, car.z, track.id).distance).toBeLessThan(track.halfWidth - 0.8)
        for (let a = 0; a < 4; a += 1) for (let b = a + 1; b < 4; b += 1) expect(Math.hypot(cars[a].x - cars[b].x, cars[a].z - cars[b].z)).toBeGreaterThan(2.6)
        const eye = cover.shot()
        expect(track.nearest(eye.x, eye.z, track.id).distance).toBeLessThan(track.halfWidth)
        // 카메라가 다른 차 안에 들어가지 않는다.
        for (const car of cars) expect(Math.hypot(car.x - eye.x, car.z - eye.z)).toBeGreaterThan(2.2)
      }
      expect(cover.s).toBeGreaterThan(200)
    }
  })

  it('움직임 줄이기에서는 첫 구도에 머문다', () => {
    const cover = new CoverDrive(new Track(DEFAULT_TRACK))
    const before = cover.shot(true)
    cover.step(0)
    expect(cover.shot(true)).toEqual(before)
  })
})

describe('초대 링크', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('스스로 만든 코드와 초대받은 코드를 구분한다', () => {
    vi.stubGlobal('location', { search: '?room=ABCDEF' })
    vi.stubGlobal('history', { state: null })
    expect(openedByInvite()).toBe(true)
    vi.stubGlobal('history', { state: { ownRoom: true } })
    expect(openedByInvite()).toBe(false)
    vi.stubGlobal('location', { search: '' })
    expect(openedByInvite()).toBe(false)
  })
})
