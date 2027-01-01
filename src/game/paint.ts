import RULES from '../../shared/rules.json'
import type { VehicleId } from '../net/protocol'

/** 차량마다 고른 차체 색(#rrggbb). 없는 차는 기본색을 쓴다. */
export type VehiclePaints = Partial<Record<VehicleId, string>>

export const PAINT_SAVE_KEY = 'brakeline.vehiclePaints'
const VEHICLE_IDS = Object.keys(RULES.vehicles) as VehicleId[]

export const PAINT_PRESETS = [
  { id: 'red', color: '#e5303a' }, { id: 'orange', color: '#ff7a1a' }, { id: 'yellow', color: '#ffc81f' }, { id: 'green', color: '#2fbf5b' },
  { id: 'mint', color: '#27d3c3' }, { id: 'blue', color: '#2376ff' }, { id: 'navy', color: '#22348a' }, { id: 'purple', color: '#8a4dff' },
  { id: 'pink', color: '#ff5fa2' }, { id: 'white', color: '#f4f6f8' }, { id: 'gray', color: '#7d8790' }, { id: 'black', color: '#16181c' },
] as const

export function isPaint(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
}

/** 저장소나 서버에서 온 값에서 쓸 수 있는 색만 남긴다. */
export function parsePaints(value: unknown): VehiclePaints {
  const paints: VehiclePaints = {}
  if (typeof value !== 'object' || value === null) return paints
  for (const id of VEHICLE_IDS) {
    const color = (value as Record<string, unknown>)[id]
    if (isPaint(color)) paints[id] = color
  }
  return paints
}

export function readPaints(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): VehiclePaints {
  try { return parsePaints(JSON.parse(storage?.getItem(PAINT_SAVE_KEY) ?? 'null')) } catch { return {} }
}

export function writePaints(paints: VehiclePaints, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(PAINT_SAVE_KEY, JSON.stringify(paints)) } catch {}
}
