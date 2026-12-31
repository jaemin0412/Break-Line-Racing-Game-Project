import trackJson from '../../shared/track.json'

/** Lateral distance from the road edge to the guardrail centreline, in metres. */
export const GUARDRAIL_OFFSET = 2.1

/** The track definition shared by the client (bundled) and the server (read at startup). */
export type TrackData = {
  version: number
  id: string
  name: string
  width: number
  laps: number
  checkpoints: number
  points: [number, number][]
  /** Optional elevation at each control point, in metres; omitted profiles are flat. */
  heights?: number[]
  /** Optional offline route branches joining forward checkpoints on the main circuit. */
  shortcuts?: TrackShortcutData[]
}

export type TrackPoint = { x: number; z: number }
export type TrackShortcutData = {
  id: string
  name: string
  fromCheckpoint: number
  toCheckpoint: number
  /** Optional approach/exit tangent handle in metres; defaults to 8. */
  handle?: number
  /** Optional road width in metres; narrower than the main circuit by default. */
  width?: number
  /** Raised centre span for a grade-separated overpass, returning smoothly to both joins. */
  bridgeLift?: number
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
}

export type TrackShortcut = TrackShortcutData & { samples: TrackSample[]; length: number; width: number; joinSide: -1 | 1; joinOffset: number }

export const DEFAULT_TRACK = trackJson as TrackData

const SAMPLES_PER_SEGMENT = 48
const JOIN_SELECTION_WINDOW = 32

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
  readonly name: string
  readonly width: number
  readonly halfWidth: number
  readonly laps: number
  readonly checkpoints: number
  readonly length: number
  readonly samples: TrackSample[]
  readonly checkpointPoints: TrackPoint[]
  readonly shortcuts: TrackShortcut[]

  constructor(readonly data: TrackData) {
    this.id = data.id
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
    this.checkpointPoints = []
    for (let i = 0; i < this.checkpoints; i += 1) {
      const point = this.pointAt((i / this.checkpoints) * this.length, 0)
      this.checkpointPoints.push({ x: point.x, z: point.z })
    }
    this.shortcuts = (data.shortcuts ?? []).map(shortcut => this.buildShortcut(shortcut))
  }

  /** Closest point on any usable road centreline, including shortcut branches. */
  nearest(x: number, z: number, preferredPathId?: string): TrackNearest {
    const paths = [
      { id: this.id, samples: this.samples, closed: true, halfWidth: this.halfWidth, length: this.length, shortcut: false },
      ...this.shortcuts.map(shortcut => ({ id: shortcut.id, samples: shortcut.samples, closed: false, halfWidth: shortcut.width / 2, length: shortcut.length, shortcut: true })),
    ]
    let bestSamples = this.samples
    let bestClosed = true
    let pathId = this.id
    let best = 0
    let bestX = this.samples[0].x
    let bestZ = this.samples[0].z
    let bestRx = this.samples[0].rx
    let bestRz = this.samples[0].rz
    let bestTx = this.samples[0].tx
    let bestTz = this.samples[0].tz
    let bestLateral = 0
    let bestHalfWidth = this.halfWidth
    let bestT = 0
    let bestPathS = 0
    let bestDistance = Infinity
    let bestScore = Infinity
    let mainProjection: { distance: number; lateral: number } | null = null
    for (const path of paths) {
      const segmentCount = path.closed ? path.samples.length : path.samples.length - 1
      for (let i = 0; i < segmentCount; i += 1) {
        const a = path.samples[i]
        const nextIndex = (i + 1) % path.samples.length
        const b = path.samples[nextIndex]
        const dx = b.x - a.x
        const dz = b.z - a.z
        const lengthSquared = dx * dx + dz * dz
        const t = lengthSquared > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared)) : 0
        const cx = a.x + dx * t
        const cz = a.z + dz * t
        const segmentLength = Math.max(1e-9, Math.sqrt(lengthSquared))
        const tx = dx / segmentLength
        const tz = dz / segmentLength
        const rx = tz
        const rz = -tx
        const ox = x - cx
        const oz = z - cz
        const distance = ox * ox + oz * oz
        const arcSpan = path.closed && nextIndex === 0 ? path.length - a.s : b.s - a.s
        const pathS = a.s + arcSpan * t
        const distanceFromJoin = Math.min(pathS, path.length - pathS)
        // While the main route is active, a shortcut is selectable only in its real fork/merge
        // apron. This prevents an X-Z-only query from switching layers at a distant overpass.
        if (preferredPathId === this.id && path.shortcut && distanceFromJoin > JOIN_SELECTION_WINDOW) continue
        if (preferredPathId === this.id && path.shortcut) {
          if (distance > (this.halfWidth + path.halfWidth + 2) ** 2) continue
          mainProjection ??= this.projectMain(x, z)
          const route = this.shortcuts.find(shortcut => shortcut.id === path.id)
          if (!route || !mainProjection || mainProjection.lateral * route.joinSide < this.halfWidth * 0.24) continue
        }
        // Keep a modest main-road bias so the car can leave through an apron, but strongly retain
        // an already-entered shortcut across a grade-separated crossing.
        const preference = path.id === preferredPathId ? (path.shortcut ? 8 : 0.35) : 0
        // Do not clamp to zero: a flat preference plateau can select a far segment on the same path.
        const score = Math.sqrt(distance) - preference
        // The route list starts with the main road, so a strict comparison made exact shared-endpoint
        // ties jump back to the main road even when the car is already committed to a shortcut.
        const preferredTie = Math.abs(score - bestScore) <= 1e-6
          && path.id === preferredPathId
          && pathId !== preferredPathId
        if (score < bestScore - 1e-6 || preferredTie) {
          bestScore = score
          bestDistance = distance
          bestSamples = path.samples
          bestClosed = path.closed
          pathId = path.id
          best = i
          bestX = cx
          bestZ = cz
          bestRx = rx
          bestRz = rz
          bestTx = tx
          bestTz = tz
          bestLateral = ox * rx + oz * rz
          bestHalfWidth = path.halfWidth
          bestT = t
          bestPathS = pathS
        }
      }
    }
    const next = bestClosed ? (best + 1) % bestSamples.length : Math.min(best + 1, bestSamples.length - 1)
    const index = bestT < 0.5 ? best : next
    const a = bestSamples[best]
    const b = bestSamples[next]
    return {
      index,
      distance: Math.sqrt(bestDistance),
      lateral: bestLateral,
      cx: bestX,
      cz: bestZ,
      rx: bestRx,
      rz: bestRz,
      tx: bestTx,
      tz: bestTz,
      y: a.y + (b.y - a.y) * bestT,
      grade: a.grade + (b.grade - a.grade) * bestT,
      halfWidth: bestHalfWidth,
      pathId,
      pathS: bestPathS,
    }
  }

  /** 주 코스나 지름길의 도로 위인지. `margin`만큼 도로 바깥까지 포함한다. */
  overRoad(x: number, z: number, margin = 0): boolean {
    const near = (samples: readonly TrackSample[], reach: number) => samples.some(sample => Math.hypot(x - sample.x, z - sample.z) < reach)
    return near(this.samples, this.halfWidth + margin) || this.shortcuts.some(route => near(route.samples, route.width / 2 + margin))
  }

  distanceToCenter(x: number, z: number): number {
    return this.nearest(x, z).distance
  }

  /** Closest signed lateral projection on the main circuit, used to qualify a fork entry. */
  private projectMain(x: number, z: number): { distance: number; lateral: number } {
    let bestDistanceSquared = Infinity
    let bestLateral = 0
    for (let i = 0; i < this.samples.length; i += 1) {
      const a = this.samples[i]
      const b = this.samples[(i + 1) % this.samples.length]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const lengthSquared = dx * dx + dz * dz
      const t = lengthSquared > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared)) : 0
      const ox = x - (a.x + dx * t)
      const oz = z - (a.z + dz * t)
      const distanceSquared = ox * ox + oz * oz
      if (distanceSquared >= bestDistanceSquared) continue
      const length = Math.max(1e-9, Math.sqrt(lengthSquared))
      const rx = dz / length
      const rz = -dx / length
      bestDistanceSquared = distanceSquared
      bestLateral = ox * rx + oz * rz
    }
    return { distance: Math.sqrt(bestDistanceSquared), lateral: bestLateral }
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

  private buildShortcut(shortcut: TrackShortcutData): TrackShortcut {
    const { id, name, fromCheckpoint, toCheckpoint, points } = shortcut
    const handle = shortcut.handle ?? 12
    const width = shortcut.width ?? this.width * 0.78
    const bridgeLift = shortcut.bridgeLift ?? 0
    if (!id || !name || !Number.isInteger(fromCheckpoint) || fromCheckpoint < 0 || fromCheckpoint >= this.checkpoints
      || !Number.isInteger(toCheckpoint) || toCheckpoint < 0 || toCheckpoint >= this.checkpoints || toCheckpoint === fromCheckpoint || points.length > 4
      || !Number.isFinite(handle) || handle < 0 || handle > 24
      || !Number.isFinite(width) || width < 6 || width > this.width
      || !Number.isFinite(bridgeLift) || bridgeLift < 0 || bridgeLift > 18
      || (shortcut.joinSide !== undefined && shortcut.joinSide !== -1 && shortcut.joinSide !== 1)
      || points.some(point => point.length !== 2 || point.some(value => !Number.isFinite(value) || Math.abs(value) > 500))) {
      throw new Error(`Invalid shortcut ${id || '(unnamed)'} on track ${this.id}`)
    }
    const fromS = (fromCheckpoint / this.checkpoints) * this.length
    const toS = (toCheckpoint / this.checkpoints) * this.length
    const fromCenter = this.pointAt(fromS, 0)
    const toCenter = this.pointAt(toS, 0)
    const chordSide = (toCenter.x - fromCenter.x) * Math.cos(fromCenter.yaw) - (toCenter.z - fromCenter.z) * Math.sin(fromCenter.yaw)
    const joinSide = shortcut.joinSide ?? (chordSide < 0 ? -1 : 1)
    // Put the branch centreline at the outer road edge. Its inner pavement overlaps the main
    // road just enough to form a driveable apron, instead of laying two full-width decks on top.
    const joinOffset = this.halfWidth + width * 0.3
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
    const controls: [number, number][] = [
      [from.x, from.z],
      [from.x + fromTangent[0] * handle, from.z + fromTangent[1] * handle],
      ...points,
      [to.x - toTangent[0] * handle, to.z - toTangent[1] * handle],
      [to.x, to.z],
    ]
    const controlDistances = [0]
    for (let i = 1; i < controls.length; i += 1) controlDistances.push(controlDistances[i - 1] + Math.hypot(controls[i][0] - controls[i - 1][0], controls[i][1] - controls[i - 1][1]))
    const controlLength = controlDistances[controlDistances.length - 1]
    const heights = controlDistances.map(distance => {
      const t = distance / Math.max(1e-6, controlLength)
      const t2 = t * t
      const t3 = t2 * t
      const h00 = 2 * t3 - 3 * t2 + 1
      const h10 = t3 - 2 * t2 + t
      const h01 = -2 * t3 + 3 * t2
      const h11 = t3 - t2
      return h00 * from.y + h10 * controlLength * from.grade + h01 * to.y + h11 * controlLength * to.grade
    })
    const samples = openSamples(controls, heights)
    if (bridgeLift > 0) {
      const routeLength = samples[samples.length - 1].s
      const joinFade = Math.min(32, routeLength * 0.38)
      const smooth = (value: number) => {
        const t = Math.max(0, Math.min(1, value))
        return t * t * (3 - 2 * t)
      }
      for (const sample of samples) {
        // Keep the deck at the main road's exact height throughout the real join apron;
        // the bridge lift plateaus only after both ramps have smoothly cleared the roadway.
        const enter = smooth(sample.s / Math.max(1e-6, joinFade))
        const leave = smooth((routeLength - sample.s) / Math.max(1e-6, joinFade))
        sample.y += bridgeLift * Math.min(enter, leave)
      }
      for (let i = 0; i < samples.length; i += 1) {
        const previous = samples[Math.max(0, i - 1)]
        const next = samples[Math.min(samples.length - 1, i + 1)]
        samples[i].grade = (next.y - previous.y) / Math.max(1e-6, next.s - previous.s)
      }
    }
    return { ...shortcut, width, samples, length: samples[samples.length - 1].s, joinSide, joinOffset }
  }
}
