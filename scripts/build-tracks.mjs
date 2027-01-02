// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 10
const CHECKPOINTS = 20

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * { weave: [옆으로 벗어나는 거리 m], r: 반지름, from, to }: 앞뒤 두 점을 잇는 직선을 구불구불하게 만든다. 진행 방향 왼쪽이 음수다.
 *   from, to(0~1)는 직선에서 구부릴 구간이며, 그 밖은 곧게 남는다.
 * theme: 배경(src/game/world.ts의 TRACK_LOOKS). 같은 테마의 코스는 배경을 함께 쓴다.
 * scale: 좌표, 반지름, 높이에 모두 곱한다(점프대와 지름길의 틈은 그대로다). 한 바퀴 시간을 맞출 때 쓴다.
 * shortcuts의 from, to: 갈림목과 합류점에 가까운 본선 위의 점 [x, z]. 구울 때 체크포인트와 거리로 바꾼다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 * hills: [언덕 높이 m, 개수]. heights 위에 오르막과 내리막을 번갈아 더한다.
 * jumps: 본선 점프대의 끝 [x, z]. 앞으로 24m는 오르막이 되고, 뒤로 45m는 곧아야 한다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 스프린트', theme: 'harbor-tech-loop', scale: 1.3, width: 21, laps: 3,
    corners: [[-333.5, -312.2, 0], [-9.9, -312.2, 58.6], [-20.1, -198.4, 32.4], [36.8, -186.9, 32.4], [79.3, -319.4, 36.4], [510.8, -173.1, 63.1], [266.9, -36.4, 27.2], [328, -152.7, 30.2], [285.8, -183.4, 30.2], [35.8, 72.4, 35], [119.1, 175.8, 37.5], [72.9, 223.4, 37.5], [-39.2, 138.4, 62.8], [-243.3, 339.7, 37.3], [-349, 38.2, 64.6], [-235.3, 13.1, 34.6], [-242.1, -48.6, 34.6], [-377, -48.4, 36.8], [-423.6, -312.2, 31.4]],
    heights: [[0, 2], [0.16, 7], [0.32, 16], [0.48, 20], [0.64, 12], [0.8, 7], [0.94, 4]],
    hills: [6, 9],
    jumps: [[-283.4, -312.5], [207.6, -275.5]],
    shortcuts: [
      { id: 'sprint-crane', name: '크레인 아래길', from: [-148.5, -312.2], to: [158.2, -292.6], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
      { id: 'sprint-dock', name: '부두 직선길', from: [104.1, 2.5], to: [-130, 227.9], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 111, width: 16.5, points: [] },
      { id: 'sprint-yard', name: '컨테이너 야적장길', from: [-300.3, 177.1], to: [-393.9, -143.7], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
    ],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', theme: 'harbor-tech-loop', difficulty: 3, scale: 1.3, width: 20, laps: 3,
    corners: [[-449.8, 43.8, 0], [-424.9, 372, 37.1], [-203.7, 105.8, 59.3], [-137.3, 190.4, 32.3], [-87.9, 158.6, 32.3], [-150.5, 37.8, 33.9], [82.4, -102.5, 33.3], [154, -16.9, 35.1], [205.6, -48.7, 35.1], [152.1, -173.8, 60.1], [462.3, -280.7, 27.7], [446.8, -331.7, 27.7], [77.2, -234.7, 62.6], [33.6, -340.3, 34.2], [-22.5, -328, 34.2], [-16.8, -196.7, 32.3], [-413.5, -189.8, 29.3], [-342.1, -60.2, 61.3], [-456, -37.8, 27.3]],
    heights: [[0, 2], [0.16, 9], [0.32, 21], [0.48, 26], [0.64, 16], [0.8, 9], [0.94, 4]],
    hills: [6, 10],
    jumps: [[-446, 92.2], [-40, -28.8]],
    shortcuts: [
      { id: 'harbor-slip', name: '컨테이너 직선길', from: [-298.4, 219.9], to: [-92.9, 3.1], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'harbor-shed', name: '창고 안길', from: [-1.2, -52.1], to: [254.3, -209], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'harbor-quay', name: '안벽 지름길', from: [202.4, -267.6], to: [-85.7, -195.5], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 15, points: [] },
    ],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', theme: 'sunset-coast', difficulty: 1, scale: 1.3, width: 22, laps: 3,
    corners: [[347.9, 316.5, 0], [48.1, 231, 61.7], [-1, 340.7, 34], [-55.8, 327.7, 34], [-50.1, 198.8, 38.9], [-525.5, 114.3, 63.4], [-141.7, -184.8, 62.9], [-82.9, -80.3, 36.3], [-22.6, -106.7, 36.3], [-67.7, -245.8, 38.9], [243.7, -344.4, 32.6], [266.4, -173.2, 32.3], [172.3, -265.8, 29.3], [131.3, -231.1, 29.3], [316.5, 32.2, 60.5], [208.5, 74.8, 35], [228.6, 137.2, 35], [366.5, 102.5, 39.4], [460.7, 348.7, 32.2]],
    heights: [[0, 2], [0.16, 8], [0.32, 19], [0.48, 24], [0.64, 14], [0.8, 8], [0.94, 4]],
    hills: [6, 11],
    jumps: [[300.9, 303.3], [-178.5, 175.9]],
    shortcuts: [
      { id: 'coast-bluff', name: '전망대 능선길', from: [170.9, 266], to: [-148.8, 181.3], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 17.5, points: [] },
      { id: 'coast-cut', name: '해안 절벽길', from: [-258, -94.2], to: [13.3, -271.4], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 17.5, points: [] },
      { id: 'coast-cove', name: '모래톱 지름길', from: [229.2, -91.8], to: [399, 187.3], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 17.5, points: [] },
    ],
  },
  {
    id: 'sunset-cliffs', name: '선셋 벼랑길', theme: 'sunset-coast', difficulty: 3, scale: 1.3, width: 20, laps: 3,
    corners: [[-143.5, -393.8, 0], [-363.1, -159.9, 30.5], [-189, -108.6, 60], [-210, -250.7, 27.4], [-164, -264, 27.4], [0.8, 109.9, 62.7], [92.6, 48.5, 29.6], [126.8, 88, 29.6], [36.8, 187.7, 34.9], [345.9, 491.5, 37.1], [306.5, 161, 62.2], [188.9, 190.8, 36.8], [167.1, 126.3, 36.8], [295.7, 71, 31.2], [152.5, -193.3, 61], [54.8, -139, 33], [19.8, -181.8, 33], [107.7, -284.4, 34.1], [-87.8, -453.3, 30.4]],
    heights: [[0, 2], [0.16, 10], [0.32, 24], [0.48, 30], [0.64, 18], [0.8, 10], [0.94, 4]],
    hills: [6, 10],
    jumps: [[-177.1, -358.4], [-144.4, -219.4]],
    shortcuts: [
      { id: 'cliffs-edge', name: '벼랑 끝길', from: [-59.6, -27.1], to: [85.9, 236], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'cliffs-pine', name: '솔숲 옆길', from: [323.7, 305.5], to: [262.2, 9.2], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'cliffs-light', name: '등대길', from: [217.4, -73.4], to: [55.3, -329.7], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 15, points: [] },
    ],
  },
  {
    id: 'forest-hollow', name: '포레스트 할로우', theme: 'forest-hollow', difficulty: 2, scale: 1.3, width: 21, laps: 3,
    corners: [[-263.9, -223.1, 0], [-434.8, -353.8, 27.3], [-414.8, -394.1, 27.3], [-31.6, -288.5, 63.7], [-8.6, -401.9, 32.8], [51.4, -394.9, 32.8], [46.6, -258.8, 37.4], [452.7, -187.6, 61.3], [298.9, 157.8, 63.9], [200.1, 81.8, 31.5], [161.4, 129.5, 31.5], [267.6, 220.2, 37.9], [131.9, 411.7, 29.3], [16.5, 318.5, 28.1], [177.7, 317.1, 28.5], [-56.3, -6.9, 33.9], [-164.6, 46.6, 35.4], [-199.1, -5.2, 35.4], [-96.1, -94.8, 63.9]],
    heights: [[0, 2], [0.16, 8], [0.32, 18], [0.48, 22], [0.64, 13], [0.8, 8], [0.94, 4]],
    hills: [6, 9],
    jumps: [[-303.6, -253.4], [-214.4, -338.8]],
    shortcuts: [
      { id: 'hollow-log', name: '통나무길', from: [-169, -326.4], to: [143.5, -241.8], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
      { id: 'hollow-creek', name: '개울길', from: [362.1, 15.9], to: [210.1, 301.3], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
      { id: 'hollow-oak', name: '참나무길', from: [0.4, 71.6], to: [-193.2, -169.1], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
    ],
  },
  {
    id: 'forest-timber', name: '포레스트 벌목장', theme: 'forest-hollow', difficulty: 4, scale: 1.3, width: 18, laps: 3,
    corners: [[282.8, 33.1, 0], [102.7, -148.6, 31.7], [9.5, -64.5, 33.9], [-35.9, -104.9, 33.9], [49, -224.5, 60.3], [-240.2, -414.1, 37.2], [-246.1, -64.7, 60.7], [-379.3, -52.9, 33.3], [-384.1, 2.9, 33.3], [-257, 37, 31.1], [-305, 352.2, 37.2], [-27.5, 286.3, 32.2], [16.5, 397.4, 29.7], [64.2, 388.8, 29.7], [67.4, 254.7, 60], [378.3, 257.9, 22.5], [384.2, 219.3, 22.5], [261.8, 182.4, 55.8], [338, 88.9, 24.3]],
    heights: [[0, 2], [0.16, 10], [0.32, 24], [0.48, 30], [0.64, 18], [0.8, 10], [0.94, 4]],
    hills: [7, 10],
    jumps: [[247, -2.4], [-91.7, -317.2]],
    shortcuts: [
      { id: 'timber-mill', name: '제재소길', from: [171.6, -79.1], to: [-40, -282.8], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'timber-skid', name: '목재 운반길', from: [-243.9, -193.9], to: [-271.1, 129.1], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'timber-fern', name: '고사리길', from: [-110.2, 305.9], to: [180.4, 255.8], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'neon-jetty', name: '네온 제티', theme: 'neon-jetty', difficulty: 2, scale: 1.3, width: 21, laps: 3,
    corners: [[-209.8, -309.8, 0], [53.8, -194.7, 36.9], [8.3, -61.3, 37.6], [74.3, -34.7, 37.6], [143.1, -181.6, 61.9], [495.1, 56.7, 37.2], [205.9, 159.2, 58.1], [244.6, 255.6, 29.5], [204.5, 282.2, 29.5], [112.1, 190.2, 36.7], [-66.5, 350.6, 42], [-272.7, 70.1, 33.3], [-188.8, -12.2, 37.1], [-224.5, -63.7, 37.1], [-362.5, 1.1, 63.2], [-465, -266.8, 25.2], [-426, -287.8, 25.2], [-363.9, -200.9, 29.1], [-336.7, -365.2, 62.7]],
    heights: [[0, 2], [0.16, 6], [0.32, 14], [0.48, 18], [0.64, 11], [0.8, 6], [0.94, 4]],
    hills: [6, 9],
    jumps: [[-165.1, -289.9], [291.4, -80.8]],
    shortcuts: [
      { id: 'neon-arcade', name: '아케이드 골목', from: [-38.4, -235], to: [247.3, -111.1], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
      { id: 'neon-cut', name: '네온 도심길', from: [333.3, 114.1], to: [59.6, 237.4], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
      { id: 'neon-canal', name: '운하 옆길', from: [-215.1, 148.5], to: [-402.4, -103.3], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 16.5, points: [] },
    ],
  },
  {
    id: 'neon-downtown', name: '네온 다운타운', theme: 'neon-jetty', difficulty: 4, scale: 1.3, width: 18, laps: 3,
    corners: [[-227.7, 402.7, 0], [76.5, 428, 25.1], [70.8, 365.9, 24.6], [109.7, 354.6, 24.6], [166.1, 463.9, 25.1], [206.6, 60.7, 31.9], [328.4, 67.6, 34.2], [340.2, 9.7, 34.2], [208.6, -37.7, 55.6], [368.2, -472.4, 37.1], [115, -282.7, 31.9], [172.2, -181.9, 34.3], [130.2, -145.2, 34.3], [17.8, -229.8, 59.6], [-183.4, 23, 60.4], [-92.8, 85.3, 32.3], [-117.8, 135.4, 32.3], [-244.3, 93.7, 33.2], [-368.4, 391.1, 60.6]],
    heights: [[0, 2], [0.16, 7], [0.32, 16], [0.48, 20], [0.64, 12], [0.8, 7], [0.94, 4]],
    hills: [7, 10],
    jumps: [[-179.2, 407.2], [177.3, 355.4]],
    shortcuts: [
      { id: 'downtown-alley', name: '뒷골목길', from: [196.8, 158.8], to: [246.3, -140.4], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'downtown-roof', name: '옥상 횡단길', from: [191.8, -340.2], to: [-45.6, -150.1], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'downtown-market', name: '야시장길', from: [-96.7, -85.9], to: [-269.7, 154.6], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', theme: 'canyon-switchback', difficulty: 4, scale: 1.3, width: 18, laps: 3,
    corners: [[-348.5, 209.4, 0], [-197.8, -36.6, 34.2], [-300, -124.1, 34.7], [-263.1, -175.8, 34.7], [-137.3, -101.6, 59.5], [-16.9, -439.8, 37.4], [122.4, -180.5, 32.1], [246.7, -224.4, 34.6], [273.4, -167.8, 34.6], [141.4, -87.9, 58.6], [337.3, 129.7, 25.6], [246, 238.6, 56.6], [386.3, 256.2, 22.8], [381.7, 300.5, 22.8], [58.4, 275.2, 55], [36.8, 406.5, 35], [-22.2, 406.8, 35], [-45.3, 276.3, 33.4], [-406.3, 303.7, 29.4]],
    heights: [[0, 2], [0.16, 15], [0.32, 34], [0.48, 42], [0.64, 25], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[-321.8, 166.8], [-77.2, -270.8]],
    shortcuts: [
      { id: 'canyon-cut', name: '협곡 도약로', from: [-247.7, 44.9], to: [-95.2, -219.7], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'canyon-floor', name: '마른 강바닥길', from: [77.7, -263.7], to: [211.6, -10], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'canyon-ledge', name: '벼랑 선반길', from: [183, 285], to: [-141.5, 283.6], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'canyon-rim', name: '캐니언 협곡 능선', theme: 'canyon-switchback', difficulty: 5, scale: 1.3, width: 18, laps: 3,
    corners: [[-189.7, -323, 0], [-208.1, -10.8, 56.4], [-308.4, -21.7, 32.2], [-324.2, 28.8, 32.2], [-210.2, 90.8, 31.3], [-350.8, 385.6, 25.9], [-312.6, 410.3, 25.9], [-136.2, 201.3, 58.8], [-66.2, 270.5, 33.4], [-20.2, 236.5, 33.4], [-80.3, 122, 30.2], [204.3, -49.3, 22.4], [231.8, 123.8, 56.6], [357.5, -31.7, 24.8], [135.8, -154.4, 30], [179.5, -275.2, 33.7], [129.8, -303.2, 33.7], [40.8, -192.9, 58.7], [-183.4, -430, 23.8]],
    heights: [[0, 2], [0.16, 15], [0.32, 35], [0.48, 44], [0.64, 26], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[-192.6, -273.3], [-264.8, 204.3]],
    shortcuts: [
      { id: 'rim-arch', name: '바위 아치길', from: [-200.2, -144.3], to: [-233.9, 140.4], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'rim-mine', name: '폐광길', from: [-225.2, 306.8], to: [-25, 88.8], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'rim-wash', name: '마른 물길', from: [216.5, -109.7], to: [-35.1, -273.3], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', theme: 'glacier-crown', difficulty: 5, scale: 1.3, width: 18, laps: 3,
    corners: [[112.4, -355.5, 0], [145.9, -16.9, 55.5], [251.3, -46.1, 33.5], [274.2, 8, 33.5], [161.1, 74.2, 29.3], [341.1, 413.5, 37.3], [14, 320, 57.2], [-31, 437.2, 33.6], [-86, 426.8, 33.6], [-85.6, 295.5, 27.8], [-334.1, 325.8, 37.4], [-151.5, 30, 58.2], [-247, -39.7, 32.8], [-223.4, -88.9, 32.8], [-95.5, -54.1, 27.8], [-51.7, -355.5, 24.4], [46.1, -331.5, 55.5], [68.4, -433.5, 21.4], [104.9, -431.4, 21.4]],
    heights: [[0, 2], [0.16, 18], [0.32, 40], [0.48, 50], [0.64, 30], [0.8, 18], [0.94, 4]],
    hills: [7, 10],
    jumps: [[116.8, -305.8], [220.6, 185.3]],
    shortcuts: [
      { id: 'glacier-cave', name: '얼음 동굴길', from: [132.1, -156.5], to: [190.7, 130], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'glacier-ridge', name: '설원 횡단길', from: [135.7, 354.8], to: [-152.4, 303.6], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'glacier-cut', name: '빙하 균열길', from: [-213.9, 131], to: [-85.9, -120.4], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'glacier-fjord', name: '글레이셔 피오르', theme: 'glacier-crown', difficulty: 4, scale: 1.3, width: 18, laps: 3,
    corners: [[371.1, -124, 0], [504.5, -345, 37.4], [111.9, -233.5, 57.1], [138.2, -123.5, 32.9], [86.6, -101.9, 32.9], [14.5, -217.9, 31.5], [-220.3, -44.2, 56.8], [-143, 48.7, 32.4], [-180.4, 90.4, 32.4], [-292.2, 16.3, 32.8], [-494.1, 298.4, 37.1], [-228.4, 331.3, 25], [-231.9, 264.8, 24.6], [-192.5, 255, 24.6], [-148.3, 350.2, 59.4], [214.2, 68.8, 56.3], [134.3, -0.4, 34.6], [167.9, -51.2, 34.6], [290.7, 9.2, 33.6]],
    heights: [[0, 2], [0.16, 14], [0.32, 32], [0.48, 40], [0.64, 24], [0.8, 14], [0.94, 4]],
    hills: [7, 10],
    jumps: [[396.6, -165.6], [-365.5, 119.5]],
    shortcuts: [
      { id: 'fjord-ice', name: '빙판길', from: [236.4, -268.8], to: [-33, -182.7], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'fjord-ridge', name: '눈마루길', from: [-111.8, -124.4], to: [-337.2, 79.2], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'fjord-hut', name: '산장길', from: [108.7, 150.7], to: [325.1, -47.8], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
    ],
  },
  {
    id: 'volcano-caldera', name: '볼케이노 칼데라', theme: 'volcano-caldera', difficulty: 3, scale: 1.3, width: 20, laps: 3,
    corners: [[313.2, 272.6, 0], [10.8, 317.8, 59.9], [17.8, 208.7, 33.1], [-41.6, 199.1, 33.1], [-76.4, 332.5, 33.7], [-404.2, 260, 41.6], [-282, -35.2, 60.9], [-162.9, 21.3, 34.1], [-130.9, -30.5, 34.1], [-240.4, -116.8, 34.9], [-46.1, -380.3, 60.1], [49.2, -193.1, 25.5], [-51.2, -246.2, 29.8], [-81.8, -205.2, 29.8], [99.7, -21.1, 36], [211.1, -97.9, 35.7], [253.2, -56.3, 35.7], [181, 50.8, 56.2], [433.1, 254.6, 30.3]],
    heights: [[0, 2], [0.16, 13], [0.32, 29], [0.48, 36], [0.64, 22], [0.8, 13], [0.94, 4]],
    hills: [6, 10],
    jumps: [[264.7, 279.8], [-202.8, 304.3]],
    shortcuts: [
      { id: 'caldera-vent', name: '분기공길', from: [157.9, 295.8], to: [-142.1, 318], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'caldera-ash', name: '화산재길', from: [-334.9, 92.6], to: [-187.6, -188.5], jumpGap: 32, joinSide: 1, handle: 130, exitHandle: 130, width: 15, points: [] },
      { id: 'caldera-rim', name: '화구 옆길', from: [32.5, -89.3], to: [278.5, 129.6], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 15, points: [] },
    ],
  },
  {
    id: 'volcano-magma', name: '볼케이노 마그마', theme: 'volcano-caldera', difficulty: 5, scale: 1.3, width: 18, laps: 3,
    corners: [[267.4, 4.3, 0], [63.8, -238.8, 56.7], [-45.4, -162.1, 33.4], [-85.2, -202.4, 33.4], [-4.4, -313.6, 29.2], [-244.5, -444.1, 37], [-259.1, -40.5, 58.7], [-149.4, -51.2, 33.4], [-136.6, 6.5, 33.4], [-261.6, 50.3, 31.4], [-195.8, 402.1, 25.1], [-280.5, 325.4, 25.2], [-314.2, 353.6, 25.2], [-255.2, 447.7, 56], [91.8, 266.9, 57.5], [27.4, 181, 33.3], [69.5, 140.2, 33.3], [173, 222.6, 30.7], [316.7, 63.3, 28.2]],
    heights: [[0, 2], [0.16, 15], [0.32, 34], [0.48, 42], [0.64, 25], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[235.1, -34.1], [-121.3, -377.3]],
    shortcuts: [
      { id: 'magma-flow', name: '용암류길', from: [144.8, -142.1], to: [-64.8, -346.4], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'magma-tube', name: '용암굴길', from: [-254, -181.5], to: [-248.2, 121.6], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
      { id: 'magma-crust', name: '굳은 용암길', from: [-34.5, 332.6], to: [216.4, 174.5], jumpGap: 32, joinSide: -1, handle: 130, exitHandle: 130, width: 13.5, points: [] },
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

/** 이웃한 두 코너가 겹치면 반지름을 함께 줄인다. 15m보다 작아지면 설계를 고쳐야 한다. */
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
      if (fitted[k][2] > 0 && fitted[k][2] < 15) throw new Error(`${i}~${j}번 코너가 너무 가깝다(${fitted[k].map(Math.round)})`)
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
    ...(heights && { heights: points.map((_, i) => Math.round((heightAt(heights, i / count) + hillAt(hills, i / count)) * scale * 100) / 100) }),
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
