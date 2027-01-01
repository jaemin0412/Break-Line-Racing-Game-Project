import RECORDS from '../../shared/records.json'
import { isPaint } from './paint'
import type { RecordStorage } from './timeAttackRecord'
import { bestTotalStorageKey, readBestTotal } from './timeAttackRecord'
import { isVehicleId, type VehicleId } from './vehicles'

/** 주행 한 번의 자취. `path`는 0.1초마다의 x, z, yaw를 담은 base64다. 서버도 같은 형식으로 검사한다. */
export type Ghost = { vehicle: VehicleId; paint: string | null; totalMs: number; path: string }
export type GhostPose = { x: number; z: number; yaw: number; vx: number; vz: number }

export const GHOST_SAMPLE_MS = RECORDS.sampleMs
/** 좌표는 1/32m, 각도는 1/10000rad 단위의 16비트 정수로 저장한다. 3랩이 약 15KB다. */
const POSITION_SCALE = 32
const YAW_SCALE = 10_000
const FIELDS = 3
const MAX_SAMPLES = RECORDS.maxSeconds * 1000 / GHOST_SAMPLE_MS + 2

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))

/** 타임어택을 달리는 동안 내 차의 자취를 모은다. */
export class GhostRecorder {
  private samples: number[] = []
  private nextMs = 0

  reset(): void {
    this.samples = []
    this.nextMs = 0
  }

  /** 고정 스텝마다 부른다. 정해진 간격이 지났을 때만 기록한다. */
  record(elapsedMs: number, car: { x: number; z: number; yaw: number }): void {
    if (elapsedMs + 0.01 < this.nextMs || this.samples.length >= MAX_SAMPLES * FIELDS) return
    this.nextMs += GHOST_SAMPLE_MS
    this.push(car)
  }

  /** 완주한 순간의 위치를 더해 마무리한다. 너무 오래 달려 자취가 잘렸으면 null. */
  finish(totalMs: number, car: { x: number; z: number; yaw: number }, vehicle: VehicleId, paint: string | null): Ghost | null {
    const count = Math.ceil(Math.round(totalMs) / GHOST_SAMPLE_MS)
    this.samples.length = Math.min(this.samples.length, count * FIELDS)
    if (this.samples.length < count * FIELDS) return null
    this.push(car)
    return { vehicle, paint, totalMs: Math.round(totalMs), path: encode(this.samples) }
  }

  private push(car: { x: number; z: number; yaw: number }): void {
    const limit = (value: number) => Math.max(-32767, Math.min(32767, Math.round(value)))
    this.samples.push(limit(car.x * POSITION_SCALE), limit(car.z * POSITION_SCALE), limit(wrap(car.yaw) * YAW_SCALE))
  }
}

function encode(samples: readonly number[]): string {
  const view = new DataView(new ArrayBuffer(samples.length * 2))
  samples.forEach((value, i) => view.setInt16(i * 2, value, true))
  let binary = ''
  for (let i = 0; i < view.byteLength; i += 1) binary += String.fromCharCode(view.getUint8(i))
  return btoa(binary)
}

/** 저장된 자취에서 어느 순간의 위치든 꺼낸다. */
export class GhostPlayer {
  private readonly view: DataView
  readonly count: number

  constructor(readonly ghost: Ghost) {
    const binary = atob(ghost.path)
    this.view = new DataView(new ArrayBuffer(binary.length))
    for (let i = 0; i < binary.length; i += 1) this.view.setUint8(i, binary.charCodeAt(i))
    this.count = Math.floor(binary.length / (FIELDS * 2))
  }

  private read(index: number): { ms: number; x: number; z: number; yaw: number } {
    const i = Math.max(0, Math.min(this.count - 1, index))
    const at = (field: number) => this.view.getInt16((i * FIELDS + field) * 2, true)
    return { ms: i === this.count - 1 ? this.ghost.totalMs : i * GHOST_SAMPLE_MS, x: at(0) / POSITION_SCALE, z: at(1) / POSITION_SCALE, yaw: at(2) / YAW_SCALE }
  }

  /** 출발한 뒤 `elapsedMs`가 지났을 때의 위치. 완주한 뒤에는 null. */
  at(elapsedMs: number): GhostPose | null {
    if (elapsedMs >= this.ghost.totalMs) return null
    const index = Math.min(this.count - 2, Math.max(0, Math.floor(elapsedMs / GHOST_SAMPLE_MS)))
    const [before, a, b, after] = [this.read(index - 1), this.read(index), this.read(index + 1), this.read(index + 2)]
    const span = Math.max(1, b.ms - a.ms)
    const t = Math.max(0, Math.min(1, (elapsedMs - a.ms) / span))
    // 앞뒤 점까지 이어 그려 0.1초 간격이 꺾여 보이지 않게 한다.
    const curve = (axis: 'x' | 'z') => {
      const slopeA = (b[axis] - before[axis]) / Math.max(1, b.ms - before.ms) * span
      const slopeB = (after[axis] - a[axis]) / Math.max(1, after.ms - a.ms) * span
      const t2 = t * t
      const t3 = t2 * t
      return (2 * t3 - 3 * t2 + 1) * a[axis] + (t3 - 2 * t2 + t) * slopeA + (3 * t2 - 2 * t3) * b[axis] + (t3 - t2) * slopeB
    }
    const seconds = span / 1000
    return { x: curve('x'), z: curve('z'), yaw: a.yaw + wrap(b.yaw - a.yaw) * t, vx: (b.x - a.x) / seconds, vz: (b.z - a.z) / seconds }
  }
}

/** 밖에서 온 값(저장소, 서버)이 고스트로 쓸 수 있는지 확인한다. */
export function parseGhost(value: unknown): Ghost | null {
  if (typeof value !== 'object' || value === null) return null
  const { vehicle, paint, totalMs, path } = value as Record<string, unknown>
  if (!isVehicleId(vehicle) || typeof totalMs !== 'number' || !Number.isSafeInteger(totalMs) || totalMs <= 0 || typeof path !== 'string') return null
  const ghost: Ghost = { vehicle, paint: isPaint(paint) ? paint : null, totalMs, path }
  try {
    return new GhostPlayer(ghost).count === Math.ceil(totalMs / GHOST_SAMPLE_MS) + 1 ? ghost : null
  } catch {
    return null
  }
}

const ghostStorageKey = (trackId: string): string => bestTotalStorageKey(trackId).replace('bestTotalMs', 'ghost')

function availableStorage(): RecordStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** 이 브라우저의 최고 기록 고스트. 최고 기록과 맞지 않으면 쓰지 않는다. */
export function readGhost(trackId: string, storage: RecordStorage | undefined = availableStorage()): Ghost | null {
  try {
    const ghost = parseGhost(JSON.parse(storage?.getItem(ghostStorageKey(trackId)) ?? 'null'))
    return ghost && ghost.totalMs === readBestTotal(trackId, storage) ? ghost : null
  } catch {
    return null
  }
}

/** 최고 기록을 새로 세운 뒤에만 부른다. */
export function recordGhost(trackId: string, ghost: Ghost, storage: RecordStorage | undefined = availableStorage()): void {
  try {
    storage?.setItem(ghostStorageKey(trackId), JSON.stringify(ghost))
  } catch {
    // 저장 공간이 없어도 이번 결과에는 영향이 없다.
  }
}
