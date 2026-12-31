import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { offRoad, skidStrength } from '../src/game/trackEffects'
import { VEHICLE_MODELS, modelFiles } from '../src/game/vehicleModels'
import { VEHICLES } from '../src/game/vehicles'

describe('skid marks', () => {
  it('똑바로 달리거나 거의 멈춰 있으면 자국이 없다', () => {
    expect(skidStrength(0, 60, 0, 0)).toBe(0)
    expect(skidStrength(2, 1, 1, 1)).toBe(0)
  })

  it('미끄러질수록, 세게 밟을수록 진해지고 1을 넘지 않는다', () => {
    expect(skidStrength(6, 30, 0, 0)).toBeGreaterThan(skidStrength(3, 30, 0, 0))
    expect(skidStrength(0, 50, 0, 1)).toBeGreaterThan(0.5)
    expect(skidStrength(40, 60, 1, 1)).toBe(1)
  })

  it('바퀴가 도로 밖으로 나간 거리를 잰다', () => {
    expect(offRoad({ lateral: 0, halfWidth: 7 }, 0.9)).toBeLessThan(0)
    expect(offRoad({ lateral: 6.5, halfWidth: 7 }, 0.9)).toBeCloseTo(0.4)
    expect(offRoad({ lateral: -6.5, halfWidth: 7 }, 0.9)).toBeCloseTo(-1.4)
  })
})

describe('vehicle models', () => {
  it('예전 형식을 카트로 읽고 잘못된 파일 이름은 버린다', () => {
    expect(modelFiles({ playerVehicle: 'go-kart.glb' })).toEqual({ kart: 'go-kart.glb' })
    expect(modelFiles({ vehicles: { bike: '../secret.glb', car: 'supercar.glb', tank: 'tank.glb' } })).toEqual({ car: 'supercar.glb' })
    expect(modelFiles(null)).toEqual({})
  })

  it('목록의 파일이 모두 있고 차종마다 배치가 정해져 있다', () => {
    const files = modelFiles(JSON.parse(readFileSync('public/models/manifest.json', 'utf8')))
    for (const name of Object.values(files)) expect(existsSync(`public/models/${name}`), name).toBe(true)
    for (const { id } of VEHICLES) expect(VEHICLE_MODELS[id].length).toBeGreaterThan(1)
  })
})
