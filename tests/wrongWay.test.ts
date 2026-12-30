import { describe, expect, it } from 'vitest'
import { WrongWayDetector } from '../src/game/wrongWay'

describe('wrong-way warning', () => {
  it('waits for sustained reverse motion and clears after forward recovery', () => {
    const detector = new WrongWayDetector()
    for (let i = 0; i < 9; i += 1) expect(detector.update(-6, 0.05)).toBe(false)
    expect(detector.update(-6, 0.05)).toBe(true)

    for (let i = 0; i < 6; i += 1) expect(detector.update(5, 0.05)).toBe(true)
    expect(detector.update(5, 0.05)).toBe(false)
  })

  it('ignores a short slide and clamps long frame gaps', () => {
    const detector = new WrongWayDetector()
    expect(detector.update(-8, 0.2)).toBe(false)
    for (let i = 0; i < 8; i += 1) detector.update(0, 0.05)
    expect(detector.active).toBe(false)
  })
})
