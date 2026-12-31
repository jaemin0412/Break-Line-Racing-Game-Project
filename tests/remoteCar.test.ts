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
  it('queues frames in order and projects the 100 ms delayed sample to the present', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { vehicle: 'bike' }), 1, 1000, 0, 1000)
    remote.push(car(2, { x: 2, vehicle: 'atv', boosting: true }), 2, 1100, 0, 1100)
    remote.push(car(1, { x: 99 }), 1, 1200, 0, 1200)
    expect(remote.hasPose).toBe(true)
    remote.update(1150, 0.016)
    // 100ms 전 위치 1.5 + 속도 10m/s로 100ms 투영.
    expect(remote.x).toBeCloseTo(2.5)
    expect(Math.abs(angleDelta(remote.yaw, Math.PI))).toBeLessThan(0.15)
    expect(remote.vehicle).toBe('atv')
    remote.update(1250, 0.016)
    // 마지막 샘플을 50ms 외삽한 뒤 100ms 투영.
    expect(remote.x).toBeCloseTo(3.5)
    expect(remote.vehicle).toBe('atv')
    expect(remote.boosting).toBe(true)
  })

  it('uses the agreed server/local clock offset and clamps extrapolation', () => {
    const remote = new RemoteCar()
    remote.push(car(1), 1, 5_000, 1000, 4_000)
    remote.update(4_200, 0.2)
    // target is 100 ms behind local wall time, mapped into server time; at most 100 ms extrapolation,
    // then projected 100 ms forward to the present.
    expect(remote.x).toBeCloseTo(3)
    expect(remote.isStale(5_801)).toBe(true)
  })

  it('blends a collision impulse into queued samples instead of snapping back', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { x: 1 }), 1, 1000, 0, 1000)
    remote.push(car(2, { x: 2 }), 2, 1100, 0, 1100)
    remote.update(1150, 0.016)
    expect(remote.x).toBeCloseTo(2.5)
    remote.applyImpact({ x: -0.2, z: 0.1 }, { vx: -4, vz: 1, yaw: 0.7, roll: -0.3 })
    expect(remote.x).toBeCloseTo(2.3)
    expect(remote.z).toBeCloseTo(0.1)
    expect(remote.vx).toBeCloseTo(6)
    expect(remote.vz).toBeCloseTo(1)
    const hitYaw = remote.yaw
    remote.update(1166, 0.016)
    expect(Math.abs(remote.x - 2.3)).toBeLessThan(0.2)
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

  it('draws a steady car at its present position without speed wobble', () => {
    // 60m/s 등속, 30Hz pose, 편도 지연 20ms(지터 ±4ms), 20Hz 스냅샷을 그대로 흉내 낸다.
    const SPEED = 60
    const remote = new RemoteCar()
    const poses = Array.from({ length: 90 }, (_, i) => ({ sent: 1000 + i * 33, arrives: 1000 + i * 33 + 20 + ((i * 7) % 9) - 4 }))
    const snapshots = Array.from({ length: 56 }, (_, i) => 1060 + i * 50)
    let frame = 0
    let previous = Number.NaN
    for (let now = 1000; now < 3800; now += 16) {
      while (frame < snapshots.length && snapshots[frame] + 20 <= now) {
        const pose = poses.filter(p => p.arrives <= snapshots[frame]).at(-1)!
        remote.push(car(frame, { x: pose.sent / 1000 * SPEED, vx: SPEED, yaw: 0, pose_time_ms: pose.arrives - 20 }), frame, snapshots[frame], 0, now)
        frame += 1
      }
      remote.update(now, 0.016)
      if (now > 1500) {
        expect(Math.abs(remote.x - now / 1000 * SPEED), `position at ${now}`).toBeLessThan(1)
        expect(Math.abs((remote.x - previous) / 0.016 - SPEED), `speed at ${now}`).toBeLessThan(12)
      }
      previous = remote.x
    }
  })

  it('ignores a repeated pose but keeps the car alive', () => {
    const remote = new RemoteCar()
    remote.push(car(1, { pose_time_ms: 990 }), 1, 1000, 0, 1000)
    remote.push(car(1, { x: 50, pose_time_ms: 990 }), 2, 1050, 0, 1050)
    remote.update(1090, 0.016)
    expect(remote.x).toBeCloseTo(2)
    expect(remote.isStale(2840)).toBe(false)
  })

  it('interpolates yaw over the short path across the pi boundary', () => {
    expect(Math.abs(angleDelta(3.1, -3.1))).toBeLessThan(0.1)
  })
})
