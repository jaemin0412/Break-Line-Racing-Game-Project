import DRIVER_IDS from '../../shared/drivers.json'

/** 드라이버 ID. 서버와 함께 쓰는 `shared/drivers.json`이 목록이고, 이름은 `driver.<id>` 문구, 파일은 `manifest.json`에 있다. */
export type DriverId = string

export const DRIVERS: readonly DriverId[] = DRIVER_IDS
export const DEFAULT_DRIVER_ID: DriverId = DRIVERS[0]
export const DRIVER_SAVE_KEY = 'brakeline.driver'

export function isDriverId(value: unknown): value is DriverId {
  return typeof value === 'string' && DRIVERS.includes(value)
}

export function readDriverPreference(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): DriverId {
  try {
    const stored = storage?.getItem(DRIVER_SAVE_KEY)
    return isDriverId(stored) ? stored : DEFAULT_DRIVER_ID
  } catch {
    return DEFAULT_DRIVER_ID
  }
}

export function writeDriverPreference(value: DriverId, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(DRIVER_SAVE_KEY, value) } catch {}
}
