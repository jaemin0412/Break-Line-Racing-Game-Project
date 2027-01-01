import type { Track } from './track'

/** 코스별 지형 모양. 값의 단위는 모두 미터다. */
export type TerrainStyle = {
  /** 도로 주변 언덕 높이. */
  hills: number
  /** 코스 바깥 먼 산 높이. */
  mountains: number
  /** 0이면 완만한 언덕, 1이면 협곡처럼 계단식 절벽. */
  terrace: number
  /** 빗물이 깎은 골짜기의 깊이. 1이면 산비탈 높이차만큼 뚜렷하다. */
  erosion: number
  /** 이 방향(단위 벡터)으로 코스를 벗어나면 바다가 된다. */
  sea?: { x: number; z: number }
}

export const SEA_LEVEL = -1.6
/** 도로의 경사를 옆 지면까지 늘려 볼 때의 최대 높이 차이(m). */
const SLOPE_SLACK = 3
/** 지면은 도로보다 이만큼 낮아 격자 보간 오차가 있어도 도로를 뚫지 않는다. */
const ROAD_CLEARANCE = 0.16
/** 도로 가장자리에서 이 거리까지는 지면이 도로 높이를 그대로 따라간다. */
const FLUSH_MARGIN = 8
const INNER_STEP = 3
const INNER_MARGIN = 42
const OUTER_REACH = 340
/** 도로 표본을 이만큼씩 묶어, 멀리 있는 묶음은 하나의 점으로 계산한다. */
const CHUNK = 16
const CHUNK_FAR = 60

const smooth = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

function hash(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

/** 0~1 범위의 부드러운 값 노이즈. 같은 좌표는 항상 같은 값을 준다. */
export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const u = fx * fx * (3 - 2 * fx)
  const v = fz * fz * (3 - 2 * fz)
  const a = hash(ix, iz) + (hash(ix + 1, iz) - hash(ix, iz)) * u
  const b = hash(ix, iz + 1) + (hash(ix + 1, iz + 1) - hash(ix, iz + 1)) * u
  return a + (b - a) * v
}

export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0
  let weight = 0
  let amplitude = 1
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x + i * 17.3, z - i * 9.1) * amplitude
    weight += amplitude
    amplitude *= 0.5
    x *= 2.03
    z *= 2.03
  }
  return sum / weight
}

/** 능선이 날카로운 산 모양 노이즈, 0~1. */
function ridged(x: number, z: number): number {
  let sum = 0
  let weight = 0
  let amplitude = 1
  for (let i = 0; i < 5; i += 1) {
    const ridge = 1 - Math.abs(valueNoise(x + i * 31.7, z + i * 11.9) * 2 - 1)
    sum += ridge * ridge * amplitude
    weight += amplitude
    amplitude *= 0.47
    x *= 2.1
    z *= 2.1
  }
  return sum / weight
}

/**
 * 침식 노이즈. 경사 방향으로 흐르는 골을 큰 것부터 잔가지까지 겹쳐 빗물이 깎은 산비탈을 만든다.
 * `slopeX`, `slopeZ`는 깎기 전 지형의 기울기다. 결과는 대략 -1~1이다.
 */
export function gullies(x: number, z: number, slopeX: number, slopeZ: number): number {
  let total = 0
  let amplitude = 0.62
  let frequency = 1 / 58
  for (let octave = 0; octave < 3; octave += 1) {
    const steep = Math.hypot(slopeX, slopeZ)
    if (steep < 1e-4) break
    // 등고선 방향으로 물결치게 하면 골이 비탈 아래로 이어진다.
    const ax = -slopeZ / steep
    const az = slopeX / steep
    const px = x * frequency
    const pz = z * frequency
    const ix = Math.floor(px)
    const iz = Math.floor(pz)
    let cosine = 0
    let sine = 0
    let weight = 0
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const ox = px - ix - dx - 0.2 - hash(ix + dx + octave * 71, iz + dz) * 0.6
        const oz = pz - iz - dz - 0.2 - hash(ix + dx, iz + dz + 53 + octave * 71) * 0.6
        const w = Math.exp(-(ox * ox + oz * oz) * 2.2)
        const phase = (ox * ax + oz * az) * Math.PI * 2
        cosine += Math.cos(phase) * w
        sine += Math.sin(phase) * w
        weight += w
      }
    }
    const strength = Math.min(1, steep * 1.7)
    total += (cosine / weight) * amplitude * strength
    // 방금 깎은 골의 기울기를 더해 다음 잔가지가 큰 골로 모이게 한다.
    const push = (-sine / weight) * amplitude * 1.5 * strength
    slopeX += ax * push
    slopeZ += az * push
    amplitude *= 0.5
    frequency *= 2.1
  }
  return total
}

/** 안쪽은 촘촘하고 바깥으로 갈수록 넓어지는 격자 좌표. */
function gridAxis(min: number, max: number): Float32Array {
  const from = min - INNER_MARGIN
  const to = max + INNER_MARGIN
  const count = Math.ceil((to - from) / INNER_STEP)
  const values: number[] = []
  for (let i = 0; i <= count; i += 1) values.push(from + ((to - from) * i) / count)
  const outer: number[] = []
  for (let step = INNER_STEP * 1.25, reach = step; reach < OUTER_REACH; step = Math.min(8.5, step * 1.2), reach += step) outer.push(reach)
  return Float32Array.from([...outer.map(reach => from - reach).reverse(), ...values, ...outer.map(reach => to + reach)])
}

/**
 * 도로 높이에 맞춰 이어지는 지형. 렌더링과 소품 배치에만 쓰며 충돌 판정에는 관여하지 않는다.
 */
export class Terrain {
  readonly xs: Float32Array
  readonly zs: Float32Array
  /** `iz * xs.length + ix` 순서의 지면 높이. */
  readonly heights: Float32Array
  /** 가장 가까운 도로 가장자리까지의 거리. 도로 위는 음수. */
  readonly clearances: Float32Array

  constructor(track: Track, style: TerrainStyle) {
    // 떠 있는 고가 구간은 지면을 끌어올리지 않고, 지면이 그 위로 솟는 것만 막는다.
    const roads: { x: number; z: number; y: number; tx: number; tz: number; grade: number; half: number; raised: boolean }[] = []
    const ground = (i: number) => { const s = track.samples[(i + track.samples.length) % track.samples.length]; return s.y - (s.lift ?? 0) }
    for (const [i, s] of track.samples.entries()) roads.push({ x: s.x, z: s.z, y: s.y - (s.lift ?? 0), tx: s.tx, tz: s.tz, grade: s.lift ? (ground(i + 1) - ground(i - 1)) / 2 : s.grade, half: track.halfWidth, raised: false })
    for (const route of track.shortcuts) {
      // 점프대는 땅에서 솟은 것이므로 지면은 솟기 전의 길을 따라가고, 틈 아래로 그대로 지나간다.
      const base = (i: number) => route.samples[i].y - (route.samples[i].lift ?? 0)
      for (const [i, s] of route.samples.entries()) {
        const ramp = route.jump !== null && (s.lift ?? 0) > 0
        const grade = ramp ? (base(i + 1) - base(i - 1)) / (route.samples[i + 1].s - route.samples[i - 1].s) : s.grade
        roads.push({ x: s.x, z: s.z, y: ramp ? base(i) : s.y, tx: s.tx, tz: s.tz, grade, half: s.half ?? route.width / 2, raised: !ramp && (s.lift ?? 0) > 0.4 })
      }
    }
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    let seaEdge = -Infinity
    for (const road of roads) {
      minX = Math.min(minX, road.x)
      maxX = Math.max(maxX, road.x)
      minZ = Math.min(minZ, road.z)
      maxZ = Math.max(maxZ, road.z)
      if (style.sea) seaEdge = Math.max(seaEdge, road.x * style.sea.x + road.z * style.sea.z)
    }
    this.xs = gridAxis(minX, maxX)
    this.zs = gridAxis(minZ, maxZ)
    const width = this.xs.length
    this.heights = new Float32Array(width * this.zs.length)
    this.clearances = new Float32Array(width * this.zs.length)

    // 안쪽 반복문이 수천만 번 돌기 때문에 객체 대신 평평한 배열로 읽는다.
    const count = roads.length
    const rx = Float64Array.from(roads, road => road.x)
    const rz = Float64Array.from(roads, road => road.z)
    const ry = Float64Array.from(roads, road => road.y)
    const rtx = Float64Array.from(roads, road => road.tx * road.grade)
    const rtz = Float64Array.from(roads, road => road.tz * road.grade)
    const half = Float64Array.from(roads, road => road.half)
    const raised = Uint8Array.from(roads, road => (road.raised ? 1 : 0))
    const chunks = Array.from({ length: Math.ceil(count / CHUNK) }, (_, k) => {
      const part = roads.slice(k * CHUNK, (k + 1) * CHUNK)
      const level = part.filter(road => !road.raised)
      const x = part.reduce((total, road) => total + road.x, 0) / part.length
      const z = part.reduce((total, road) => total + road.z, 0) / part.length
      return {
        from: k * CHUNK, to: k * CHUNK + part.length, x, z, level: level.length,
        // 묶음의 어느 도로 가장자리도 이보다 중심에서 멀지 않다.
        reach: Math.max(...part.map(road => Math.hypot(road.x - x, road.z - z) + road.half)),
        low: Math.min(...part.map(road => road.y)), sumY: level.reduce((total, road) => total + road.y, 0),
      }
    })
    let guess = chunks[0]

    for (let iz = 0; iz < this.zs.length; iz += 1) {
      const z = this.zs[iz]
      for (let ix = 0; ix < width; ix += 1) {
        const x = this.xs[ix]
        let cap = Infinity
        let edge = Infinity
        let edgeAny = Infinity
        let nearest = 0
        let sum = 0
        let weight = 0
        // 바로 앞 격자점에서 가장 가까웠던 묶음부터 봐야 나머지를 많이 건너뛴다.
        const first = guess
        for (let k = -1; k < chunks.length; k += 1) {
          const chunk = k < 0 ? first : chunks[k]
          if (k >= 0 && chunk === first) continue
          const cx = x - chunk.x
          const cz = z - chunk.z
          const far = cx * cx + cz * cz
          const out = Math.sqrt(far) - chunk.reach
          if (k >= 0 && out > CHUNK_FAR && out > edge && chunk.low - SLOPE_SLACK - ROAD_CLEARANCE + (out - 8.5) * 0.85 >= cap) {
            const w = 1 / ((far + 30) * (far + 30))
            sum += chunk.sumY * w
            weight += chunk.level * w
            continue
          }
          for (let i = chunk.from; i < chunk.to; i += 1) {
            const dx = x - rx[i]
            const dz = z - rz[i]
            const square = dx * dx + dz * dz
            const out = Math.sqrt(square) - half[i]
            if (out < edgeAny) edgeAny = out
            // 도로에서 멀어질수록 최대 높이를 풀어 주어 절개면이 경사로 이어진다.
            // 언덕길에서는 앞뒤 도로가 더 낮으므로, 그 도로의 경사를 이 자리까지 늘려서 견준다.
            const slope = Math.max(-SLOPE_SLACK, Math.min(SLOPE_SLACK, dx * rtx[i] + dz * rtz[i]))
            const limit = ry[i] + slope - ROAD_CLEARANCE + Math.max(0, out - 8.5) * 0.85
            if (limit < cap) cap = limit
            if (raised[i]) continue
            if (out < edge) {
              edge = out
              nearest = i
            }
            const w = 1 / ((square + 30) * (square + 30))
            sum += ry[i] * w
            weight += w
          }
        }
        guess = chunks[Math.floor(nearest / CHUNK)]
        const road = roads[nearest]
        const along = Math.max(-1, Math.min(1, (x - road.x) * road.tx + (z - road.z) * road.tz))
        const flush = road.y + road.grade * along - ROAD_CLEARANCE
        const blend = smooth(FLUSH_MARGIN, FLUSH_MARGIN + 16, edge)
        let height = flush + (sum / weight - ROAD_CLEARANCE - flush) * blend

        let relief = style.hills * smooth(FLUSH_MARGIN + 3, 75, edge) * (fbm(x * 0.021 + 5, z * 0.021 - 3) * 1.5 - 0.28)
        const rise = style.mountains * smooth(75, 270, edge)
        if (rise > 0) {
          const shape = (px: number, pz: number) => 0.24 + ridged(px * 0.0062 + 2.7, pz * 0.0062 + 8.1) * 0.95
          const middle = shape(x, z)
          relief += rise * middle
          if (style.erosion > 0) {
            const reach = 9
            const slopeX = ((shape(x + reach, z) - shape(x - reach, z)) * rise) / (reach * 2)
            const slopeZ = ((shape(x, z + reach) - shape(x, z - reach)) * rise) / (reach * 2)
            relief += gullies(x, z, slopeX, slopeZ) * style.erosion * rise * 0.115
          }
        }
        if (style.terrace > 0 && relief > 0) {
          const step = 9
          const level = relief / step
          const stepped = (Math.floor(level) + smooth(0.5, 0.92, level - Math.floor(level))) * step
          relief += (stepped - relief) * style.terrace
        }
        relief += (fbm(x * 0.11, z * 0.11, 2) - 0.5) * 0.7 * smooth(FLUSH_MARGIN, 26, edge)
        if (style.sea) {
          const beyond = x * style.sea.x + z * style.sea.z - seaEdge + (fbm(x * 0.012 + 40, z * 0.012, 3) - 0.5) * 50
          const wet = smooth(26, 92, beyond)
          relief *= 1 - wet
          height += (SEA_LEVEL - 5 - height) * wet
        }
        height = Math.min(height + relief, cap)
        const index = iz * width + ix
        this.heights[index] = height
        this.clearances[index] = edgeAny
      }
    }
  }

  private sample(values: Float32Array, x: number, z: number): number {
    const locate = (axis: Float32Array, value: number) => {
      let low = 0
      let high = axis.length - 2
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (axis[middle] <= value) low = middle
        else high = middle - 1
      }
      return low
    }
    const ix = locate(this.xs, x)
    const iz = locate(this.zs, z)
    const fx = Math.max(0, Math.min(1, (x - this.xs[ix]) / (this.xs[ix + 1] - this.xs[ix])))
    const fz = Math.max(0, Math.min(1, (z - this.zs[iz]) / (this.zs[iz + 1] - this.zs[iz])))
    const row = iz * this.xs.length + ix
    const a = values[row]
    const b = values[row + 1]
    const c = values[row + this.xs.length]
    const d = values[row + this.xs.length + 1]
    // 메시와 같은 대각선으로 나눈 삼각형 안에서 보간해야 소품이 뜨거나 묻히지 않는다.
    return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz)
  }

  heightAt(x: number, z: number): number {
    return this.sample(this.heights, x, z)
  }

  clearanceAt(x: number, z: number): number {
    return this.sample(this.clearances, x, z)
  }
}
