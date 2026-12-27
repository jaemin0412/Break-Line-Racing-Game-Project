import { describe, expect, it } from 'vitest'
import { BUILD, type Pose } from '../src/net/protocol'
import { RemoteCar } from '../src/game/remoteCar'

function pose(seq: number, boosting?: boolean): Pose {
  return {
    type: 'pose', marker: BUILD, room: 'RACE1', seat: 'p2', round: 1, seq,
    x: 0, z: 0, vx: 0, vz: 0, yaw: 0, lap: 0, cp: 0, lat: 0, boosting,
  }
}

describe('remote car boost visual state', () => {
  it('follows the latest ordered pose and clears on placement', () => {
    const car = new RemoteCar()
    car.push(pose(1, true), 0, 0)
    expect(car.boosting).toBe(true)

    car.push(pose(2, false), 0, 0.1)
    expect(car.boosting).toBe(false)

    car.push(pose(1, true), 0, 0.2)
    expect(car.boosting).toBe(false)

    car.place(4, 5, 0.5)
    expect(car.boosting).toBe(false)
  })

  it('treats older poses without a boost flag as not boosting', () => {
    const car = new RemoteCar()
    car.push(pose(1), 0, 0)
    expect(car.boosting).toBe(false)
  })

  it('syncs vehicle appearance from ordered poses and defaults legacy poses to a kart', () => {
    const car = new RemoteCar()
    expect(car.vehicle).toBe('kart')
    car.push({ ...pose(1), vehicle: 'bike' }, 0, 0)
    expect(car.vehicle).toBe('bike')
    car.push({ ...pose(2), vehicle: 'atv' }, 0, 0.1)
    expect(car.vehicle).toBe('atv')
    car.push({ ...pose(1), vehicle: 'kart' }, 0, 0.2)
    expect(car.vehicle).toBe('atv')
    car.push(pose(3), 0, 0.3)
    expect(car.vehicle).toBe('kart')
  })
})
