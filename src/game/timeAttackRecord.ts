export type RecordStorage = Pick<Storage, 'getItem' | 'setItem'>

export const bestLapStorageKey = (trackId: string): string => `brakeline.timeAttack.${trackId}.bestLapMs`

export function parseBestLap(raw: string | null): number {
  if (raw === null) return 0
  const value = Number(raw)
  return Number.isSafeInteger(value) && value > 0 && value <= 86_400_000 ? value : 0
}

function availableStorage(): RecordStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readBestLap(trackId: string, storage: RecordStorage | undefined = availableStorage()): number {
  try {
    return parseBestLap(storage?.getItem(bestLapStorageKey(trackId)) ?? null)
  } catch {
    return 0
  }
}

/** Returns the persisted best; unavailable storage never prevents a lap from being recorded in memory. */
export function recordBestLap(trackId: string, lapMs: number, storage: RecordStorage | undefined = availableStorage()): number {
  const previous = readBestLap(trackId, storage)
  const candidate = Math.round(lapMs)
  if (!Number.isSafeInteger(candidate) || candidate <= 0 || candidate > 86_400_000 || (previous > 0 && candidate >= previous)) return previous
  try {
    storage?.setItem(bestLapStorageKey(trackId), String(candidate))
  } catch {
    // The new value is still returned for this session when browser storage is unavailable.
  }
  return candidate
}
