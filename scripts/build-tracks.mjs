// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 11

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 테크니컬', width: 18, laps: 3,
    corners: [[-20, 92, 0], [100, 92, 20], [100, 44, 18], [44, 44, 20], [44, 2, 20], [104, 2, 20], [104, -84, 20], [60, -84, 20], [60, -42, 18], [12, -42, 18], [12, -84, 18], [-104, -84, 20], [-104, -36, 20], [-40, -36, 20], [-40, 6, 20], [-104, 6, 20], [-104, 92, 20]],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', difficulty: 1, width: 20, laps: 3,
    corners: [[-50, -125, 0], [125, -125, 32], [125, -35, 28], [45, -35, 28], [45, 25, 28], [140, 25, 28], [140, 120, 30], [70, 120, 28], [70, 64, 26], [10, 64, 26], [-20, 120, 28], [-145, 120, 30], [-145, 50, 28], [-60, 50, 28], [-60, -20, 28], [-145, -50, 30], [-145, -125, 30]],
    heights: [[0, 2], [0.15, 6], [0.32, 14], [0.46, 20], [0.62, 12], [0.78, 16], [0.92, 5]],
    shortcuts: [{ id: 'coast-cut', name: '해안 절벽길', fromCheckpoint: 8, toCheckpoint: 10, fromOffset: 38, toOffset: 75, joinSide: 1, handle: 58, exitHandle: 28, width: 15, bridgeLift: 3, points: [] }],
  },
  {
    id: 'neon-jetty', name: '네온 제티', difficulty: 2, width: 13, laps: 3,
    corners: [[-60, -130, 0], [60, -130, 18], [60, -82, 18], [130, -82, 20], [130, 0, 18], [84, 0, 18], [84, -44, 16], [20, -44, 18], [20, 30, 18], [130, 30, 20], [130, 125, 20], [60, 125, 18], [60, 72, 18], [-10, 72, 18], [-10, 125, 18], [-130, 125, 20], [-130, 70, 20], [-60, 70, 18], [-60, 20, 18], [-130, 20, 20], [-130, -130, 24]],
    heights: [[0, 1], [0.12, 8], [0.25, 15], [0.38, 9], [0.52, 3], [0.66, 12], [0.8, 16], [0.92, 6]],
    shortcuts: [{ id: 'neon-cut', name: '네온 도심길', fromCheckpoint: 8, toCheckpoint: 10, fromOffset: 88, toOffset: 45, joinSide: 1, handle: 28, exitHandle: 30, width: 9.5, bridgeLift: 1.2, points: [] }],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', difficulty: 3, width: 17, laps: 3,
    corners: [[40, 135, 0], [-155, 135, 22], [-155, 70, 20], [-90, 70, 20], [-90, 20, 20], [-165, 20, 22], [-165, -125, 22], [-115, -125, 24], [-115, -40, 20], [-60, -40, 22], [-60, -125, 22], [-10, -125, 22], [-10, 75, 22], [38, 75, 22], [38, -60, 20], [85, -60, 20], [85, -125, 22], [160, -125, 22], [160, -25, 20], [95, -5, 20], [95, 50, 20], [160, 75, 20], [160, 135, 22]],
    heights: [[0, 2], [0.12, 8], [0.26, 18], [0.4, 24], [0.54, 15], [0.68, 8], [0.8, 16], [0.92, 7]],
    shortcuts: [{ id: 'harbor-slip', name: '컨테이너 직선길', fromCheckpoint: 3, toCheckpoint: 5, fromOffset: 124, toOffset: 54, joinSide: 1, handle: 33, exitHandle: 32, width: 12.5, bridgeLift: 1.5, points: [] }],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', difficulty: 4, width: 15, laps: 3,
corners: [[40, 150, 0], [-135, 150, 20], [-140, 106, 20], [55, 102, 20], [60, 58, 20], [-95, 64, 20], [-95, 22, 20], [60, 20, 20], [60, -24, 20], [-140, -18, 20], [-140, -140, 22], [-62, -140, 20], [-62, -76, 20], [0, -76, 20], [0, -140, 20], [145, -140, 24], [145, -60, 20], [100, -35, 18], [105, 45, 18], [150, 70, 20], [150, 150, 22]],
    heights: [[0, 2], [0.2, 13], [0.4, 26], [0.55, 33], [0.7, 23], [0.85, 12], [0.95, 4]],
    shortcuts: [{ id: 'canyon-cut', name: '협곡 도약로', fromCheckpoint: 8, toCheckpoint: 10, fromOffset: 13, toOffset: 12, joinSide: -1, handle: 61, exitHandle: 72, width: 11, bridgeLift: 3.5, points: [] }],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', difficulty: 5, width: 14, laps: 3,
    corners: [[30, 145, 0], [-120, 145, 22], [-165, 95, 17], [-60, 95, 18], [-60, 50, 18], [-160, 45, 18], [-160, 5, 18], [-85, 5, 18], [-85, -42, 18], [-165, -45, 18], [-165, -135, 20], [-105, -135, 20], [-55, -75, 18], [-5, -135, 20], [45, -135, 20], [45, -60, 18], [-30, -22, 18], [-10, 50, 18], [38, 60, 18], [85, 0, 18], [85, -135, 20], [155, -135, 20], [160, -65, 18], [125, -40, 18], [125, 0, 18], [165, 25, 18], [165, 78, 18], [100, 88, 18], [100, 145, 18]],
    heights: [[0, 1], [0.15, 10], [0.3, 22], [0.45, 36], [0.58, 28], [0.72, 18], [0.86, 10], [0.95, 3]],
    shortcuts: [{ id: 'glacier-cut', name: '빙하 균열길', fromCheckpoint: 2, toCheckpoint: 4, fromOffset: 99, toOffset: 69, joinSide: 1, handle: 25, exitHandle: 101, width: 10.5, points: [] }],
  },
]
/** 꺾은선을 원호로 둥글린 길을 0.25m 간격의 점으로 편다. */
function trace(corners) {
  const count = corners.length
  const fillets = corners.map(([x, z, r], i) => {
    const [px, pz] = corners[(i - 1 + count) % count]
    const [nx, nz] = corners[(i + 1) % count]
    const inLength = Math.hypot(x - px, z - pz)
    const outLength = Math.hypot(nx - x, nz - z)
    const a = [(x - px) / inLength, (z - pz) / inLength]
    const b = [(nx - x) / outLength, (nz - z) / outLength]
    const turn = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])
    return { x, z, r, a, b, turn, cut: r * Math.tan(Math.abs(turn) / 2), outLength }
  })
  const short = fillets.flatMap((corner, i) => {
    const lack = corner.cut + fillets[(i + 1) % count].cut - corner.outLength
    return lack > 0.01 ? [`${i}~${(i + 1) % count}번 코너 사이가 ${lack.toFixed(1)}m 모자란다`] : []
  })
  if (short.length) throw new Error(short.join('\n'))
  const path = []
  const line = (from, to) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    for (let d = 0; d < length; d += 0.25) path.push([from[0] + ((to[0] - from[0]) * d) / length, from[1] + ((to[1] - from[1]) * d) / length])
  }
  fillets.forEach((corner, i) => {
    const next = fillets[(i + 1) % count]
    const { x, z, r, a, b, turn, cut } = corner
    if (r > 0) {
      const side = Math.sign(turn)
      const center = [x - a[0] * cut - a[1] * side * r, z - a[1] * cut + a[0] * side * r]
      const start = Math.atan2(z - a[1] * cut - center[1], x - a[0] * cut - center[0])
      const steps = Math.ceil((Math.abs(turn) * r) / 0.25)
      for (let k = 0; k < steps; k += 1) {
        const angle = start + (turn * k) / steps
        path.push([center[0] + Math.cos(angle) * r, center[1] + Math.sin(angle) * r])
      }
    }
    line([x + b[0] * cut, z + b[1] * cut], [next.x - b[0] * next.cut, next.z - b[1] * next.cut])
  })
  return path
}

function heightAt(stops, t) {
  const next = stops.findIndex(([at]) => at > t)
  const [fromT, from] = stops[next === -1 ? stops.length - 1 : next - 1]
  const [toT, to] = next === -1 ? [1, stops[0][1]] : stops[next]
  const k = (t - fromT) / (toT - fromT)
  return from + (to - from) * k * k * (3 - 2 * k)
}

export function build({ file, corners, heights, shortcuts, ...rest }) {
  const path = trace(corners)
  const lengths = [0]
  path.forEach(([x, z], i) => {
    const [nx, nz] = path[(i + 1) % path.length]
    lengths.push(lengths[i] + Math.hypot(nx - x, nz - z))
  })
  const total = lengths[path.length]
  const count = Math.round(total / SPACING)
  const points = []
  for (let i = 0, cursor = 0; i < count; i += 1) {
    while (lengths[cursor + 1] < (i * total) / count) cursor += 1
    points.push(path[cursor].map(value => Math.round(value * 10) / 10))
  }
  return {
    version: 1, ...rest, checkpoints: 12, points,
    ...(heights && { heights: points.map((_, i) => Math.round(heightAt(heights, i / count) * 10) / 10) }),
    ...(shortcuts && { shortcuts }),
  }
}

if (process.argv[1]?.endsWith('build-tracks.mjs')) {
  const write = (name, text) => writeFileSync(new URL(`../shared/${name}.json`, import.meta.url), text)
  const text = track => `{\n${Object.entries(track).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}`
  const built = DESIGNS.map(design => [design.file, build(design)])
  write('track', `${text(built.find(([file]) => file === 'track')[1])}\n`)
  write('bonus-tracks', `[\n${built.filter(([file]) => !file).map(([, track]) => text(track)).join(',\n')}\n]\n`)
}
