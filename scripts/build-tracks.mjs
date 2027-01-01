// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 11
const CHECKPOINTS = 12

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * shortcuts의 from, to: 갈림목과 합류점에 가까운 본선 위의 점 [x, z]. 구울 때 체크포인트와 거리로 바꾼다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 스프린트', width: 18, laps: 3,
    corners: [[-40, 140, 0], [200, 140, 45], [240, 0, 110], [200, -150, 48], [60, -150, 36], [60, -10, 36], [-70, -10, 36], [-70, -160, 30], [-130, -160, 30], [-130, 20, 60], [-250, 140, 34]],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', difficulty: 1, width: 20, laps: 3,
    corners: [[-110, -190, 0], [50, -190, 130], [170, -245, 110], [285, -150, 60], [285, -10, 120], [225, 190, 55], [55, 190, 45], [55, 40, 45], [-95, 40, 42], [-95, 200, 38], [-171, 200, 38], [-171, 30, 85], [-280, -60, 75], [-250, -190, 55]],
    heights: [[0, 2], [0.14, 8], [0.3, 20], [0.46, 26], [0.62, 16], [0.78, 20], [0.92, 5]],
    shortcuts: [{ id: 'coast-cut', name: '해안 절벽길', from: [100, 190], to: [-95, 125], joinSide: 1, handle: 75, exitHandle: 40, width: 15, bridgeLift: 3, points: [] }],
  },
  {
    id: 'neon-jetty', name: '네온 제티', difficulty: 2, width: 16, laps: 3,
    corners: [[-130, -220, 0], [190, -220, 42], [190, -85, 38], [325, -85, 38], [325, 120, 42], [170, 120, 38], [170, -10, 36], [20, -10, 36], [20, 200, 32], [-44, 200, 32], [-44, 50, 42], [-230, 25, 44], [-230, -50, 70], [-285, -105, 75], [-290, -220, 42]],
    heights: [[0, 1], [0.14, 9], [0.28, 20], [0.42, 12], [0.56, 4], [0.7, 16], [0.84, 18], [0.94, 5]],
    shortcuts: [{ id: 'neon-cut', name: '네온 도심길', from: [215, 120], to: [20, 75], joinSide: 1, handle: 75, exitHandle: 40, width: 11.5, bridgeLift: 1.2, points: [] }],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', difficulty: 3, width: 18, laps: 3,
    corners: [[40, 210, 0], [-260, 210, 45], [-260, 80, 36], [-120, 80, 36], [-120, -60, 36], [-260, -60, 36], [-260, -230, 42], [-50, -230, 40], [-50, 120, 32], [14, 120, 32], [14, 30, 90], [55, -50, 90], [55, -130, 38], [165, -130, 70], [300, -235, 36], [300, 0, 42], [160, 0, 38], [160, 210, 45]],
    heights: [[0, 2], [0.12, 8], [0.26, 20], [0.4, 30], [0.54, 18], [0.68, 8], [0.8, 20], [0.92, 7]],
    shortcuts: [{ id: 'harbor-slip', name: '컨테이너 직선길', from: [-260, 125], to: [-260, -115], joinSide: 1, handle: 60, exitHandle: 60, width: 13, bridgeLift: 1.5, points: [] }],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', difficulty: 4, width: 16, laps: 3,
    corners: [[60, 240, 0], [-260, 240, 34], [-260, 172, 34], [110, 160, 38], [110, 82, 38], [-35, 82, 38], [-35, -50, 38], [-155, -50, 36], [-155, 82, 38], [-280, 82, 42], [-325, -80, 120], [-280, -230, 48], [-100, -230, 85], [20, -140, 85], [140, -230, 85], [330, -230, 50], [330, -30, 42], [200, -30, 40], [200, 50, 85], [250, 130, 85], [250, 240, 44]],
    heights: [[0, 2], [0.18, 16], [0.38, 34], [0.55, 44], [0.7, 28], [0.85, 14], [0.95, 4]],
    shortcuts: [{ id: 'canyon-cut', name: '협곡 도약로', from: [15, 82], to: [-210, 82], joinSide: 1, handle: 60, exitHandle: 60, width: 12, bridgeLift: 3.5, points: [] }],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', difficulty: 5, width: 16, laps: 3,
    corners: [[40, 260, 0], [-150, 260, 50], [-300, 140, 32], [-90, 140, 38], [-90, 10, 38], [-290, 10, 34], [-290, -58, 34], [-60, -58, 42], [-60, -240, 34], [8, -240, 34], [8, 60, 34], [76, 60, 34], [76, -110, 40], [215, -110, 38], [215, -240, 38], [350, -240, 42], [350, 0, 80], [225, 110, 60], [225, 260, 45]],
    heights: [[0, 1], [0.15, 14], [0.3, 32], [0.45, 52], [0.58, 40], [0.72, 24], [0.86, 12], [0.95, 3]],
    shortcuts: [{ id: 'glacier-cut', name: '빙하 균열길', from: [165, -110], to: [350, -45], joinSide: -1, handle: 80, exitHandle: 45, width: 11.5, points: [] }],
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
  // 바로 앞 체크포인트와 거기서부터의 거리로 적는다.
  const anchor = ([x, z]) => {
    let best = 0
    path.forEach((point, i) => { if (Math.hypot(point[0] - x, point[1] - z) < Math.hypot(path[best][0] - x, path[best][1] - z)) best = i })
    const spacing = total / CHECKPOINTS
    const checkpoint = Math.floor(lengths[best] / spacing)
    return [checkpoint, Math.round(lengths[best] - checkpoint * spacing)]
  }
  const routes = shortcuts?.map(({ id, name, from, to, ...route }) => {
    const [fromCheckpoint, fromOffset] = anchor(from)
    const [toCheckpoint, toOffset] = anchor(to)
    return { id, name, fromCheckpoint, toCheckpoint, fromOffset, toOffset, ...route }
  })
  return {
    version: 1, ...rest, checkpoints: CHECKPOINTS, points,
    ...(heights && { heights: points.map((_, i) => Math.round(heightAt(heights, i / count) * 10) / 10) }),
    ...(routes && { shortcuts: routes }),
  }
}

if (process.argv[1]?.endsWith('build-tracks.mjs')) {
  const write = (name, text) => writeFileSync(new URL(`../shared/${name}.json`, import.meta.url), text)
  const text = track => `{\n${Object.entries(track).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n}`
  const built = DESIGNS.map(design => [design.file, build(design)])
  write('track', `${text(built.find(([file]) => file === 'track')[1])}\n`)
  write('bonus-tracks', `[\n${built.filter(([file]) => !file).map(([, track]) => text(track)).join(',\n')}\n]\n`)
}
