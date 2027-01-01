import type { CarRules, Rules, VehicleId, VehicleTuning } from '../net/protocol'
export type { VehicleId } from '../net/protocol'

export const VEHICLES = [
  { id: 'kart', label: 'vehicle.kart', description: 'vehicle.kart.description' },
  { id: 'formula', label: 'vehicle.formula', description: 'vehicle.formula.description' },
  { id: 'aero', label: 'vehicle.aero', description: 'vehicle.aero.description' },
  { id: 'turbo', label: 'vehicle.turbo', description: 'vehicle.turbo.description' },
  { id: 'bike', label: 'vehicle.bike', description: 'vehicle.bike.description' },
  { id: 'atv', label: 'vehicle.atv', description: 'vehicle.atv.description' },
  { id: 'car', label: 'vehicle.car', description: 'vehicle.car.description' },
] as const

export const DEFAULT_VEHICLE_ID: VehicleId = 'kart'
export const VEHICLE_SAVE_KEY = 'brakeline.vehicle'

export type VehicleCarRules = CarRules & { driftCharge: number }

const NEUTRAL: VehicleTuning = { accel: 1, brake: 1, maxSpeed: 1, grip: 1, driftGrip: 1, turnRate: 1, driftTurn: 1, driftCharge: 1, mass: 1 }

/** 서버 규칙에 차종 배율을 곱한 실제 주행 수치. 배율이 없는 서버에서는 모든 차가 같다. */
export function vehicleRules(rules: Pick<Rules, 'car' | 'vehicles'>, vehicle: VehicleId): VehicleCarRules {
  const { car } = rules
  const tuning = rules.vehicles?.[vehicle] ?? NEUTRAL
  return {
    ...car,
    accel: car.accel * tuning.accel,
    brake: car.brake * tuning.brake,
    maxSpeed: car.maxSpeed * tuning.maxSpeed,
    grip: car.grip * tuning.grip,
    driftGrip: car.driftGrip * tuning.driftGrip,
    turnRate: car.turnRate * tuning.turnRate,
    driftTurn: car.driftTurn * tuning.driftTurn,
    driftCharge: tuning.driftCharge,
  }
}

export type VehicleStat = 'speed' | 'accel' | 'grip' | 'drift'

/** 메뉴의 성능 막대(0~1). 차종 사이의 차이가 보이도록 배율 0.75~1.3을 펼친다. */
export function vehicleStats(vehicles: Record<VehicleId, VehicleTuning>, vehicle: VehicleId): Record<VehicleStat, number> {
  const tuning = vehicles[vehicle]
  // 최고 속도는 몇 %만 달라도 체감이 커서 다른 항목보다 크게 펼친다.
  const bar = (value: number, spread = 1) => Math.max(0.1, Math.min(1, 0.6 + (value - 1) * 1.4 * spread))
  return { speed: bar(tuning.maxSpeed, 4), accel: bar(tuning.accel, 2), grip: bar(tuning.grip), drift: bar(tuning.driftCharge / tuning.driftGrip) }
}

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
