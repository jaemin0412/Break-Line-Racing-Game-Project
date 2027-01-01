// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 11
const CHECKPOINTS = 20

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * { weave: [옆으로 벗어나는 거리 m], r: 반지름, from, to }: 앞뒤 두 점을 잇는 직선을 구불구불하게 만든다. 진행 방향 왼쪽이 음수다.
 *   from, to(0~1)는 직선에서 구부릴 구간이며, 그 밖은 곧게 남는다.
 * scale: 좌표와 반지름에 모두 곱한다. 한 바퀴 시간을 맞출 때 쓴다.
 * shortcuts의 from, to: 갈림목과 합류점에 가까운 본선 위의 점 [x, z]. 구울 때 체크포인트와 거리로 바꾼다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 * hills: [언덕 높이 m, 개수]. heights 위에 오르막과 내리막을 번갈아 더한다.
 * jumps: 본선 점프대의 끝 [x, z]. 앞으로 24m는 오르막이 되고, 뒤로 45m는 곧아야 한다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 스프린트', width: 18, laps: 3,
    scale: 0.93,
    corners: [[-180, 250, 0], { weave: [20, -14], r: 48, to: 0.8 }, [48, 250, 44], { weave: [15], r: 45 }, [60, 60, 37], [134, 60, 37], { weave: [15], r: 45 }, [146, 250, 44], { weave: [-10, 20], r: 48, from: 0.15 }, [400, 250, 50], { weave: [25, -25], r: 48 }, [440, 50, 60], [400, -230, 55], [225, -230, 60], { weave: [20], r: 48 }, [100, -40, 46], { weave: [20], r: 48 }, [-25, -230, 60], { weave: [20, -20, 20, -20], r: 46, from: 0.06 }, [-400, -230, 50], [-400, -80, 42], [-215, -80, 42], [-400, 110, 60], [-400, 250, 50], { weave: [-20, 20], r: 48, to: 0.85 }],
    heights: [[0, 2], [0.15, 9], [0.32, 20], [0.48, 12], [0.66, 22], [0.82, 10], [0.95, 3]],
    hills: [7, 11],
    jumps: [[430, -25], [416, -120]],
    shortcuts: [
      { id: 'sprint-crane', name: '크레인 아래길', from: [-5, 250], to: [200, 250], jumpGap: 32, joinSide: -1, handle: 80, exitHandle: 80, width: 13, points: [] },
      { id: 'sprint-dock', name: '부두 직선길', from: [270, -230], to: [-70, -230], jumpGap: 32, joinSide: -1, handle: 60, exitHandle: 60, width: 13, points: [] },
      { id: 'sprint-yard', name: '컨테이너 야적장길', from: [-400, -120], to: [-400, 150], jumpGap: 32, joinSide: -1, handle: 80, exitHandle: 80, width: 13, points: [] },
    ],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', difficulty: 1, width: 20, laps: 3,
    scale: 0.93,
    corners: [[-110, -270, 0], [0, -270, 50], [40, -335, 44], [102, -300, 44], [164, -335, 44], [210, -265, 46], [275, -265, 50], [340, -195, 50], [340, -50, 60], { weave: [-17], r: 38 }, [175, 55, 44], { weave: [-17], r: 38 }, [340, 160, 60], [340, 320, 55], [106, 320, 44], { weave: [-27], r: 38 }, [82, 140, 36], [4, 140, 36], { weave: [-27], r: 38 }, [-20, 320, 44], { weave: [18], r: 44, from: 0.3 }, [-200, 320, 46], { weave: [-20], r: 42 }, [-200, 150, 44], { weave: [-22], r: 40 }, [-380, 150, 48], [-380, 28, 60], [-235, -60, 46], [-380, -148, 60], [-380, -270, 46], { weave: [-18, 18], r: 46, to: 0.55 }],
    heights: [[0, 2], [0.14, 8], [0.3, 20], [0.46, 26], [0.62, 16], [0.78, 20], [0.92, 5]],
    hills: [6, 11],
    jumps: [[-200, -270], [245, 320]],
    shortcuts: [
      { id: 'coast-bluff', name: '전망대 능선길', from: [340, -95], to: [340, 205], jumpGap: 32, joinSide: 1, handle: 80, exitHandle: 80, width: 15, points: [] },
      { id: 'coast-cut', name: '해안 절벽길', from: [155, 320], to: [-70, 320], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 15, points: [] },
      { id: 'coast-cove', name: '모래톱 지름길', from: [-380, 65], to: [-380, -185], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 15, points: [] },
    ],
  },
  {
    id: 'neon-jetty', name: '네온 제티', difficulty: 2, width: 16, laps: 3,
    scale: 0.88,
    corners: [[-130, -260, 0], { weave: [22, -22], r: 42, to: 0.85 }, [90, -260, 42], [90, -125, 40], [235, -125, 40], [235, -260, 42], [360, -260, 44], { weave: [-20, 20], r: 46 }, [360, -90, 50], { weave: [-20, 20], r: 46 }, [420, 50, 50], [420, 245, 42], { weave: [24, -24], r: 42, to: 0.9 }, [178, 245, 42], { weave: [-14], r: 40 }, [152, 100, 36], [76, 100, 36], { weave: [-14], r: 40 }, [50, 245, 42], [-110, 245, 50], { weave: [18], r: 46 }, [-230, 160, 48], [-350, 160, 44], [-350, 30, 42], [-215, 30, 42], [-215, -95, 42], [-350, -95, 42], { weave: [-22], r: 40, from: 0.32 }, [-350, -260, 44], { weave: [-19, 19, -19], r: 46, to: 0.85 }],
    heights: [[0, 1], [0.14, 9], [0.28, 20], [0.42, 12], [0.56, 4], [0.7, 16], [0.84, 18], [0.94, 5]],
    hills: [6, 12],
    jumps: [[420, 122], [-33, 245]],
    shortcuts: [
      { id: 'neon-arcade', name: '아케이드 골목', from: [45, -260], to: [280, -260], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'neon-cut', name: '네온 도심길', from: [230, 245], to: [-2, 245], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'neon-canal', name: '운하 옆길', from: [-350, 80], to: [-350, -145], jumpGap: 32, joinSide: 1, handle: 50, exitHandle: 50, width: 11.5, points: [] },
    ],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', difficulty: 3, width: 18, laps: 3,
    scale: 0.93,
    corners: [[60, 230, 0], { weave: [19, -19, 19, -19], r: 48, from: 0.05 }, [-300, 230, 44], [-300, 95, 40], [-165, 95, 38], [-165, -40, 38], [-300, -40, 40], [-300, -230, 42], { weave: [26], r: 40 }, [-119, -230, 44], { weave: [18, -18], r: 46 }, [-97, 20, 40], [-23, 20, 40], { weave: [-18, 18], r: 46 }, [-1, -230, 44], { weave: [20, -20, 20], r: 46 }, [305, -230, 42], [310, -40, 42], [180, -40, 40], [180, 90, 40], [310, 90, 42], [310, 230, 44], { weave: [-19, 19], r: 46, to: 0.55 }],
    heights: [[0, 2], [0.12, 8], [0.26, 20], [0.4, 30], [0.54, 18], [0.68, 8], [0.8, 20], [0.92, 7]],
    hills: [6, 11],
    jumps: [[128, 230]],
    shortcuts: [
      { id: 'harbor-slip', name: '컨테이너 직선길', from: [-300, 140], to: [-300, -95], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
      { id: 'harbor-shed', name: '창고 안길', from: [-172, -230], to: [54, -230], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
      { id: 'harbor-quay', name: '안벽 지름길', from: [307, -95], to: [310, 140], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 13, points: [] },
    ],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', difficulty: 4, width: 16, laps: 3,
    scale: 0.88,
    corners: [[100, 250, 0], { weave: [22, -22], r: 42, from: 0.05, to: 0.9 }, [-160, 250, 40], [-160, 165, 40], { weave: [17, -17, 17], r: 40 }, [85, 168, 38], [85, 90, 38], [-45, 90, 38], [-45, -35, 38], [-165, -35, 38], [-165, 90, 38], [-285, 90, 42], { weave: [-24, 24], r: 42 }, [-315, -80, 50], { weave: [20], r: 46 }, [-285, -230, 46], [-95, -230, 55], { weave: [30], r: 38 }, [35, -95, 42], { weave: [30], r: 38 }, [165, -230, 55], { weave: [26], r: 40 }, [315, -230, 42], { weave: [-26], r: 40 }, [315, -35, 42], [190, -35, 40], [190, 95, 40], [315, 95, 42], { weave: [-22], r: 40, from: 0.35 }, [315, 250, 44], { weave: [-19, 19, -19], r: 46, to: 0.85 }],
    heights: [[0, 2], [0.18, 16], [0.38, 34], [0.55, 44], [0.7, 28], [0.85, 14], [0.95, 4]],
    hills: [7, 11],
    jumps: [[-205, -230]],
    shortcuts: [
      { id: 'canyon-cut', name: '협곡 도약로', from: [5, 90], to: [-215, 90], jumpGap: 32, joinSide: 1, handle: 65, exitHandle: 65, width: 12, points: [] },
      { id: 'canyon-floor', name: '마른 강바닥길', from: [-135, -230], to: [205, -230], jumpGap: 32, joinSide: 1, handle: 60, exitHandle: 60, width: 12, points: [] },
      { id: 'canyon-ledge', name: '벼랑 선반길', from: [315, -85], to: [315, 145], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 12, points: [] },
    ],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', difficulty: 5, width: 16, laps: 3,
    scale: 0.9,
    corners: [[40, 260, 0], { weave: [19, -19, 19], r: 46, from: 0.05 }, [-190, 260, 48], { weave: [18], r: 46 }, [-330, 170, 45], [-330, 65, 42], { weave: [16], r: 45 }, [-170, 43, 42], [-170, -31, 42], { weave: [16], r: 45 }, [-330, -53, 42], { weave: [-22], r: 42, from: 0.3 }, [-330, -240, 42], { weave: [19, -19], r: 46, to: 0.9 }, [-88, -240, 44], { weave: [20], r: 46 }, [-66, -50, 40], [8, -50, 40], { weave: [20], r: 46 }, [30, -240, 44], { weave: [19, -19, 19, -19], r: 46, from: 0.1 }, [400, -240, 44], { weave: [-18], r: 46 }, [400, -49, 42], { weave: [-16], r: 45 }, [235, -27, 42], [235, 47, 42], { weave: [-16], r: 45 }, [400, 69, 42], [400, 200, 45], { weave: [18], r: 45 }, [285, 260, 45], { weave: [-19, 19], r: 46, to: 0.55 }],
    heights: [[0, 1], [0.15, 14], [0.3, 32], [0.45, 52], [0.58, 40], [0.72, 24], [0.86, 12], [0.95, 3]],
    hills: [7, 11],
    jumps: [[140, 260]],
    shortcuts: [
      { id: 'glacier-cave', name: '얼음 동굴길', from: [-330, 117], to: [-330, -106], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'glacier-ridge', name: '설원 횡단길', from: [-142, -240], to: [84, -240], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
      { id: 'glacier-cut', name: '빙하 균열길', from: [400, -102], to: [400, 122], jumpGap: 32, joinSide: 1, handle: 70, exitHandle: 70, width: 11.5, points: [] },
    ],
  },
]

/** 구불구불한 구간을 꺾이는 점으로 편다. */
function unweave(corners) {
  return corners.flatMap((corner, i) => {
    if (Array.isArray(corner)) return [corner]
    const { weave, r = 60, from = 0, to = 1 } = corner
    const [ax, az] = corners[i - 1]
    const [bx, bz] = corners[(i + 1) % corners.length]
    const length = Math.hypot(bx - ax, bz - az)
    const [dx, dz] = [(bx - ax) / length, (bz - az) / length]
    return weave.map((offset, k) => {
      const along = length * (from + (to - from) * (k + 1) / (weave.length + 1))
      return [ax + dx * along - dz * offset, az + dz * along + dx * offset, r]
    })
  })
}

/** 이웃한 두 코너가 겹치면 반지름을 함께 줄인다. 30m보다 작아지면 설계를 고쳐야 한다. */
function fitRadii(corners) {
  const fitted = corners.map(corner => [...corner])
  const count = corners.length
  const cut = i => {
    const [[px, pz], [x, z, r], [nx, nz]] = [fitted[(i - 1 + count) % count], fitted[i], fitted[(i + 1) % count]]
    const turn = Math.atan2(nz - z, nx - x) - Math.atan2(z - pz, x - px)
    return r * Math.tan(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / 2)
  }
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count
    const room = (Math.hypot(fitted[j][0] - fitted[i][0], fitted[j][1] - fitted[i][1]) - 2) / (cut(i) + cut(j))
    if (room >= 1) continue
    for (const k of [i, j]) {
      fitted[k][2] *= room
      if (fitted[k][2] > 0 && fitted[k][2] < 30) throw new Error(`${i}~${j}번 코너가 너무 가깝다(${fitted[k].map(Math.round)})`)
    }
  }
  return fitted
}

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

/** 한 바퀴에 `count`번 오르내리는 언덕의 높이. 출발선에서는 0이다. */
const hillAt = ([height, count] = [0, 0], t) => height * (1 - Math.cos(2 * Math.PI * count * t)) / 2

export function build({ file, scale = 1, corners, heights, hills, jumps, shortcuts, ...rest }) {
  const path = trace(fitRadii(unweave(corners)).map(corner => corner.map(value => value * scale)))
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
  const closest = spot => {
    const [x, z] = spot.map(value => value * scale)
    let best = 0
    path.forEach((point, i) => { if (Math.hypot(point[0] - x, point[1] - z) < Math.hypot(path[best][0] - x, path[best][1] - z)) best = i })
    return best
  }
  // 바로 앞 체크포인트와 거기서부터의 거리로 적는다.
  const anchor = spot => {
    const best = closest(spot)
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
    ...(heights && { heights: points.map((_, i) => Math.round((heightAt(heights, i / count) + hillAt(hills, i / count)) * 100) / 100) }),
    ...(jumps && { jumps: jumps.map(spot => Math.round(lengths[closest(spot)])) }),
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
