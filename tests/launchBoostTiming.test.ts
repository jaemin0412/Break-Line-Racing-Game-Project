import { describe, expect, it } from 'vitest'
import { LaunchBoostTiming } from '../src/game/launchBoostTiming'

describe('launch boost timing', () => {
  it('fires at GO for a brief throttle tap during the final countdown window', () => {
    const timing = new LaunchBoostTiming()
    timing.arm()
    timing.observe(true, 950)
    timing.observe(false, 700)

    expect(timing.begin()).toBe(true)
    expect(timing.advance(false, 16)).toBe(false)
  })

  it('accepts a throttle press just after GO', () => {
    const timing = new LaunchBoostTiming()
    timing.arm()

    expect(timing.begin()).toBe(false)
    expect(timing.advance(true, 16)).toBe(true)
  })

  it('does not capture an early press and expires the post-GO grace', () => {
    const timing = new LaunchBoostTiming()
    timing.arm()
    timing.observe(true, 1600)

    expect(timing.begin()).toBe(false)
    expect(timing.advance(false, 450)).toBe(false)
    expect(timing.advance(true, 16)).toBe(false)
  })
})
