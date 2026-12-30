import { describe, expect, it } from 'vitest'
import { RemoteCar, angleDelta } from '../src/game/remoteCar'
import type { SnapshotCar } from '../src/net/protocol'

function car(frame: number, options: Partial<SnapshotCar> = {}): SnapshotCar {
  return {
    seat: 'p2', seq: frame, x: frame, z: 0, vx: 10, vz: 0, yaw: frame === 1 ? 3.1 : -3.1,
    steer: 0.25, throttle: 0.7, brake: 0, drifting: false, boosting: false, vehicle: 'kart',
    lap: 0, cp: 0, lat: 30, place: 2, ...options,
  }
}

describe('remote car snapshot interpolation', () => {
  it('queues frames in order and samples a timestamp 100 ms behind wall time', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { vehicle: 'bike' }), 1, 1000, 0, 1000)
    remote.push(car(2, { x: 2, vehicle: 'atv', boosting: true }), 2, 1100, 0, 1100)
    remote.push(car(1, { x: 99 }), 1, 1200, 0, 1200)
    expect(remote.hasPose).toBe(true)
    remote.update(1150, 0.016)
    expect(remote.x).toBeCloseTo(1.5)
    expect(remote.yaw).toBeCloseTo(Math.PI, 1)
    expect(remote.vehicle).toBe('atv')
    remote.update(1250, 0.016)
    expect(remote.x).toBeCloseTo(2)
    expect(remote.vehicle).toBe('atv')
    expect(remote.boosting).toBe(true)
  })

  it('uses the agreed server/local clock offset and clamps extrapolation', () => {
    const remote = new RemoteCar()
    remote.push(car(1), 1, 5_000, 1000, 4_000)
    remote.update(4_200, 0.2)
    // target is 100 ms behind local wall time, mapped into server time; at most 100 ms extrapolation.
    expect(remote.x).toBeCloseTo(2)
    expect(remote.isStale(5_801)).toBe(true)
  })

  it('blends a collision impulse into queued samples instead of snapping back', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { x: 1 }), 1, 1000, 0, 1000)
    remote.push(car(2, { x: 2 }), 2, 1100, 0, 1100)
    remote.update(1150, 0.016)
    expect(remote.x).toBeCloseTo(1.5)
    remote.applyImpact({ x: -0.2, z: 0.1 }, { vx: -4, vz: 1, yaw: 0.7, roll: -0.3 })
    expect(remote.x).toBeCloseTo(1.3)
    expect(remote.z).toBeCloseTo(0.1)
    expect(remote.vx).toBeCloseTo(6)
    expect(remote.vz).toBeCloseTo(1)
    const hitYaw = remote.yaw
    remote.update(1166, 0.016)
    expect(remote.x).toBeGreaterThan(1.3)
    expect(remote.yaw).toBeGreaterThan(hitYaw)
  })

  it('carries input effects into the remote render state and clears samples on placement', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { drifting: true, boosting: true, steer: -0.6, brake: 0.4, vehicle: 'bike' }), 1, 1_000, 0, 1_000)
    remote.update(1_200, 0.016)
    expect(remote.boosting).toBe(true)
    expect(remote.drifting).toBe(true)
    expect(remote.steer).toBe(-0.6)
    expect(remote.brake).toBe(0.4)
    expect(remote.driftStrength).toBeGreaterThan(0)
    expect(remote.vehicle).toBe('bike')
    remote.place(4, 5, 0.5)
    expect(remote.boosting).toBe(false)
    expect(remote.hasPose).toBe(false)
    expect(remote.isStale(2000)).toBe(false)
  })

  it('interpolates yaw over the short path across the pi boundary', () => {
    expect(Math.abs(angleDelta(3.1, -3.1))).toBeLessThan(0.1)
  })
})
