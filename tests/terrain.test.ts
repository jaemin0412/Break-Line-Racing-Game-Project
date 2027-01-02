import { describe, expect, it } from 'vitest'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { TIME_ATTACK_TRACKS } from '../src/game/tracks'
import { SEA_LEVEL, Terrain, type TerrainStyle } from '../src/game/terrain'

const STYLE: TerrainStyle = { hills: 26, mountains: 120, terrace: 0.85, erosion: 1, sea: { x: 0.841, z: 0.541 } }

describe('terrain', () => {
  for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
    const track = new Track(data)
    const terrain = new Terrain(track, STYLE)

    it(`${data.id} (${data.points.length}): 지면이 도로와 지름길을 뚫고 올라오지 않는다`, () => {
      const roads = [{ samples: track.samples, half: track.halfWidth + 4.2 }, ...track.shortcuts.map(route => ({ samples: route.samples, half: route.width / 2 }))]
      for (const road of roads) {
        for (const sample of road.samples) {
          for (const lateral of [-1, -0.5, 0, 0.5, 1]) {
            const x = sample.x + sample.rx * road.half * lateral
            const z = sample.z + sample.rz * road.half * lateral
            expect(terrain.heightAt(x, z)).toBeLessThan(sample.y + 0.02)
          }
        }
      }
    })

    it(`${data.id} (${data.points.length}): 주 코스 가장자리에서 지면이 꺼지지 않는다`, () => {
      for (const sample of track.samples) {
        for (const side of [-1, 1]) {
          const x = sample.x + sample.rx * side * track.halfWidth
          const z = sample.z + sample.rz * side * track.halfWidth
          // 점프대는 땅에서 솟은 것이므로 솟기 전의 높이와 견준다. 더 낮은 다른 구간과 겹치는 곳은 그쪽 도로에 맞춘다.
          const others = track.samples.some(other => other.y < sample.y - 0.6 && Math.hypot(other.x - x, other.z - z) < track.halfWidth + 14)
            || track.shortcuts.some(route => route.samples.some(other => other.y < sample.y - 0.3 && Math.hypot(other.x - x, other.z - z) < route.width / 2 + 14))
          // 지름길이 점프대 옆으로 합류하는 몇 미터는 길 아래 땅이 2m쯤 파인다. 길 옆면에 가려 보이지 않는다.
          if (!others) expect(terrain.heightAt(x, z)).toBeGreaterThan(sample.y - (sample.lift ?? 0) - 2.2)
        }
      }
    })

    it(`${data.id} (${data.points.length}): 바다 쪽 끝은 수면 아래로 내려간다`, () => {
      expect(terrain.heightAt(terrain.xs[terrain.xs.length - 1], terrain.zs[terrain.zs.length - 1])).toBeLessThan(SEA_LEVEL)
    })
  }
})
