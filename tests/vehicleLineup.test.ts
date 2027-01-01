import { existsSync, statSync } from 'node:fs'
import { expect, it } from 'vitest'
import driverIds from '../shared/drivers.json'
import rules from '../shared/rules.json'
import manifest from '../public/models/manifest.json'
import ko from '../src/i18n/ko.json'
import { DRIVERS, isDriverId, readDriverPreference } from '../src/game/drivers'
import { driverFile, modelFiles } from '../src/game/vehicleModels'
import { VEHICLES } from '../src/game/vehicles'

const MB = 1024 * 1024

it('규칙에 있는 모든 차종에 이름, 설명, 모델이 있다', () => {
  expect(VEHICLES.map(vehicle => vehicle.id).sort()).toEqual(Object.keys(rules.vehicles).sort())
  const files = modelFiles(manifest)
  for (const { id, label, description } of VEHICLES) {
    expect(ko).toHaveProperty([label])
    expect(ko).toHaveProperty([description])
    // 한 대를 받는 데 오래 걸리지 않게 크기를 제한한다.
    expect(statSync(`public/models/${files[id]}`).size, id).toBeLessThan(2.5 * MB)
  }
})

it('모든 드라이버에 이름과 모델이 있고, 모르는 값은 기본 드라이버로 바꾼다', () => {
  expect([...DRIVERS]).toEqual(driverIds)
  for (const id of DRIVERS) {
    expect(ko).toHaveProperty([`driver.${id}`])
    expect(existsSync(`public/models/${driverFile(manifest, id)}`), id).toBe(true)
  }
  expect(isDriverId('ghost')).toBe(false)
  expect(readDriverPreference({ getItem: () => 'ghost' })).toBe(DRIVERS[0])
  expect(readDriverPreference({ getItem: () => 'robot' })).toBe('robot')
})
