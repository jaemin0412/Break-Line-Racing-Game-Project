import { describe, expect, it } from 'vitest'
import { PROGRESS_STALL_MS, ProgressReconciler } from '../src/game/progression'
import { angleDelta } from '../src/game/remoteCar'

const N = 12

describe('race progress reconciliation', () => {
  it('tolerates the server trailing by the network delay', () => {
    const reconciler = new ProgressReconciler()
    // 체크포인트를 0.7초마다 지나고 서버가 한 칸씩 늦게 따라오는 정상 주행.
    for (let i = 0; i < 10; i += 1) {
      expect(reconciler.shouldAdopt({ lap: 1, cp: i + 1 }, { lap: 1, cp: i }, N, i * 700)).toBe(false)
    }
  })

  it('rolls back once the server has stopped behind the local car', () => {
    const reconciler = new ProgressReconciler()
    expect(reconciler.shouldAdopt({ lap: 1, cp: 4 }, { lap: 1, cp: 4 }, N, 0)).toBe(false)
    expect(reconciler.shouldAdopt({ lap: 1, cp: 5 }, { lap: 1, cp: 4 }, N, 10_000)).toBe(false)
    expect(reconciler.shouldAdopt({ lap: 1, cp: 7 }, { lap: 1, cp: 4 }, N, 10_000 + PROGRESS_STALL_MS - 1)).toBe(false)
    expect(reconciler.shouldAdopt({ lap: 1, cp: 7 }, { lap: 1, cp: 4 }, N, 10_000 + PROGRESS_STALL_MS)).toBe(true)
  })

  it('follows the server at once when it is ahead or did not credit a lap', () => {
    expect(new ProgressReconciler().shouldAdopt({ lap: 1, cp: 4 }, { lap: 1, cp: 6 }, N, 0)).toBe(true)
    expect(new ProgressReconciler().shouldAdopt({ lap: 2, cp: 0 }, { lap: 1, cp: 0 }, N, 0)).toBe(true)
  })
})

describe('published yaw', () => {
  it('keeps the heading but stays within half a turn after many laps', () => {
    for (const yaw of [21, -21, 100.5, -100.5]) {
      const wrapped = angleDelta(0, yaw)
      expect(Math.abs(wrapped)).toBeLessThanOrEqual(Math.PI)
      expect(Math.sin(wrapped)).toBeCloseTo(Math.sin(yaw))
      expect(Math.cos(wrapped)).toBeCloseTo(Math.cos(yaw))
    }
  })
})
