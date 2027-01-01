// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 11
const CHECKPOINTS = 20

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * shortcuts의 from, to: 갈림목과 합류점에 가까운 본선 위의 점 [x, z]. 구울 때 체크포인트와 거리로 바꾼다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 스프린트', width: 18, laps: 3,
    corners: [[-180, 250, 0], [48, 250, 44], [60, 50, 37], [134, 50, 37], [146, 250, 44], [400, 250, 55], [440, 50, 110], [400, -230, 55], [225, -230, 60], [100, -25, 46], [-25, -230, 60], [-400, -230, 55], [-400, -70, 42], [-200, -70, 42], [-400, 110, 60], [-400, 250, 50]],
    shortcuts: [
      { id: 'sprint-crane', name: '크레인 아래길', from: [-5, 250], to: [200, 250], jumpGap: 32, joinSide: -1, handle: 80, exitHandle: 80, width: 13, points: [] },
      { id: 'sprint-dock', name: '부두 직선길', from: [270, -230], to: [-70, -230], jumpGap: 32, joinSide: -1, handle: 60, exitHandle: 60, width: 13, points: [] },
      { id: 'sprint-yard', name: '컨테이너 야적장길', from: [-400, -120], to: [-400, 150], jumpGap: 32, joinSide: -1, handle: 80, exitHandle: 80, width: 13, points: [] },
    ],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', difficulty: 1, width: 20, laps: 3,
    corners: [[-110, -270, 0], [60, -270, 130], [190, -320, 110], [340, -210, 65], [340, -50, 70], [175, 55, 48], [340, 160, 70], [340, 320, 60], [102, 320, 44], [80, 130, 41], [6, 130, 41], [-16, 320, 44], [-200, 320, 50], [-200, 150, 50], [-380, 150, 52], [-380, 28, 60], [-235, -60, 46], [-380, -148, 60], [-380, -270, 50]],
    heights: [[0, 2], [0.14, 8], [0.3, 20], [0.46, 26], [0.62, 16], [0.78, 20], [0.92, 5]],
    shortcuts: [
      { id: 'coast-bluff', name: '전망대 능선길', from: [340, -95], to: [340, 205], jumpGap: 32, joinSide: 1, handle: 80, exitHandle: 80, width: 15, points: [] },
      { id: 'coast-cut', name: '해안 절벽길', from: [155, 320], to: [-70, 320], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 15, points: [] },
      { id: 'coast-cove', name: '모래톱 지름길', from: [-380, 65], to: [-380, -185], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 15, points: [] },
    ],
  },
  {
    id: 'neon-jetty', name: '네온 제티', difficulty: 2, width: 16, laps: 3,
    corners: [[-130, -260, 0], [90, -260, 42], [90, -125, 40], [235, -125, 40], [235, -260, 42], [360, -260, 44], [360, -90, 85], [420, 50, 85], [420, 245, 42], [160, 245, 42], [150, 80, 36], [78, 80, 36], [68, 245, 42], [-110, 245, 60], [-230, 160, 60], [-350, 160, 44], [-350, 30, 42], [-215, 30, 42], [-215, -95, 42], [-350, -95, 42], [-350, -260, 44]],
    heights: [[0, 1], [0.14, 9], [0.28, 20], [0.42, 12], [0.56, 4], [0.7, 16], [0.84, 18], [0.94, 5]],
    shortcuts: [
      { id: 'neon-arcade', name: '아케이드 골목', from: [45, -260], to: [280, -260], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'neon-cut', name: '네온 도심길', from: [212, 245], to: [14, 245], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'neon-canal', name: '운하 옆길', from: [-350, 80], to: [-350, -145], jumpGap: 32, joinSide: 1, handle: 50, exitHandle: 50, width: 11.5, points: [] },
    ],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', difficulty: 3, width: 18, laps: 3,
    corners: [[60, 230, 0], [-300, 230, 48], [-300, 95, 40], [-165, 95, 38], [-165, -40, 38], [-300, -40, 40], [-300, -230, 45], [-119, -230, 44], [-97, 50, 40], [-23, 50, 40], [-1, -230, 44], [305, -230, 42], [310, -40, 42], [180, -40, 40], [180, 90, 40], [310, 90, 42], [310, 230, 48]],
    heights: [[0, 2], [0.12, 8], [0.26, 20], [0.4, 30], [0.54, 18], [0.68, 8], [0.8, 20], [0.92, 7]],
    shortcuts: [
      { id: 'harbor-slip', name: '컨테이너 직선길', from: [-300, 140], to: [-300, -95], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
      { id: 'harbor-shed', name: '창고 안길', from: [-172, -230], to: [54, -230], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
      { id: 'harbor-quay', name: '안벽 지름길', from: [307, -95], to: [310, 140], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
    ],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', difficulty: 4, width: 16, laps: 3,
    corners: [[100, 250, 0], [-160, 250, 36], [-160, 178, 36], [85, 168, 38], [85, 90, 38], [-45, 90, 38], [-45, -35, 38], [-165, -35, 38], [-165, 90, 38], [-285, 90, 42], [-315, -80, 120], [-285, -230, 46], [-95, -230, 60], [35, -85, 46], [165, -230, 60], [315, -230, 46], [315, -35, 42], [190, -35, 40], [190, 95, 40], [315, 95, 42], [315, 250, 46]],
    heights: [[0, 2], [0.18, 16], [0.38, 34], [0.55, 44], [0.7, 28], [0.85, 14], [0.95, 4]],
    shortcuts: [
      { id: 'canyon-cut', name: '협곡 도약로', from: [5, 90], to: [-215, 90], jumpGap: 32, joinSide: 1, handle: 65, exitHandle: 65, width: 12, points: [] },
      { id: 'canyon-floor', name: '마른 강바닥길', from: [-135, -230], to: [205, -230], jumpGap: 32, joinSide: 1, handle: 60, exitHandle: 60, width: 12, points: [] },
      { id: 'canyon-ledge', name: '벼랑 선반길', from: [315, -85], to: [315, 145], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 12, points: [] },
    ],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', difficulty: 5, width: 16, laps: 3,
    corners: [[40, 260, 0], [-190, 260, 50], [-330, 170, 45], [-330, 65, 42], [-170, 43, 42], [-170, -31, 42], [-330, -53, 42], [-330, -240, 45], [-88, -240, 44], [-66, -20, 40], [8, -20, 40], [30, -240, 44], [400, -240, 50], [400, -49, 42], [235, -27, 42], [235, 47, 42], [400, 69, 42], [400, 200, 45], [285, 260, 45]],
    heights: [[0, 1], [0.15, 14], [0.3, 32], [0.45, 52], [0.58, 40], [0.72, 24], [0.86, 12], [0.95, 3]],
    shortcuts: [
      { id: 'glacier-cave', name: '얼음 동굴길', from: [-330, 117], to: [-330, -106], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'glacier-ridge', name: '설원 횡단길', from: [-142, -240], to: [84, -240], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'glacier-cut', name: '빙하 균열길', from: [400, -102], to: [400, 122], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
    ],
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
    return [checkpoint, Math.floor(lengths[best] - checkpoint * spacing)]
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
