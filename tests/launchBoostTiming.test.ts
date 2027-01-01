import { describe, expect, it } from 'vitest'
import { LaunchBoostTiming } from '../src/game/launchBoostTiming'

describe('launch boost timing', () => {
  const armed = () => {
    const timing = new LaunchBoostTiming()
    timing.arm()
    timing.observe(false, 2900)
    return timing
  }

  it('fires at GO for a fresh press just before the signal', () => {
    const timing = armed()
    timing.observe(true, 250)
    expect(timing.begin()).toBe(true)
    expect(timing.advance(true, 16)).toBe(false)
  })

  it('accepts a fresh press just after GO and expires soon', () => {
    const timing = armed()
    expect(timing.begin()).toBe(false)
    expect(timing.advance(false, 200)).toBe(false)
    expect(timing.advance(true, 16)).toBe(true)
    const late = armed()
    late.begin()
    late.advance(false, 360)
    expect(late.advance(true, 16)).toBe(false)
  })

  it('does not reward holding the throttle through the countdown', () => {
    for (const from of [2900, 900]) {
      const timing = armed()
      for (let ms = from; ms > 0; ms -= 100) timing.observe(true, ms)
      expect(timing.begin()).toBe(false)
      expect(timing.advance(true, 16)).toBe(false)
    }
    const before = new LaunchBoostTiming()
    before.arm()
    before.observe(true, 200)
    expect(before.begin()).toBe(false)
  })

  it('lets an early press be released and pressed again in time', () => {
    const timing = armed()
    timing.observe(true, 900)
    timing.observe(false, 500)
    timing.observe(true, 100)
    expect(timing.begin()).toBe(true)
  })
})
