export type RecordStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Per-course full two-lap run record; legacy best-lap keys are intentionally not reused. */
export const bestTotalStorageKey = (trackId: string): string => `brakeline.timeAttack.${trackId}.bestTotalMs`

export function parseBestTotal(raw: string | null): number {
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

export function readBestTotal(trackId: string, storage: RecordStorage | undefined = availableStorage()): number {
  try {
    return parseBestTotal(storage?.getItem(bestTotalStorageKey(trackId)) ?? null)
  } catch {
    return 0
  }
}

/** Saves the fastest complete time-attack run; storage failure never blocks the current result. */
export function recordBestTotal(trackId: string, totalMs: number, storage: RecordStorage | undefined = availableStorage()): number {
  const previous = readBestTotal(trackId, storage)
  const candidate = Math.round(totalMs)
  if (!Number.isSafeInteger(candidate) || candidate <= 0 || candidate > 86_400_000 || (previous > 0 && candidate >= previous)) return previous
  try {
    storage?.setItem(bestTotalStorageKey(trackId), String(candidate))
  } catch {
    // The new value is still returned for this session when browser storage is unavailable.
  }
  return candidate
}
