import { describe, expect, it } from 'vitest'
import { DEFAULT_VEHICLE_ID, isVehicleId, readVehiclePreference, VEHICLE_SAVE_KEY, writeVehiclePreference } from '../src/game/vehicles'

describe('vehicle preference', () => {
  it('accepts only selectable vehicle IDs', () => {
    expect(isVehicleId('kart')).toBe(true)
    expect(isVehicleId('bike')).toBe(true)
    expect(isVehicleId('atv')).toBe(true)
    expect(isVehicleId('car')).toBe(true)
    expect(isVehicleId('truck')).toBe(false)
    expect(isVehicleId(null)).toBe(false)
  })

  it('loads a valid choice and falls back to kart for missing or invalid data', () => {
    const value = (stored: string | null) => readVehiclePreference({ getItem: key => key === VEHICLE_SAVE_KEY ? stored : null })
    expect(value('bike')).toBe('bike')
    expect(value('atv')).toBe('atv')
    expect(value('unknown')).toBe(DEFAULT_VEHICLE_ID)
    expect(value(null)).toBe(DEFAULT_VEHICLE_ID)
  })

  it('writes to the independent vehicle storage key without throwing when unavailable', () => {
    let savedKey = ''
    let savedValue = ''
    writeVehiclePreference('atv', { setItem: (key, value) => { savedKey = key; savedValue = value } })
    expect(savedKey).toBe(VEHICLE_SAVE_KEY)
    expect(savedValue).toBe('atv')
    expect(() => writeVehiclePreference('bike', { setItem: () => { throw new Error('storage denied') } })).not.toThrow()
  })
})
