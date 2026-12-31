import { describe, expect, it } from 'vitest'
import { scatter, sunlightColor } from '../src/game/atmosphere'
import { gullies } from '../src/game/terrain'

const degrees = (value: number) => (value * Math.PI) / 180

describe('atmosphere', () => {
  it('한낮의 천정은 파랗고 지평선은 더 밝다', () => {
    const zenith = scatter(degrees(88), 0.5, degrees(46), 0.004).rayleigh
    const horizon = scatter(degrees(3), 1.6, degrees(46), 0.004).rayleigh
    expect(zenith[2]).toBeGreaterThan(zenith[0] * 2)
    expect(horizon[1]).toBeGreaterThan(zenith[1])
  })

  it('해가 낮을수록 햇빛이 붉어진다', () => {
    const noon = sunlightColor(60, 0.005)
    const dusk = sunlightColor(4, 0.005)
    expect(dusk[2]).toBeLessThan(noon[2] * 0.5)
    expect(dusk[0]).toBe(1)
  })

  it('모든 방향에서 유한한 값을 낸다', () => {
    for (const elevation of [0, 1, 20, 90]) {
      for (const azimuth of [0, 1.5, Math.PI]) {
        for (const sun of [2, 45]) {
          const result = scatter(degrees(elevation), azimuth, degrees(sun), 0.01)
          for (const value of [...result.rayleigh, ...result.mie]) {
            expect(Number.isFinite(value)).toBe(true)
            expect(value).toBeGreaterThanOrEqual(0)
          }
        }
      }
    }
  })
})

describe('gullies', () => {
  it('평지는 깎지 않고 비탈에서는 범위 안의 골을 만든다', () => {
    expect(gullies(12, 40, 0, 0)).toBe(0)
    let low = Infinity
    let high = -Infinity
    for (let i = 0; i < 400; i += 1) {
      const value = gullies(i * 3.7, i * 1.9, 0.8, 0.3)
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
    expect(low).toBeGreaterThan(-1.2)
    expect(high).toBeLessThan(1.2)
    expect(high - low).toBeGreaterThan(0.5)
  })
})
