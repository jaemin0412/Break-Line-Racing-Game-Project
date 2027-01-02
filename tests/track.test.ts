import { describe, expect, it } from 'vitest'
import { DEFAULT_TRACK, Track } from '../src/game/track'
import { COURSE_THEMES, ONLINE_COURSES, TIME_ATTACK_TRACKS, timeAttackMaxSpeed } from '../src/game/tracks'
import { checkpointsForShortcut } from '../src/game/progression'

const track = new Track(DEFAULT_TRACK)

function maxHeadingChange(course: Track, window: number): number {
  const samples = course.samples
  let best = 0
  for (let start = 0; start < samples.length; start += 4) {
    let change = 0
    for (let offset = 0; offset < window; offset += 1) {
      const a = samples[(start + offset) % samples.length]
      const b = samples[(start + offset + 1) % samples.length]
      const delta = Math.atan2(b.tx, b.tz) - Math.atan2(a.tx, a.tz)
      change += Math.atan2(Math.sin(delta), Math.cos(delta))
    }
    best = Math.max(best, Math.abs(change))
  }
  return best
}

function minNonAdjacentGap(course: Track, minArcSeparation = 36): number {
  const samples = course.samples
  let minimum = Infinity
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + minArcSeparation; j < samples.length; j += 1) {
      if (samples.length - (j - i) < minArcSeparation) continue
      minimum = Math.min(minimum, Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z))
    }
  }
  return minimum
}

describe('track sampling', () => {
  it('is a closed technical circuit about three kilometres long', () => {
    expect(track.length).toBeGreaterThan(2300)
    expect(track.length).toBeLessThan(3300)
    expect(track.laps).toBe(3)
    expect(track.checkpoints).toBe(20)
  })

  it('resamples the centreline at one metre and closes the loop', () => {
    const samples = track.samples
    expect(samples.length).toBe(Math.round(track.length))
    for (let i = 0; i < samples.length; i += 1) {
      const a = samples[i]
      const b = samples[(i + 1) % samples.length]
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(0.9)
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(1.1)
    }
    expect(samples[0].s).toBe(0)
  })

  it('gives every sample an orthonormal tangent and right vector', () => {
    for (const sample of track.samples) {
      expect(Math.hypot(sample.tx, sample.tz)).toBeCloseTo(1, 6)
      expect(Math.hypot(sample.rx, sample.rz)).toBeCloseTo(1, 6)
      expect(sample.tx * sample.rx + sample.tz * sample.rz).toBeCloseTo(0, 6)
      // Right is the tangent turned a quarter turn clockwise on the ground plane.
      expect(sample.rx).toBeCloseTo(sample.tz, 6)
      expect(sample.rz).toBeCloseTo(-sample.tx, 6)
    }
  })

  it('spaces the checkpoints evenly around the lap', () => {
    const gap = track.length / track.checkpoints
    expect(track.checkpointPoints).toHaveLength(track.checkpoints)
    for (let i = 0; i < track.checkpoints; i += 1) {
      const a = track.checkpoint(i)
      const expected = track.pointAt(i * gap, 0)
      expect(Math.hypot(a.x - expected.x, a.z - expected.z)).toBeLessThan(1.1)
      expect(track.distanceToCheckpoint(a.x, a.z, i)).toBeCloseTo(0, 6)
    }
  })

  it('테마마다 코스가 두 개 이상이고, 별 다섯 단계가 모두 있다', () => {
    const counts = new Map<string, number>()
    for (const { theme } of ONLINE_COURSES) counts.set(theme, (counts.get(theme) ?? 0) + 1)
    expect([...counts.keys()].sort()).toEqual([...COURSE_THEMES].sort())
    for (const [theme, count] of counts) expect(count, theme).toBeGreaterThanOrEqual(2)
    expect(new Set(TIME_ATTACK_TRACKS.map(item => item.id)).size).toBe(TIME_ATTACK_TRACKS.length)
    expect([...new Set(TIME_ATTACK_TRACKS.map(item => item.difficulty))].sort()).toEqual([1, 2, 3, 4, 5])
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      expect(course.laps, data.id).toBe(3)
      expect(course.checkpoints, data.id).toBe(20)
      expect(course.length, data.id).toBeGreaterThan(2300)
      expect(course.length, data.id).toBeLessThan(3300)
      expect(timeAttackMaxSpeed(data), data.id).toBeGreaterThanOrEqual(28)
      expect(timeAttackMaxSpeed(data), data.id).toBeLessThanOrEqual(52)
    }
  })

  it('gives each time-attack course a narrowed shortcut saving at least 20% over 2–5 checkpoints', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      expect(course.shortcuts.length, data.id).toBeGreaterThan(0)
      for (const shortcut of course.shortcuts) {
        const checkpointSpan = (shortcut.toCheckpoint - shortcut.fromCheckpoint + course.checkpoints) % course.checkpoints
        const replacedMainLength = (shortcut.toS - shortcut.fromS + course.length) % course.length
        expect(checkpointSpan, data.id).toBeGreaterThanOrEqual(2)
        expect(checkpointSpan, data.id).toBeLessThanOrEqual(5)
        expect(shortcut.length, `${data.id}/${shortcut.id} should save at least 20%`).toBeLessThan(replacedMainLength * 0.8)
        expect(shortcut.width, data.id).toBeLessThan(course.width)
        expect(shortcut.width, data.id).toBeGreaterThan(course.width * 0.65)
        expect(shortcut.samples.length, data.id).toBeGreaterThan(20)
        const middle = shortcut.samples[Math.floor(shortcut.samples.length / 2)]
        const nearest = course.nearest(middle.x, middle.z)
        expect(nearest.pathId, data.id).toBe(shortcut.id)
        expect(nearest.distance, data.id).toBeLessThan(0.5)
        expect(nearest.halfWidth, data.id).toBeCloseTo(shortcut.width / 2)
        const entry = course.checkpoint(shortcut.fromCheckpoint)
        const exit = course.checkpoint(shortcut.toCheckpoint)
        expect(course.distanceToCheckpoint(entry.x, entry.z, shortcut.fromCheckpoint), data.id).toBeCloseTo(0)
        expect(course.distanceToCheckpoint(exit.x, exit.z, shortcut.toCheckpoint), data.id).toBeCloseTo(0)
        const credited = checkpointsForShortcut(shortcut.fromCheckpoint, shortcut.toCheckpoint, course.checkpoints)
        expect(credited, data.id).toHaveLength(checkpointSpan)
        expect(credited.at(-1), data.id).toBe(shortcut.toCheckpoint)
      }
    }
  })

  it('adds smooth climbs and descents with bounded grades to every time-attack course', () => {
    for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const course = new Track(data)
      const heights = course.samples.map(sample => sample.y)
      // 점프대는 더 가파르므로 따로 본다.
      const grades = course.samples.filter(sample => !sample.lift).map(sample => sample.grade)
      expect(Math.max(...heights) - Math.min(...heights), data.id).toBeGreaterThan(12)
      expect(Math.max(...grades), data.id).toBeGreaterThan(0.08)
      expect(Math.min(...grades), data.id).toBeLessThan(-0.07)
      expect(Math.max(...grades.map(Math.abs)), data.id).toBeLessThanOrEqual(0.19)
      const point = course.pointAt(course.length * 0.37, 0)
      const nearest = course.nearest(point.x, point.z)
      expect(point.y, data.id).toBeGreaterThan(0)
      expect(nearest.y, data.id).toBeCloseTo(point.y, 0)
    }
  })

  it('climbs a ramp, breaks the road at the lip and lands level with both road joins', () => {
    for (const data of [DEFAULT_TRACK, ...TIME_ATTACK_TRACKS]) {
      const course = new Track(data)
      for (const shortcut of course.shortcuts) {
        const where = `${data.id}/${shortcut.id}`
        const { takeoffS, landS } = shortcut.jump!
        const lift = (s: number) => shortcut.samples.find(sample => sample.s >= s)!.lift!
        expect(shortcut.samples[0].y, `${where} entry`).toBeCloseTo(course.pointAt(shortcut.fromS, 0).y, 1)
        expect(shortcut.samples.at(-1)!.y, `${where} exit`).toBeCloseTo(course.pointAt(shortcut.toS, 0).y, 1)
        expect([lift(shortcut.clearFrom), lift(shortcut.clearTo)], where).toEqual([0, 0])
        expect(lift(takeoffS), `${where} lip`).toBeCloseTo(5, 0)
        expect(lift(landS), `${where} landing`).toBeGreaterThan(3)
        expect(landS - takeoffS, `${where} gap`).toBeCloseTo(32)
        // 날아가는 동안 똑바로 가도 벽에 닿지 않게 틈 앞뒤는 곧다.
        const across = shortcut.samples.filter(sample => sample.s > takeoffS - 20 && sample.s < landS + 10)
        for (const sample of across) expect(sample.tx * across[0].tx + sample.tz * across[0].tz, `${where} straight`).toBeGreaterThan(0.985)
      }
    }
  })

  it('keeps the preferred shortcut at its offset fork and merge coordinates', () => {
    const data = TIME_ATTACK_TRACKS[0]
    const course = new Track(data)
    const route = course.shortcuts[0]
    for (const join of [route.samples[0], route.samples[route.samples.length - 1]]) {
      expect(course.nearest(join.x, join.z, route.id).pathId).toBe(route.id)
    }
  })

  it('본선과 지름길의 벽이 갈림목에서 끊기거나 튀지 않는다', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      for (const route of course.shortcuts) {
        // 지름길의 본선 쪽이 아닌 가장자리를 따라가면 벽까지의 거리와 노면 높이가 계속 이어져야 한다.
        for (const [s, sign] of [[route.fromS, 1], [route.toS, -1]] as const) {
          let path = sign > 0 ? course.id : route.id
          let previousY: number | undefined
          for (let k = -12; k < Math.min(45, route.length / 2); k += 0.5) {
            const along = sign > 0 ? k : route.length - k
            const sample = route.samples[Math.max(0, Math.min(route.samples.length - 1, Math.round(along / route.length * (route.samples.length - 1))))]
            const outer = route.joinSide * ((sample.half ?? 0) - 0.5)
            const point = k < 0 ? course.pointAt(s + k * sign, route.joinSide * (course.halfWidth - 0.5)) : { x: sample.x + sample.rx * outer, z: sample.z + sample.rz * outer }
            const near = course.nearest(point.x, point.z, path)
            path = near.pathId
            // 가장자리 안쪽 0.5m이므로 어느 도로로 보더라도 벽 안에 있어야 한다.
            expect(near.distance, `${data.id} ${k}`).toBeLessThan(near.halfWidth + 0.6)
            if (previousY !== undefined) expect(Math.abs(near.y - previousY), `${data.id} ${k}`).toBeLessThan(0.5)
            previousY = near.y
          }
        }
        for (const sample of route.samples) expect(Math.abs(sample.grade), data.id).toBeLessThan(0.47)
      }
    }
  })

  it('keeps shortcut joins level and tangent-continuous, with clearance at raised crossings', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      for (const route of course.shortcuts) {
        const joins = [
          { sample: route.samples[0], mainS: route.fromS },
          { sample: route.samples[route.samples.length - 1], mainS: route.toS },
        ]
        for (const { sample, mainS } of joins) {
          const edgeBefore = course.pointAt(mainS - 2, route.joinSide * route.joinOffset)
          const edgeAfter = course.pointAt(mainS + 2, route.joinSide * route.joinOffset)
          const edgeYaw = Math.atan2(edgeAfter.x - edgeBefore.x, edgeAfter.z - edgeBefore.z)
          const routeYaw = Math.atan2(sample.tx, sample.tz)
          const tangentError = Math.abs(Math.atan2(Math.sin(routeYaw - edgeYaw), Math.cos(routeYaw - edgeYaw)))
          expect(Math.hypot(sample.x - course.pointAt(mainS, route.joinSide * route.joinOffset).x,
            sample.z - course.pointAt(mainS, route.joinSide * route.joinOffset).z), `${data.id}/${route.id} join offset`).toBeLessThan(0.5)
          expect(Math.abs(sample.y - course.pointAt(mainS, 0).y), `${data.id}/${route.id} join height`).toBeLessThan(0.12)
          expect(tangentError, `${data.id}/${route.id} join tangent`).toBeLessThanOrEqual(18 * Math.PI / 180)
        }

        // 갈라진 뒤에는 합쳐질 때까지 본선 위를 다시 지나지 않는다.
        for (const branch of route.samples) {
          if (branch.s <= route.clearFrom || branch.s >= route.clearTo) continue
          expect(course.nearest(branch.x, branch.z, course.id).pathId === route.id || course.outsideMain(branch.x, branch.z, branch.y) > 0, `${data.id}/${route.id} at ${branch.s}`).toBe(true)
          const nearest = Math.min(...course.samples.map(main => Math.hypot(branch.x - main.x, branch.z - main.z)))
          expect(nearest, `${data.id}/${route.id} at ${branch.s}`).toBeGreaterThan(course.halfWidth + branch.half! - 0.2)
        }
      }
    }
  })

  it('contains sustained near-right-angle turns and broad hairpins', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      expect(maxHeadingChange(course, 60), `${data.id} 90-degree corner`).toBeGreaterThan(1.3)
      expect(maxHeadingChange(course, 140), `${data.id} hairpin`).toBeGreaterThan(2.5)
    }
  })

  it('keeps non-adjacent road ribbons separated by at least their width', () => {
    for (const data of TIME_ATTACK_TRACKS) {
      const course = new Track(data)
      expect(minNonAdjacentGap(course), data.id).toBeGreaterThan(course.width + 0.75)
    }
  })
})

describe('track queries', () => {
  it('reports the signed lateral offset of a point beside the centreline', () => {
    const point = track.pointAt(120, 5)
    const near = track.nearest(point.x, point.z)
    expect(near.lateral).toBeCloseTo(5, 1)
    expect(near.distance).toBeCloseTo(5, 1)
    expect(track.samples[near.index].s).toBeGreaterThan(115)
    expect(track.samples[near.index].s).toBeLessThan(125)
  })

  it('projects onto the nearest segment rather than snapping to a one-metre sample', () => {
    const a = track.samples[150]
    const b = track.samples[151]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const length = Math.hypot(dx, dz)
    const rx = dz / length
    const rz = -dx / length
    const x = (a.x + b.x) / 2 + rx * 7
    const z = (a.z + b.z) / 2 + rz * 7
    const near = track.nearest(x, z)
    expect(near.distance).toBeCloseTo(7, 3)
    expect(near.lateral).toBeCloseTo(7, 3)
    expect(Math.hypot(x - (near.cx + near.rx * near.lateral), z - (near.cz + near.rz * near.lateral))).toBeLessThan(1e-6)
  })

  it('wraps arc length and keeps the heading along the track', () => {
    const wrapped = track.pointAt(-track.length + 40, 0)
    const direct = track.pointAt(40, 0)
    expect(wrapped.x).toBeCloseTo(direct.x, 6)
    expect(wrapped.z).toBeCloseTo(direct.z, 6)
    expect(wrapped.y).toBeCloseTo(direct.y, 6)
    expect(Math.hypot(Math.sin(wrapped.yaw), Math.cos(wrapped.yaw))).toBeCloseTo(1, 6)
  })

  it('wraps checkpoint indices in both directions', () => {
    const first = track.checkpoint(0)
    expect(track.checkpoint(track.checkpoints)).toEqual(first)
    expect(track.checkpoint(-track.checkpoints)).toEqual(first)
  })

  it('measures distance from the centreline, not from the nearest sample index', () => {
    const centre = track.pointAt(200, 0)
    expect(track.distanceToCenter(centre.x, centre.z)).toBeLessThan(1)
    const outside = track.pointAt(200, track.halfWidth + 20)
    expect(track.distanceToCenter(outside.x, outside.z)).toBeGreaterThan(track.halfWidth + 10)
  })
})
