import RECORDS from '../../shared/records.json'

export type RecordStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Per-course full three-lap run record; 랩 수가 달랐던 예전 기록과 섞이지 않게 키에 랩 수를 넣는다. */
export const bestTotalStorageKey = (trackId: string): string => `brakeline.timeAttack.${trackId}.3lap.v${RECORDS.version}.bestTotalMs`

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

export const bestSplitsStorageKey = (trackId: string): string => `brakeline.timeAttack.${trackId}.3lap.v${RECORDS.version}.bestSplits`

/** 최고 기록 때 체크포인트마다 지난 시간(ms). 저장된 최고 기록과 맞지 않으면 비교하지 않도록 빈 배열을 준다. */
export function readBestSplits(trackId: string, storage: RecordStorage | undefined = availableStorage()): number[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(bestSplitsStorageKey(trackId)) ?? 'null')
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 512) return []
    if (!parsed.every((value, i) => Number.isSafeInteger(value) && value >= (i === 0 ? 0 : parsed[i - 1]))) return []
    return parsed[parsed.length - 1] === readBestTotal(trackId, storage) ? parsed : []
  } catch {
    return []
  }
}

/** 최고 기록을 새로 세운 뒤에만 부른다. */
export function recordBestSplits(trackId: string, splits: readonly number[], storage: RecordStorage | undefined = availableStorage()): void {
  try {
    storage?.setItem(bestSplitsStorageKey(trackId), JSON.stringify(splits))
  } catch {
    // 저장하지 못해도 이번 결과에는 영향이 없다.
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
