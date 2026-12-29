import { describe, expect, it } from 'vitest'
import { bestLapStorageKey, parseBestLap, readBestLap, recordBestLap } from '../src/game/timeAttackRecord'

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }
}

describe('time-attack lap records', () => {
  it('ignores missing, corrupt, non-positive and implausible records', () => {
    expect(parseBestLap(null)).toBe(0)
    expect(parseBestLap('nope')).toBe(0)
    expect(parseBestLap('-2')).toBe(0)
    expect(parseBestLap('86400001')).toBe(0)
    expect(parseBestLap('81234')).toBe(81234)
  })

  it('stores a personal best per track and only replaces it with a faster lap', () => {
    const storage = memoryStorage()
    expect(recordBestLap('harbor-tech-loop', 92_345, storage)).toBe(92_345)
    expect(storage.getItem(bestLapStorageKey('harbor-tech-loop'))).toBe('92345')
    expect(recordBestLap('harbor-tech-loop', 95_000, storage)).toBe(92_345)
    expect(recordBestLap('harbor-tech-loop', 90_000, storage)).toBe(90_000)
    expect(readBestLap('other-track', storage)).toBe(0)
  })

  it('keeps functioning when storage throws', () => {
    const storage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(readBestLap('harbor-tech-loop', storage)).toBe(0)
    expect(recordBestLap('harbor-tech-loop', 1000, storage)).toBe(1000)
  })
})
