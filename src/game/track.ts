import trackJson from '../../shared/track.json'

/** Lateral distance from the road edge to the guardrail centreline, in metres. */
export const GUARDRAIL_OFFSET = 2.1

/** The track definition shared by the client (bundled) and the server (read at startup). */
export type TrackData = {
  version: number
  id: string
  name: string
  /** 배경 테마. 없으면 코스 id를 그대로 쓴다. */
  theme?: string
  width: number
  laps: number
  checkpoints: number
  points: [number, number][]
  /** Optional elevation at each control point, in metres; omitted profiles are flat. */
  heights?: number[]
  /** 본선 점프대의 끝. 출발선에서부터의 거리(m). */
  jumps?: number[]
  /** Optional offline route branches joining forward checkpoints on the main circuit. */
  shortcuts?: TrackShortcutData[]
}

export type TrackPoint = { x: number; z: number }
export type TrackShortcutData = {
  id: string
  name: string
  fromCheckpoint: number
  toCheckpoint: number
  /** Optional approach/exit tangent handle in metres; defaults to 12. */
  handle?: number
  /** 합류 쪽 핸들 길이. 없으면 `handle`과 같다. */
  exitHandle?: number
  /** 체크포인트에서 갈림목, 합류점까지의 거리(m). 음수면 체크포인트보다 앞. */
  fromOffset?: number
  toOffset?: number
  /** Optional road width in metres; narrower than the main circuit by default. */
  width?: number
  /** Raised centre span for a grade-separated overpass, returning smoothly to both joins. */
  bridgeLift?: number
  /** 점프대의 높이와 끊긴 틈의 길이(m). 틈이 있으면 입구가 오르막이 되고, 부스터를 켠 차만 건널 수 있다. */
  jumpRise?: number
  jumpGap?: number
  /** Side of the main road used by both fork/merge aprons; defaults from the route direction. */
  joinSide?: -1 | 1
  /** Interior world-space control points; endpoints and tangent handles come from the main route. */
  points: [number, number][]
}
export type TrackNearest = {
  index: number
  distance: number
  lateral: number
  cx: number
  cz: number
  rx: number
  rz: number
  tx: number
  tz: number
  y: number
  grade: number
  halfWidth: number
  pathId: string
  /** Arc distance along the selected main route or shortcut. */
  pathS: number
}

/** One horizontal arc-length sample of the centreline, about one metre apart. */
export type TrackSample = {
  x: number
  z: number
  /** Road elevation in metres and its longitudinal grade (rise over run). */
  y: number
  grade: number
  /** Unit tangent (direction of travel) on the ground plane. */
  tx: number
  tz: number
  /** Unit right vector: `(tz, -tx)`. */
  rx: number
  rz: number
  /** Horizontal distance from the start/finish line, in metres. */
  s: number
  /** 지름길은 본선에서 갈라지고 합쳐지는 곳이 좁다. 그 지점의 도로 반폭. */
  half?: number
  /** 지름길 다리나 점프대가 이 지점에서 더 솟은 높이. */
  lift?: number
}

export type TrackShortcut = TrackShortcutData & { samples: TrackSample[]; length: number; width: number; joinSide: -1 | 1; joinOffset: number; fromS: number; toS: number; clearFrom: number; clearTo: number; /** 점프대 끝과 착지대 시작. */ jump: { takeoffS: number; landS: number } | null }

/** 본선 점프대의 끝과 그곳의 높이, 경사. */
export type TrackJump = { lipS: number; y: number; grade: number }

export const DEFAULT_TRACK = trackJson as unknown as TrackData

const SAMPLES_PER_SEGMENT = 48
/** 지름길이 본선에 붙는 끝의 반폭. 바깥 가장자리를 본선 가장자리에 맞추고 여기서부터 넓어진다. */
const JOIN_HALF_WIDTH = 2.6
const JOIN_TAPER = 26
/** 점프대 오르막과 착지대 내리막의 길이, 착지대가 점프대보다 낮은 높이(m). */
const JUMP_RAMP = 36
const JUMP_LANDING = 32
const JUMP_STEP_DOWN = 1.6
/** 점프 지름길을 건너지 못했을 때 본선으로 돌아오는 자리. 갈림목에서 이만큼 앞(m). */
const JUMP_RETRY = 12
/** 두 도로의 높이 차이가 이보다 작으면 한 노면으로 이어진 것으로 본다. */
const LEVEL_GAP = 1.5
/** 본선 가장자리에서 이 거리까지 지름길 노면을 본선 높이에 맞춰 이어 붙인다. */
const SURFACE_BLEND = 5
/** 본선과 지름길의 경계에서 경로가 매 프레임 바뀌지 않게 지금 경로에 주는 여유. */
const PATH_HYSTERESIS = 0.5

/** 본선 점프대의 높이, 오르막 길이, 떠오른 뒤 노면이 내려가는 길이(m). 낮고 완만해서 느린 차는 그냥 타고 넘는다. */
const MAIN_JUMP_RISE = 2.6
export const MAIN_JUMP_RAMP = 24
export const MAIN_JUMP_DROP = 16

const smoothstep = (value: number): number => {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

/** 한 경로의 중심선에 투영한 결과. */
type PathProjection = { distance: number; lateral: number; index: number; t: number; x: number; z: number; tx: number; tz: number; s: number; y: number; grade: number; half: number }

function project(samples: readonly TrackSample[], closed: boolean, length: number, halfWidth: number, x: number, z: number): PathProjection {
  let best = 0
  let bestT = 0
  let bestSquared = Infinity
  const count = closed ? samples.length : samples.length - 1
  for (let i = 0; i < count; i += 1) {
    const a = samples[i]
    const b = samples[i + 1 === samples.length ? 0 : i + 1]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const squared = dx * dx + dz * dz
    const t = squared > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / squared)) : 0
    const ox = x - a.x - dx * t
    const oz = z - a.z - dz * t
    const distance = ox * ox + oz * oz
    if (distance >= bestSquared) continue
    bestSquared = distance
    best = i
    bestT = t
  }
  const a = samples[best]
  const wrap = best + 1 === samples.length
  const b = samples[wrap ? 0 : best + 1]
  const span = Math.max(1e-9, Math.hypot(b.x - a.x, b.z - a.z))
  const tx = (b.x - a.x) / span
  const tz = (b.z - a.z) / span
  const px = a.x + (b.x - a.x) * bestT
  const pz = a.z + (b.z - a.z) * bestT
  const mix = (from: number, to: number) => from + (to - from) * bestT
  return {
    distance: Math.sqrt(bestSquared), lateral: (x - px) * tz - (z - pz) * tx, index: best, t: bestT, x: px, z: pz, tx, tz,
    s: mix(a.s, wrap ? length : b.s), y: mix(a.y, b.y), grade: mix(a.grade, b.grade), half: mix(a.half ?? halfWidth, b.half ?? halfWidth),
  }
}

type DensePoint = TrackPoint & { y: number }

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
}

/** Dense closed polyline through the control points, before arc-length resampling. */
function densePolyline(points: readonly [number, number][], heights: readonly number[]): DensePoint[] {
  const out: DensePoint[] = []
  const count = points.length
  for (let i = 0; i < count; i += 1) {
    const p0 = points[(i - 1 + count) % count]
    const p1 = points[i]
    const p2 = points[(i + 1) % count]
    const p3 = points[(i + 2) % count]
    const h1 = heights[i]
    const h2 = heights[(i + 1) % count]
    const segment: DensePoint[] = []
    for (let k = 0; k <= SAMPLES_PER_SEGMENT; k += 1) {
      const t = k / SAMPLES_PER_SEGMENT
      segment.push({
        x: catmull(p0[0], p1[0], p2[0], p3[0], t),
        z: catmull(p0[1], p1[1], p2[1], p3[1], t),
        y: 0,
      })
    }
    const distances = new Float64Array(segment.length)
    for (let k = 1; k < segment.length; k += 1) {
      distances[k] = distances[k - 1] + Math.hypot(segment[k].x - segment[k - 1].x, segment[k].z - segment[k - 1].z)
    }
    const segmentLength = Math.max(1e-6, distances[distances.length - 1])
    for (let k = 0; k < SAMPLES_PER_SEGMENT; k += 1) {
      segment[k].y = h1 + (h2 - h1) * (distances[k] / segmentLength)
      out.push(segment[k])
    }
  }
  return out
}

/** Arc-length-resampled samples for an open Catmull-Rom path such as a shortcut branch. */
function openSamples(points: readonly [number, number][], heights: readonly number[]): TrackSample[] {
  const dense: DensePoint[] = []
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]
    const segment: DensePoint[] = []
    for (let k = 0; k <= SAMPLES_PER_SEGMENT; k += 1) {
      const t = k / SAMPLES_PER_SEGMENT
      segment.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), z: catmull(p0[1], p1[1], p2[1], p3[1], t), y: 0 })
    }
    const distances = new Float64Array(segment.length)
    for (let k = 1; k < segment.length; k += 1) {
      distances[k] = distances[k - 1] + Math.hypot(segment[k].x - segment[k - 1].x, segment[k].z - segment[k - 1].z)
    }
    const segmentLength = Math.max(1e-6, distances[distances.length - 1])
    for (let k = 0; k < SAMPLES_PER_SEGMENT; k += 1) {
      segment[k].y = heights[i] + (heights[i + 1] - heights[i]) * (distances[k] / segmentLength)
      dense.push(segment[k])
    }
  }
  dense.push({ x: points[points.length - 1][0], z: points[points.length - 1][1], y: heights[heights.length - 1] })

  const cumulative = new Float64Array(dense.length)
  for (let i = 1; i < dense.length; i += 1) cumulative[i] = cumulative[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z)
  const total = cumulative[cumulative.length - 1]
  const count = Math.max(2, Math.round(total))
  const step = total / (count - 1)
  const samples: TrackSample[] = []
  let cursor = 0
  for (let i = 0; i < count; i += 1) {
    const target = i * step
    while (cursor < dense.length - 2 && cumulative[cursor + 1] < target) cursor += 1
    const a = dense[cursor]
    const b = dense[cursor + 1]
    const span = Math.max(1e-9, cumulative[cursor + 1] - cumulative[cursor])
    const t = Math.max(0, Math.min(1, (target - cumulative[cursor]) / span))
    samples.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, grade: 0, tx: 0, tz: 1, rx: 1, rz: 0, s: target })
  }
  for (let i = 0; i < samples.length; i += 1) {
    const previous = samples[Math.max(0, i - 1)]
    const next = samples[Math.min(samples.length - 1, i + 1)]
    const dx = next.x - previous.x
    const dz = next.z - previous.z
    const span = Math.max(1e-6, next.s - previous.s)
    const length = Math.max(1e-6, Math.hypot(dx, dz))
    samples[i].tx = dx / length
    samples[i].tz = dz / length
    samples[i].rx = samples[i].tz
    samples[i].rz = -samples[i].tx
    samples[i].grade = (next.y - previous.y) / span
  }
  return samples
}

/**
 * A closed circuit: arc-length samples, checkpoints and the queries gameplay needs.
 * The client builds meshes and collision from it; the server uses the same maths to referee.
 */
export class Track {
  readonly id: string
  /** 배경 테마. 적혀 있지 않으면 코스 id와 같다. */
  readonly theme: string
  readonly name: string
  readonly width: number
  readonly halfWidth: number
  readonly laps: number
  readonly checkpoints: number
  readonly length: number
  readonly samples: TrackSample[]
  readonly checkpointPoints: TrackPoint[]
  readonly jumps: readonly TrackJump[]
  readonly shortcuts: TrackShortcut[]

  constructor(readonly data: TrackData) {
    this.id = data.id
    this.theme = data.theme ?? data.id
    this.name = data.name
    this.width = data.width
    this.halfWidth = data.width / 2
    this.laps = data.laps
    this.checkpoints = data.checkpoints

    const heights = data.heights ?? Array.from({ length: data.points.length }, () => 0)
    if (heights.length !== data.points.length || heights.some(height => !Number.isFinite(height) || height < 0 || height > 80)) {
      throw new Error(`Invalid height profile for track ${data.id}`)
    }
    const dense = densePolyline(data.points, heights)
    let total = 0
    for (let i = 0; i < dense.length; i += 1) {
      const a = dense[i]
      const b = dense[(i + 1) % dense.length]
      total += Math.hypot(b.x - a.x, b.z - a.z)
    }
    this.length = total

    // Resample at equal horizontal arc-length steps so gameplay queries are uniform.
    const step = total / Math.max(1, Math.round(total))
    const count = Math.max(64, Math.round(total / step))
    const samples: TrackSample[] = []
    let cursor = 0
    let carried = 0
    for (let i = 0; i < count; i += 1) {
      const target = i * step
      while (cursor < dense.length - 1) {
        const a = dense[cursor]
        const b = dense[cursor + 1]
        const segment = Math.hypot(b.x - a.x, b.z - a.z)
        if (carried + segment >= target) break
        carried += segment
        cursor += 1
      }
      const a = dense[cursor]
      const b = dense[(cursor + 1) % dense.length]
      const segment = Math.max(1e-6, Math.hypot(b.x - a.x, b.z - a.z))
      const t = Math.min(1, Math.max(0, (target - carried) / segment))
      samples.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: a.y + (b.y - a.y) * t,
        grade: 0,
        tx: 0,
        tz: 1,
        rx: 1,
        rz: 0,
        s: target,
      })
    }
    // Tangents from neighbours keep the frame continuous across the seam.
    for (let i = 0; i < samples.length; i += 1) {
      const prev = samples[(i - 1 + samples.length) % samples.length]
      const next = samples[(i + 1) % samples.length]
      const dx = next.x - prev.x
      const dz = next.z - prev.z
      const length = Math.max(1e-6, Math.hypot(dx, dz))
      samples[i].tx = dx / length
      samples[i].tz = dz / length
      samples[i].rx = samples[i].tz
      samples[i].rz = -samples[i].tx
      samples[i].grade = (next.y - prev.y) / (2 * step)
    }
    this.samples = samples
    this.jumps = (data.jumps ?? []).map(lipS => this.buildJump(data.id, lipS))
    this.checkpointPoints = []
    for (let i = 0; i < this.checkpoints; i += 1) {
      const point = this.pointAt((i / this.checkpoints) * this.length, 0)
      this.checkpointPoints.push({ x: point.x, z: point.z })
    }
    this.shortcuts = (data.shortcuts ?? []).map(shortcut => this.buildShortcut(shortcut))
  }

  /**
   * Closest point on any usable road centreline, including shortcut branches. With a preferred
   * path, the main road and a shortcut act as one surface only where they really share a level;
   * elsewhere the car stays on its own layer, so a bridge never captures the road below it.
   */
  nearest(x: number, z: number, preferredPathId?: string): TrackNearest {
    const main = this.projectMain(x, z)
    let chosen = main
    let route: TrackShortcut | null = null
    for (const shortcut of this.shortcuts) {
      const branch = this.projectShortcut(shortcut, x, z)
      if (preferredPathId === undefined) {
        if (branch.distance >= chosen.distance - 1e-6) continue
      } else {
        const active = preferredPathId === shortcut.id
        // 도로 안쪽으로 더 깊이 들어온 쪽을 고른다. 음수면 그 도로 위에 있다.
        const mainExcess = main.distance - main.half
        const branchExcess = branch.distance - branch.half
        if (Math.abs(branch.y - main.y) < LEVEL_GAP) {
          if (branchExcess + (active ? -PATH_HYSTERESIS : PATH_HYSTERESIS) >= mainExcess) continue
        } else if (!active || (branchExcess > GUARDRAIL_OFFSET + 4 && mainExcess < branchExcess)) continue
      }
      chosen = branch
      route = shortcut
    }
    const samples = route ? route.samples : this.samples
    const next = route ? Math.min(chosen.index + 1, samples.length - 1) : (chosen.index + 1) % samples.length
    return {
      index: chosen.t < 0.5 ? chosen.index : next,
      distance: chosen.distance,
      lateral: chosen.lateral,
      cx: chosen.x,
      cz: chosen.z,
      rx: chosen.tz,
      rz: -chosen.tx,
      tx: chosen.tx,
      tz: chosen.tz,
      y: route ? this.blendedHeight(main, chosen.y) : chosen.y,
      grade: chosen.grade,
      halfWidth: chosen.half,
      pathId: route ? route.id : this.id,
      pathS: chosen.s,
    }
  }

  /** 지름길과 겹친 곳에서도 본선만 보고 찾은 가장 가까운 지점. */
  nearestMain(x: number, z: number): TrackNearest {
    const main = this.projectMain(x, z)
    return {
      index: main.t < 0.5 ? main.index : (main.index + 1) % this.samples.length,
      distance: main.distance, lateral: main.lateral, cx: main.x, cz: main.z, rx: main.tz, rz: -main.tx, tx: main.tx, tz: main.tz,
      y: main.y, grade: main.grade, halfWidth: main.half, pathId: this.id, pathS: main.s,
    }
  }

  /** 지름길 노면의 높이. 본선과 이어지는 곳에서는 본선 노면을 그대로 따른다. */
  shortcutSurface(x: number, z: number, y: number): number {
    return this.blendedHeight(this.projectMain(x, z), y)
  }

  private blendedHeight(main: PathProjection, y: number): number {
    const apart = smoothstep((main.distance - main.half) / SURFACE_BLEND)
    const raised = smoothstep((Math.abs(y - main.y) - LEVEL_GAP * 0.8) / LEVEL_GAP)
    return main.y + (y - main.y) * Math.max(apart, raised)
  }

  /** 본선 가장자리에서 밖으로 나간 거리. 안쪽이면 음수, 높이가 다른 층이면 Infinity. */
  outsideMain(x: number, z: number, y: number): number {
    const main = this.projectMain(x, z)
    return Math.abs(main.y - y) < LEVEL_GAP ? main.distance - main.half : Infinity
  }

  /** 같은 높이의 지름길 가장자리에서 밖으로 나간 거리. */
  outsideShortcuts(x: number, z: number, y: number): number {
    let outside = Infinity
    for (const shortcut of this.shortcuts) {
      const branch = this.projectShortcut(shortcut, x, z)
      if (Math.abs(branch.y - y) < LEVEL_GAP) outside = Math.min(outside, branch.distance - branch.half)
    }
    return outside
  }

  /** 주 코스나 지름길의 도로 위인지. `margin`만큼 도로 바깥까지 포함한다. */
  overRoad(x: number, z: number, margin = 0): boolean {
    const near = (samples: readonly TrackSample[], reach: number) => samples.some(sample => Math.hypot(x - sample.x, z - sample.z) < reach)
    return near(this.samples, this.halfWidth + margin) || this.shortcuts.some(route => route.samples.some(sample => Math.hypot(x - sample.x, z - sample.z) < (sample.half ?? route.width / 2) + margin))
  }

  distanceToCenter(x: number, z: number): number {
    return this.nearest(x, z).distance
  }

  /** 본선 가운데까지의 거리. */
  distanceToMain(x: number, z: number): number {
    return this.projectMain(x, z).distance
  }

  private projectMain(x: number, z: number): PathProjection {
    return project(this.samples, true, this.length, this.halfWidth, x, z)
  }

  private projectShortcut(shortcut: TrackShortcut, x: number, z: number): PathProjection {
    return project(shortcut.samples, false, shortcut.length, shortcut.width / 2, x, z)
  }

  /** A point on the track at horizontal arc length `s` and lateral offset, with heading and grade. */
  pointAt(s: number, lateral: number): { x: number; z: number; y: number; grade: number; yaw: number } {
    const wrapped = ((s % this.length) + this.length) % this.length
    const index = Math.min(this.samples.length - 1, Math.floor((wrapped / this.length) * this.samples.length))
    const sample = this.samples[index]
    return {
      x: sample.x + sample.rx * lateral,
      z: sample.z + sample.rz * lateral,
      y: sample.y,
      grade: sample.grade,
      yaw: Math.atan2(sample.tx, sample.tz),
    }
  }

  checkpoint(index: number): TrackPoint {
    return this.checkpointPoints[((index % this.checkpoints) + this.checkpoints) % this.checkpoints]
  }

  /** Distance from a position to a checkpoint centre, in metres. */
  distanceToCheckpoint(x: number, z: number, index: number): number {
    const point = this.checkpoint(index)
    return Math.hypot(x - point.x, z - point.z)
  }

  /** 점프대 끝과 착지대 사이의 끊긴 틈 위인지. 길의 높이는 부스터로 날아가는 차의 높이다. */
  gapAt(near: Pick<TrackNearest, 'pathId' | 'pathS'>): TrackShortcut | null {
    if (near.pathId === this.id) return null
    const route = this.shortcuts.find(shortcut => shortcut.id === near.pathId)
    return route?.jump && near.pathS > route.jump.takeoffS && near.pathS < route.jump.landS ? route : null
  }

  /** 트랙으로 복귀할 자리. 점프 지름길에서 아직 틈을 건너지 못했으면 본선의 갈림목 앞이다. */
  respawnAt(near: TrackNearest): { x: number; z: number; tx: number; tz: number; pathId: string } {
    const route = this.shortcuts.find(shortcut => shortcut.id === near.pathId)
    if (!route?.jump || near.pathS >= route.jump.landS) return { x: near.cx, z: near.cz, tx: near.tx, tz: near.tz, pathId: near.pathId }
    const { x, z, yaw } = this.pointAt(route.fromS - JUMP_RETRY, 0)
    return { x, z, tx: Math.sin(yaw), tz: Math.cos(yaw), pathId: this.id }
  }

  /** 본선에 점프대를 솟게 한다. 출발선에 걸치면 안 된다. */
  private buildJump(id: string, lipS: number): TrackJump {
    if (!Number.isFinite(lipS) || lipS < MAIN_JUMP_RAMP + 2 || lipS > this.length - MAIN_JUMP_DROP - 2) throw new Error(`Invalid jump at ${lipS} on track ${id}`)
    for (const sample of this.samples) {
      const climb = (sample.s - lipS) / MAIN_JUMP_RAMP + 1
      if (climb <= 0 || sample.s >= lipS + MAIN_JUMP_DROP) continue
      const lift = MAIN_JUMP_RISE * (climb > 1 ? 1 - smoothstep((sample.s - lipS) / MAIN_JUMP_DROP) : 1.25 * (climb < 0.4 ? climb * climb / 0.8 : climb - 0.2))
      const slope = climb > 1 ? 0 : MAIN_JUMP_RISE * 1.25 * Math.min(1, climb / 0.4) / MAIN_JUMP_RAMP
      const t = (sample.s - lipS) / MAIN_JUMP_DROP
      sample.lift = lift
      sample.y += lift
      sample.grade += climb > 1 ? -MAIN_JUMP_RISE * 6 * t * (1 - t) / MAIN_JUMP_DROP : slope
    }
    const lip = this.samples.filter(sample => sample.s <= lipS).at(-1)!
    return { lipS, y: lip.y, grade: lip.grade }
  }

  private buildShortcut(shortcut: TrackShortcutData): TrackShortcut {
    const { id, name, fromCheckpoint, toCheckpoint, points } = shortcut
    const handle = shortcut.handle ?? 12
    const exitHandle = shortcut.exitHandle ?? handle
    const fromOffset = shortcut.fromOffset ?? 0
    const toOffset = shortcut.toOffset ?? 0
    const spacing = this.length / this.checkpoints
    const width = shortcut.width ?? this.width * 0.78
    const bridgeLift = shortcut.bridgeLift ?? 0
    const jumpRise = shortcut.jumpRise ?? 5
    const jumpGap = shortcut.jumpGap ?? 0
    if (!id || !name || !Number.isInteger(fromCheckpoint) || fromCheckpoint < 0 || fromCheckpoint >= this.checkpoints
      || !Number.isInteger(toCheckpoint) || toCheckpoint < 0 || toCheckpoint >= this.checkpoints || toCheckpoint === fromCheckpoint || points.length > 4
      || [handle, exitHandle].some(value => !Number.isFinite(value) || value < 0 || value > 160)
      || [fromOffset, toOffset].some(offset => !Number.isFinite(offset) || Math.abs(offset) > spacing)
      || !Number.isFinite(width) || width < 6 || width > this.width
      || !Number.isFinite(bridgeLift) || bridgeLift < 0 || bridgeLift > 18
      || [jumpRise, jumpGap].some(value => !Number.isFinite(value) || value < 0) || jumpRise > 10 || jumpGap > 60
      || (shortcut.joinSide !== undefined && shortcut.joinSide !== -1 && shortcut.joinSide !== 1)
      || points.some(point => point.length !== 2 || point.some(value => !Number.isFinite(value) || Math.abs(value) > 800))) {
      throw new Error(`Invalid shortcut ${id || '(unnamed)'} on track ${this.id}`)
    }
    const fromS = fromCheckpoint * spacing + fromOffset
    const toS = toCheckpoint * spacing + toOffset
    const fromCenter = this.pointAt(fromS, 0)
    const toCenter = this.pointAt(toS, 0)
    const chordSide = (toCenter.x - fromCenter.x) * Math.cos(fromCenter.yaw) - (toCenter.z - fromCenter.z) * Math.sin(fromCenter.yaw)
    const joinSide = shortcut.joinSide ?? (chordSide < 0 ? -1 : 1)
    // 끝에서는 좁은 지름길의 바깥 가장자리가 본선 가장자리와 정확히 겹친다. 그래서 벽과 노면이
    // 끊기지 않고, 본선에서 벌어지면서 원래 폭으로 넓어진다.
    const joinOffset = this.halfWidth - JOIN_HALF_WIDTH
    const edgePointAt = (s: number) => this.pointAt(s, joinSide * joinOffset)
    const from = edgePointAt(fromS)
    const to = edgePointAt(toS)
    const tangentAt = (s: number): [number, number] => {
      const before = edgePointAt(s - 2)
      const after = edgePointAt(s + 2)
      const length = Math.max(1e-6, Math.hypot(after.x - before.x, after.z - before.z))
      return [(after.x - before.x) / length, (after.z - before.z) / length]
    }
    const fromTangent = tangentAt(fromS)
    const toTangent = tangentAt(toS)
    const leaveAt: [number, number] = [from.x + fromTangent[0] * handle, from.z + fromTangent[1] * handle]
    const joinAt: [number, number] = [to.x - toTangent[0] * exitHandle, to.z - toTangent[1] * exitHandle]
    // 경유점이 없으면 두 갈림목을 한 번에 잇는 베지어로 그려 급하게 꺾이는 곳이 없게 한다.
    const controls: [number, number][] = points.length > 0
      ? [[from.x, from.z], leaveAt, ...points, joinAt, [to.x, to.z]]
      : Array.from({ length: 25 }, (_, i) => {
          const t = i / 24
          const u = 1 - t
          const at = (axis: 0 | 1, a: number, b: number) => u ** 3 * a + 3 * u * u * t * leaveAt[axis] + 3 * u * t * t * joinAt[axis] + t ** 3 * b
          return [at(0, from.x, to.x), at(1, from.z, to.z)] as [number, number]
        })
    const samples = openSamples(controls, controls.map(() => 0))
    const routeEnd = samples[samples.length - 1].s
    for (const sample of samples) {
      const fromJoin = Math.min(sample.s, routeEnd - sample.s)
      sample.half = JOIN_HALF_WIDTH + (width / 2 - JOIN_HALF_WIDTH) * smoothstep(fromJoin / Math.min(JOIN_TAPER, routeEnd * 0.3))
    }
    // 본선에서 완전히 벌어진 뒤에만 솟아오르게 한다.
    const clear = samples.map(sample => this.projectMain(sample.x, sample.z).distance > this.halfWidth + sample.half!)
    const enterS = samples[Math.max(0, clear.indexOf(true))].s
    const leaveS = samples[Math.max(0, clear.lastIndexOf(true))].s
    // 본선과 겹치는 구간은 본선 높이 그대로, 그 사이는 양 끝의 경사를 이어받아 부드럽게 잇는다.
    const heightAt = (s: number) => {
      const sample = samples[Math.max(0, Math.min(samples.length - 1, Math.round((s / routeEnd) * (samples.length - 1))))]
      return this.projectMain(sample.x, sample.z).y
    }
    const gap = Math.max(1, leaveS - enterS)
    const enterY = heightAt(enterS)
    const leaveY = heightAt(leaveS)
    const enterGrade = (enterY - heightAt(enterS - 4)) / 4
    const leaveGrade = (heightAt(leaveS + 4) - leaveY) / 4
    for (const sample of samples) {
      const t = (sample.s - enterS) / gap
      if (t <= 0 || t >= 1) {
        sample.y = heightAt(sample.s)
        continue
      }
      sample.y = (2 * t ** 3 - 3 * t * t + 1) * enterY + (t ** 3 - 2 * t * t + t) * gap * enterGrade
        + (3 * t * t - 2 * t ** 3) * leaveY + (t ** 3 - t * t) * gap * leaveGrade
    }
    if (bridgeLift > 0) {
      const joinFade = Math.min(32, (leaveS - enterS) * 0.48)
      for (const sample of samples) {
        // Keep the deck at the main road's exact height throughout the real join apron;
        // the bridge lift plateaus only after both ramps have smoothly cleared the roadway.
        const enter = smoothstep((sample.s - enterS) / Math.max(1e-6, joinFade))
        const leave = smoothstep((leaveS - sample.s) / Math.max(1e-6, joinFade))
        sample.lift = bridgeLift * Math.min(enter, leave)
        sample.y += sample.lift
      }
    }
    let jump: TrackShortcut['jump'] = null
    if (jumpGap > 0) {
      const takeoffS = enterS + JUMP_RAMP
      const landS = takeoffS + jumpGap
      if (landS + JUMP_LANDING > leaveS) throw new Error(`Shortcut ${id} on track ${this.id} is ${Math.ceil(landS + JUMP_LANDING - leaveS)} m too short to jump`)
      jump = { takeoffS, landS }
      // 오르막은 완만하게 시작해 끝까지 같은 경사로 오르고, 그 경사로 떠올라 조금 낮은 착지대에 내려앉는다.
      const lipGrade = jumpRise * 1.25 / JUMP_RAMP
      const landing = jumpRise - JUMP_STEP_DOWN
      const fall = (jumpRise + lipGrade * jumpGap - landing) / jumpGap ** 2
      for (const sample of samples) {
        const climb = (sample.s - enterS) / JUMP_RAMP
        const air = sample.s - takeoffS
        sample.lift = climb <= 0 ? 0
          : climb <= 1 ? jumpRise * 1.25 * (climb < 0.4 ? climb * climb / 0.8 : climb - 0.2)
            : sample.s < landS ? jumpRise + lipGrade * air - fall * air * air
              : landing * (1 - smoothstep((sample.s - landS) / JUMP_LANDING))
        sample.y += sample.lift
      }
    }
    for (let i = 0; i < samples.length; i += 1) {
      const previous = samples[Math.max(0, i - 1)]
      const next = samples[Math.min(samples.length - 1, i + 1)]
      samples[i].grade = (next.y - previous.y) / Math.max(1e-6, next.s - previous.s)
    }
    return { ...shortcut, width, samples, length: samples[samples.length - 1].s, joinSide, joinOffset, fromS, toS, clearFrom: enterS, clearTo: leaveS, jump }
  }
}
