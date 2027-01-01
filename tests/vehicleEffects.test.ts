import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { offRoad, skidStrength } from '../src/game/trackEffects'
import { DRIVERS } from '../src/game/drivers'
import { VEHICLE_MODELS, driverFile, modelFiles } from '../src/game/vehicleModels'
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
    for (const { id } of VEHICLES) expect(files[id], id).toBeTruthy()
    for (const { id } of VEHICLES) expect(VEHICLE_MODELS[id].length).toBeGreaterThan(1)
  })

  it('드라이버 파일 이름을 읽고 잘못된 이름은 버린다', () => {
    expect(driverFile({ drivers: { racer: 'driver.glb' } }, 'racer')).toBe('driver.glb')
    expect(driverFile({ drivers: { racer: '../driver.glb' } }, 'racer')).toBeNull()
    expect(driverFile({ drivers: { racer: 'driver.glb' } }, 'neon')).toBeNull()
    expect(driverFile({ vehicles: {} }, 'racer')).toBeNull()
    expect(driverFile(null, 'racer')).toBeNull()
  })

  it('조향부와 바퀴, 드라이버의 뼈가 코드가 찾는 이름으로 들어 있다', () => {
    const names = (file: string): string[] => {
      const data = readFileSync(`public/models/${file}`)
      const json = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString('utf8')) as { nodes: { name?: string }[] }
      return json.nodes.map(node => node.name ?? '')
    }
    const files = modelFiles(JSON.parse(readFileSync('public/models/manifest.json', 'utf8')))
    for (const { id } of VEHICLES) {
      const found = names(files[id]!)
      const { node } = VEHICLE_MODELS[id].steering
      if (node) expect(found, id).toContain(node)
      expect(found.filter(name => /wheel_(front|rear)/.test(name)).length, id).toBe(id === 'bike' ? 2 : 4)
    }
    const limbs = ['upperarm', 'forearm', 'fingers', 'thigh', 'shin', 'boot'].flatMap(name => [`${name}_l`, `${name}_r`])
    const manifest = JSON.parse(readFileSync('public/models/manifest.json', 'utf8'))
    for (const id of DRIVERS) expect(names(driverFile(manifest, id)!), id).toEqual(expect.arrayContaining(['pelvis', 'chest', 'head', ...limbs]))
  })
})
