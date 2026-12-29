import type { VehicleId } from '../net/protocol'
export type { VehicleId } from '../net/protocol'

export const VEHICLES = [
  { id: 'kart', label: 'vehicle.kart', description: 'vehicle.kart.description' },
  { id: 'bike', label: 'vehicle.bike', description: 'vehicle.bike.description' },
  { id: 'atv', label: 'vehicle.atv', description: 'vehicle.atv.description' },
] as const

export const DEFAULT_VEHICLE_ID: VehicleId = 'kart'
export const VEHICLE_SAVE_KEY = 'brakeline.vehicle'

export function isVehicleId(value: unknown): value is VehicleId {
  return typeof value === 'string' && VEHICLES.some(vehicle => vehicle.id === value)
}

export function readVehiclePreference(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): VehicleId {
  try {
    const stored = storage?.getItem(VEHICLE_SAVE_KEY)
    return isVehicleId(stored) ? stored : DEFAULT_VEHICLE_ID
  } catch {
    return DEFAULT_VEHICLE_ID
  }
}

export function writeVehiclePreference(value: VehicleId, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(VEHICLE_SAVE_KEY, value) } catch {}
}
