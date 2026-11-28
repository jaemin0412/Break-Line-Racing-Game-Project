import { describe, expect, it } from 'vitest'
import { DEFAULT_TRACK, Track } from '../src/game/track'

const track = new Track(DEFAULT_TRACK)

describe('track sampling', () => {
  it('is a closed circuit about half a kilometre long', () => {
    expect(track.length).toBeGreaterThan(480)
    expect(track.length).toBeLessThan(600)
    expect(track.laps).toBe(3)
    expect(track.checkpoints).toBe(12)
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
      const b = track.checkpoint(i + 1)
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(gap * 0.8)
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(gap * 1.2)
      expect(track.distanceToCheckpoint(a.x, a.z, i)).toBeCloseTo(0, 6)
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

  it('wraps arc length and keeps the heading along the track', () => {
    const wrapped = track.pointAt(-track.length + 40, 0)
    const direct = track.pointAt(40, 0)
    expect(wrapped.x).toBeCloseTo(direct.x, 6)
    expect(wrapped.z).toBeCloseTo(direct.z, 6)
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
