import { describe, expect, it } from 'vitest'
import { raceDistance, ShortcutRun } from '../src/game/shortcutRun'
import { DEFAULT_TRACK, Track, type TrackShortcut } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'

/** 지름길의 표본을 차례로 밟으며 인정된 지름길을 모은다. */
function drive(track: Track, route: TrackShortcut, samples: readonly { x: number; z: number }[], cp = route.fromCheckpoint) {
  const run = new ShortcutRun()
  const credited: string[] = []
  for (const sample of samples) {
    const passed = run.update(track, sample.x, sample.z, cp)
    if (!passed) continue
    credited.push(passed.id)
    cp = passed.toCheckpoint
  }
  return credited
}

describe('지름길 통과', () => {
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

    it(`${data.name}: 지름길 위의 거리는 입구에서 출구까지 이어진다`, () => {
      for (const route of track.shortcuts) {
        expect(raceDistance(track, { pathId: route.id, pathS: 0 })).toBeCloseTo(route.fromS)
        expect(raceDistance(track, { pathId: route.id, pathS: route.length })).toBeCloseTo(route.toS)
      }
    })
  }
})
