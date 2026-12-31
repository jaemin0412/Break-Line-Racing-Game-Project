import { describe, expect, it } from 'vitest'
import { bestSplitsStorageKey, bestTotalStorageKey, parseBestTotal, readBestSplits, readBestTotal, recordBestSplits, recordBestTotal } from '../src/game/timeAttackRecord'

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }
}

describe('time-attack total records', () => {
  it('ignores missing, corrupt, non-positive and implausible records', () => {
    expect(parseBestTotal(null)).toBe(0)
    expect(parseBestTotal('nope')).toBe(0)
    expect(parseBestTotal('-2')).toBe(0)
    expect(parseBestTotal('86400001')).toBe(0)
    expect(parseBestTotal('142345')).toBe(142345)
  })

  it('stores the fastest complete run independently for each track', () => {
    const storage = memoryStorage()
    expect(recordBestTotal('harbor-tech-loop', 142_345, storage)).toBe(142_345)
    expect(storage.getItem(bestTotalStorageKey('harbor-tech-loop'))).toBe('142345')
    expect(recordBestTotal('harbor-tech-loop', 145_000, storage)).toBe(142_345)
    expect(recordBestTotal('harbor-tech-loop', 140_000, storage)).toBe(140_000)
    expect(readBestTotal('other-track', storage)).toBe(0)
    expect(recordBestTotal('other-track', 155_000, storage)).toBe(155_000)
    expect(readBestTotal('harbor-tech-loop', storage)).toBe(140_000)
  })

  it('returns split times only when they belong to the stored best run', () => {
    const storage = memoryStorage()
    recordBestTotal('neon-jetty', 60_000, storage)
    recordBestSplits('neon-jetty', [20_000, 41_000, 60_000], storage)
    expect(readBestSplits('neon-jetty', storage)).toEqual([20_000, 41_000, 60_000])
    recordBestTotal('neon-jetty', 59_000, storage)
    expect(readBestSplits('neon-jetty', storage)).toEqual([])
    storage.setItem(bestSplitsStorageKey('neon-jetty'), '[3,2,59000]')
    expect(readBestSplits('neon-jetty', storage)).toEqual([])
    storage.setItem(bestSplitsStorageKey('neon-jetty'), 'broken')
    expect(readBestSplits('neon-jetty', storage)).toEqual([])
  })

  it('keeps the current result usable when storage throws', () => {
    const storage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
    expect(readBestTotal('harbor-tech-loop', storage)).toBe(0)
    expect(recordBestTotal('harbor-tech-loop', 120_000, storage)).toBe(120_000)
  })
})
