import type { Rules } from '../net/protocol'
import type { Motion } from './localCar'

export type ContactImpulse = { vx: number; vz: number; yaw: number; roll: number }
export type Contact = {
  point: { x: number; z: number }
  impulseA: ContactImpulse
  impulseB: ContactImpulse
  separationA: { x: number; z: number }
  separationB: { x: number; z: number }
  severity: number
}

/** 혼자 하는 AI 레이스의 충돌. 온라인 심판(server/authoritative_server.mjs)과 같은 식이라 부딪히는 느낌이 같다. */
export function resolveContact(a: Motion, b: Motion, massA: number, massB: number, carRadius: number, rules: Rules['collision']): Contact | null {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const distance = Math.hypot(dx, dz)
  const penetration = carRadius * 2 - distance
  if (penetration <= 0) return null
  let nx = distance > 0.001 ? dx : a.vx - b.vx
  let nz = distance > 0.001 ? dz : a.vz - b.vz
  const length = Math.hypot(nx, nz)
  if (length < 0.001) { nx = 1; nz = 0 } else { nx /= length; nz /= length }
  const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz
  if (closing < 0.5 && penetration < 0.15) return null
  const impulse = Math.min(rules.max_impulse, (1 + rules.restitution) * Math.max(0, closing) / 2)
  if (impulse < 0.35 && penetration < 0.15) return null
  const separation = Math.min(2, penetration + 0.08) / 2
  const point = { x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5 }
  const makeImpulse = (car: Motion, sign: number, share: number): ContactImpulse => {
    const vx = nx * impulse * sign * share
    const vz = nz * impulse * sign * share
    const yaw = Math.max(-0.65, Math.min(0.65, ((point.z - car.z) * vx - (point.x - car.x) * vz) * 0.1))
    const lateral = vx * Math.cos(car.yaw) - vz * Math.sin(car.yaw)
    return { vx, vz, yaw, roll: Math.max(-0.65, Math.min(0.65, lateral * 0.045)) }
  }
  return {
    point,
    impulseA: makeImpulse(a, -1, 2 * massB / (massA + massB)),
    impulseB: makeImpulse(b, 1, 2 * massA / (massA + massB)),
    separationA: { x: -nx * separation, z: -nz * separation },
    separationB: { x: nx * separation, z: nz * separation },
    severity: Math.max(0, Math.min(1, impulse / rules.max_impulse)),
  }
}
