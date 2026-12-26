import trackJson from '../../shared/track.json'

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
}

export type TrackPoint = { x: number; z: number }
export type TrackNearest = {
  index: number
  distance: number
  lateral: number
  cx: number
  cz: number
  rx: number
  rz: number
  y: number
  grade: number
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

export const DEFAULT_TRACK = trackJson as TrackData

const SAMPLES_PER_SEGMENT = 48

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
  }

  /** Closest point on any centreline segment, plus its signed lateral offset (right positive). */
  nearest(x: number, z: number): TrackNearest {
    const samples = this.samples
    let best = 0
    let bestX = samples[0].x
    let bestZ = samples[0].z
    let bestRx = samples[0].rx
    let bestRz = samples[0].rz
    let bestLateral = 0
    let bestT = 0
    let bestDistance = Infinity
    for (let i = 0; i < samples.length; i += 1) {
      const a = samples[i]
      const b = samples[(i + 1) % samples.length]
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
      if (distance < bestDistance) {
        bestDistance = distance
        best = i
        bestX = cx
        bestZ = cz
        bestRx = rx
        bestRz = rz
        bestLateral = ox * rx + oz * rz
        bestT = t
      }
    }
    const index = bestT < 0.5 ? best : (best + 1) % samples.length
    const a = samples[best]
    const b = samples[(best + 1) % samples.length]
    return {
      index,
      distance: Math.sqrt(bestDistance),
      lateral: bestLateral,
      cx: bestX,
      cz: bestZ,
      rx: bestRx,
      rz: bestRz,
      y: a.y + (b.y - a.y) * bestT,
      grade: a.grade + (b.grade - a.grade) * bestT,
    }
  }

  distanceToCenter(x: number, z: number): number {
    return this.nearest(x, z).distance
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
}
