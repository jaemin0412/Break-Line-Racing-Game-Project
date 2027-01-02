import { angleDelta } from './remoteCar'
import type { Track } from './track'

export type CornerPreview = {
  /** 운전자 화면 기준 방향. */
  direction: 'left' | 'right'
  /** 1 완만, 2 보통, 3 급커브. */
  severity: 1 | 2 | 3
  /** 코너가 시작되는 곳까지의 거리(m). */
  distance: number
}

/** 곡률을 잴 앞뒤 구간(m). 짧으면 잔굴곡까지 코너로 잡힌다. */
const WINDOW = 14
const CORNER_CURVATURE = 1 / 100
const MEDIUM_TURN = 0.7
const HARD_TURN = 1.35
/** 제동 표지를 세우는 코너의 최소 각도(약 60도). */
const BRAKE_TURN = 1.05
const MIN_TURN = 0.4

/** 제동 표지를 세우는 거리(m)와, 그 표지가 앞 코너와 섞이지 않으려면 필요한 직선 길이(m). */
const BRAKE_MARKERS = [{ distance: 100, straight: 108 }, { distance: 50, straight: 56 }] as const

/** `side`는 트랙 가운데에서 본 좌우(+1이 `rx`, `rz` 쪽)로, 코너 바깥쪽이다. */
export type BrakeMarker = { s: number; side: 1 | -1; distance: 100 | 50 }

type Corner = { start: number; end: number; turn: number }

/** 주 코스의 코너 목록을 한 번만 계산하고, 현재 위치에서 다음 코너를 찾는다. */
export class CornerMap {
  readonly corners: Corner[] = []

  constructor(private readonly track: Track) {
    const { samples, length } = track
    const count = samples.length
    const spacing = length / count
    const reach = Math.max(1, Math.round(WINDOW / 2 / spacing))
    const curvature = samples.map((_, i) => {
      const a = samples[(i - reach + count) % count]
      const b = samples[(i + reach) % count]
      return angleDelta(Math.atan2(a.tx, a.tz), Math.atan2(b.tx, b.tz)) / (reach * 2 * spacing)
    })
    const signs = curvature.map(value => Math.abs(value) < CORNER_CURVATURE ? 0 : Math.sign(value))
    // 코너 한가운데에서 세기 시작하면 출발선에 걸친 코너가 둘로 나뉘므로 직선에서 시작한다.
    const origin = Math.max(0, signs.indexOf(0))
    let corner: (Corner & { sign: number }) | null = null
    for (let k = 0; k <= count; k += 1) {
      const i = (origin + k) % count
      const sign = k === count ? 0 : signs[i]
      if (corner && sign !== corner.sign) {
        if (Math.abs(corner.turn) >= MIN_TURN) this.corners.push({ start: corner.start, end: corner.end, turn: corner.turn })
        corner = null
      }
      if (sign === 0) continue
      corner ??= { start: samples[i].s, end: samples[i].s, turn: 0, sign }
      corner.end = samples[i].s
      corner.turn += curvature[i] * spacing
    }
  }

  /** 직선 끝에 급코너가 있는 곳의 100m, 50m 앞 표지. */
  brakeMarkers(): BrakeMarker[] {
    const { corners, track: { length } } = this
    return corners.flatMap((corner, i) => {
      if (Math.abs(corner.turn) < BRAKE_TURN) return []
      const previous = corners[(i - 1 + corners.length) % corners.length]
      const straight = corners.length > 1 ? (corner.start - previous.end + length) % length : length
      return BRAKE_MARKERS.filter(marker => straight >= marker.straight).map(({ distance }): BrakeMarker => ({
        s: (corner.start - distance + length) % length, side: corner.turn > 0 ? -1 : 1, distance,
      }))
    })
  }

  /** `s`에서 `lookahead` 안에 시작하는 가장 가까운 코너. 이미 들어선 코너는 알리지 않는다. */
  ahead(s: number, lookahead: number): CornerPreview | null {
    let best: Corner | null = null
    let distance = lookahead
    for (const corner of this.corners) {
      const gap = (corner.start - s + this.track.length) % this.track.length
      if (gap >= distance) continue
      best = corner
      distance = gap
    }
    if (!best) return null
    const turn = Math.abs(best.turn)
    // yaw가 커지는 쪽이 화면 왼쪽이다(추적 카메라에서 월드 +X가 화면 왼쪽).
    return { direction: best.turn > 0 ? 'left' : 'right', severity: turn >= HARD_TURN ? 3 : turn >= MEDIUM_TURN ? 2 : 1, distance }
  }
}
