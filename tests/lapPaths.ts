import type { Track, TrackShortcut } from '../src/game/track'

const ease = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k) }

/**
 * 지름길 하나를 타고 도는 한 바퀴의 자취. `side`는 본선에서 달리는 쪽(-1~1, 1이 지름길 쪽),
 * `late`는 갈림목에서 지름길로 옮겨 타는 시점이다(0이면 입구에서, 1이면 두 길이 벌어지기 직전에).
 */
export function lapWithShortcut(track: Track, route: TrackShortcut, side: number, late: number): { x: number; z: number }[] {
  const lateral = side * route.joinSide * (track.halfWidth - 2)
  const path: { x: number; z: number }[] = []
  const main = (from: number, to: number) => { for (let s = from; s < to; s += 1) path.push(track.pointAt(s, lateral)) }
  const apron = route.clearFrom * late * 0.75
  const tail = (route.length - route.clearTo) * late * 0.75
  main(-16, route.fromS + apron)
  for (const sample of route.samples) {
    if (sample.s < apron || sample.s > route.length - tail) continue
    // 본선을 달리던 자리에서 지름길 가운데로 비스듬히 옮겨 탄다.
    const start = track.pointAt(route.fromS + sample.s, lateral)
    const end = track.pointAt(route.toS - (route.length - sample.s), lateral)
    const enter = ease((sample.s - apron) / Math.max(12, route.clearFrom - apron))
    const leave = ease((route.length - tail - sample.s) / Math.max(12, route.length - tail - route.clearTo))
    const from = enter < 1 ? start : leave < 1 ? end : sample
    const mix = Math.min(enter, leave)
    path.push({ x: from.x + (sample.x - from.x) * mix, z: from.z + (sample.z - from.z) * mix })
  }
  main(route.toS - tail, track.length + 20)
  return path
}
