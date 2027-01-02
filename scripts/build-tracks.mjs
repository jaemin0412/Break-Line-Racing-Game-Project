// 코스 설계도를 shared/track.json과 shared/bonus-tracks.json으로 굽는다: `node scripts/build-tracks.mjs`
// 꺾이는 점과 반지름만 적으면 90도, 180도 코너가 정확한 원호로 만들어지고, 같은 간격의 제어점으로 바뀐다.
import { writeFileSync } from 'node:fs'

const SPACING = 8
const CHECKPOINTS = 20

/**
 * corners: [x, z, 반지름]. 첫 점은 출발선이며 직선 위에 있어야 한다(반지름 0).
 * 180도 헤어핀은 반지름의 두 배만큼 떨어진 90도 코너 두 개로 적는다.
 * { weave: [옆으로 벗어나는 거리 m], r: 반지름, from, to }: 앞뒤 두 점을 잇는 직선을 구불구불하게 만든다. 진행 방향 왼쪽이 음수다.
 *   from, to(0~1)는 직선에서 구부릴 구간이며, 그 밖은 곧게 남는다.
 * theme: 배경(src/game/world.ts의 TRACK_LOOKS). 같은 테마의 코스는 배경을 함께 쓴다.
 * scale: 좌표와 반지름에 모두 곱한다. 한 바퀴 시간을 맞출 때 쓴다.
 * shortcuts의 from, to: 갈림목과 합류점에 가까운 본선 위의 점 [x, z]. 구울 때 체크포인트와 거리로 바꾼다.
 * heights: [한 바퀴에서의 위치 0~1, 높이 m]. 사이는 부드럽게 잇는다.
 * hills: [언덕 높이 m, 개수]. heights 위에 오르막과 내리막을 번갈아 더한다.
 * jumps: 본선 점프대의 끝 [x, z]. 앞으로 24m는 오르막이 되고, 뒤로 45m는 곧아야 한다.
 */
export const DESIGNS = [
  {
    file: 'track', id: 'harbor-tech-loop', name: '하버 스프린트', theme: 'harbor-tech-loop', width: 16, laps: 3,
    scale: 0.85,
    corners: [[-318, -250, 0], [-243, -250, 30], [-192, -229, 30], [-140, -271, 30], [-89, -229, 30], [-38, -250, 30], [10, -250, 31], [177, -230, 27], [167, -150, 27], [223, -143, 27], [214, -63, 27], [282, -55, 27], [301, -214, 27], [420, -200, 31], [421, -155, 30], [443, -107, 30], [403, -58, 30], [446, -11, 30], [405, 39, 30], [449, 86, 30], [429, 135, 30], [430, 180, 31], [387, 192, 30], [345, 225, 30], [287, 197, 30], [250, 250, 30], [192, 222, 30], [156, 276, 30], [103, 268, 30], [60, 280, 31], [-72, 271, 27], [-108, 203, 30], [-112, 138, 29], [-170, 134, 29], [-180, 198, 30], [-229, 259, 27], [-360, 250, 31], [-385, 71, 27], [-287, -38, 29], [-295, -96, 29], [-349, -39, 30], [-407, -88, 27], [-430, -250, 31]],
    heights: [[0, 2], [0.16, 7], [0.32, 16], [0.48, 20], [0.64, 12], [0.8, 7], [0.94, 4]],
    hills: [6, 9],
    jumps: [[-3, -250], [290, -120]],
    shortcuts: [
      { id: 'sprint-crane', name: '크레인 아래길', from: [109, -238], to: [369, -206], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'sprint-dock', name: '부두 직선길', from: [-1, 276], to: [-299, 254], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'sprint-yard', name: '컨테이너 야적장길', from: [-376, 139], to: [-417, -155], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
    ],
  },
  {
    id: 'harbor-tech-loop', name: '하버 테크니컬', theme: 'harbor-tech-loop', difficulty: 3, width: 15, laps: 3,
    scale: 0.83,
    corners: [[-288, -270, 0], [-213, -270, 27], [-159, -248, 27], [-105, -292, 27], [-52, -248, 27], [2, -270, 27], [50, -270, 28], [95, -266, 27], [142, -284, 27], [183, -237, 27], [232, -277, 27], [273, -229, 27], [322, -269, 27], [365, -244, 27], [410, -240, 28], [409, -195, 27], [386, -146, 27], [428, -94, 27], [383, -46, 27], [426, 6, 27], [380, 54, 27], [401, 105, 27], [400, 150, 28], [290, 192, 24], [267, 132, 24], [202, 157, 24], [179, 97, 24], [104, 126, 24], [150, 246, 24], [10, 300, 28], [-145, 266, 24], [-133, 211, 24], [-190, 198, 24], [-178, 143, 24], [-246, 128, 24], [-271, 238, 24], [-400, 210, 28], [-400, 44, 24], [-352, -5, 27], [-303, -12, 26], [-303, -64, 26], [-352, -69, 27], [-400, -120, 24], [-400, -270, 28]],
    heights: [[0, 2], [0.16, 9], [0.32, 21], [0.48, 26], [0.64, 16], [0.8, 9], [0.94, 4]],
    hills: [6, 10],
    jumps: [[-31, 291], [-400, -163]],
    shortcuts: [
      { id: 'harbor-slip', name: '컨테이너 직선길', from: [363, 164], to: [77, 274], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'harbor-shed', name: '창고 안길', from: [-69, 283], to: [-347, 222], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'harbor-quay', name: '안벽 지름길', from: [-400, 122], to: [-400, -199], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
    ],
  },
  {
    id: 'sunset-coast', name: '선셋 코스트', theme: 'sunset-coast', difficulty: 1, width: 17, laps: 3,
    scale: 0.96,
    corners: [[-168, -293, 0], [-93, -295, 34], [-39, -316, 34], [17, -277, 34], [72, -299, 34], [120, -300, 34], [156, -273, 34], [214, -256, 34], [235, -191, 34], [305, -189, 34], [326, -124, 34], [384, -107, 34], [420, -80, 34], [376, 45, 30], [300, 18, 30], [281, 74, 30], [205, 48, 30], [181, 115, 30], [333, 168, 30], [290, 290, 34], [161, 293, 30], [117, 238, 34], [111, 183, 32], [47, 184, 32], [37, 240, 34], [3, 297, 30], [-120, 300, 34], [-215, 217, 30], [-157, 57, 32], [-205, 15, 32], [-246, 96, 34], [-321, 126, 30], [-420, 40, 34], [-402, -1, 34], [-400, -59, 34], [-342, -92, 34], [-358, -158, 34], [-300, -191, 34], [-298, -249, 34], [-280, -290, 34]],
    heights: [[0, 2], [0.16, 8], [0.32, 19], [0.48, 24], [0.64, 14], [0.8, 8], [0.94, 4]],
    hills: [6, 11],
    jumps: [[232, 133], [-38, 298]],
    shortcuts: [
      { id: 'coast-bluff', name: '전망대 능선길', from: [401, -25], to: [308, 238], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 13.5, points: [] },
      { id: 'coast-cut', name: '해안 절벽길', from: [238, 291], to: [-74, 299], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 13.5, points: [] },
      { id: 'coast-cove', name: '모래톱 지름길', from: [-160, 265], to: [-376, 78], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 13.5, points: [] },
    ],
  },
  {
    id: 'sunset-cliffs', name: '선셋 벼랑길', theme: 'sunset-coast', difficulty: 3, width: 15, laps: 3,
    scale: 0.96,
    corners: [[-251, -225, 0], [-178, -241, 27], [-125, -275, 27], [-59, -245, 27], [-7, -279, 27], [40, -290, 28], [82, -274, 27], [120, -235, 27], [182, -258, 27], [212, -199, 27], [274, -223, 27], [304, -164, 27], [358, -166, 27], [400, -150, 28], [379, -27, 24], [317, -38, 24], [306, 27, 24], [244, 16, 24], [231, 93, 24], [355, 115, 24], [330, 260, 28], [199, 269, 24], [191, 143, 24], [113, 178, 27], [30, 154, 24], [39, 279, 24], [-130, 290, 28], [-182, 179, 24], [-122, 121, 27], [-56, 79, 26], [-78, 32, 26], [-153, 57, 27], [-235, 66, 24], [-269, -6, 27], [-273, -66, 27], [-336, -97, 27], [-340, -157, 27], [-360, -200, 28]],
    heights: [[0, 2], [0.16, 10], [0.32, 24], [0.48, 30], [0.64, 18], [0.8, 10], [0.94, 4]],
    hills: [6, 10],
    jumps: [[-10, 282], [-152, 57]],
    shortcuts: [
      { id: 'cliffs-edge', name: '벼랑 끝길', from: [392, -102], to: [342, 189], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'cliffs-pine', name: '솔숲 옆길', from: [280, 263], to: [-43, 284], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'cliffs-light', name: '등대길', from: [-154, 240], to: [-264, 4], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
    ],
  },
  {
    id: 'forest-hollow', name: '포레스트 할로우', theme: 'forest-hollow', difficulty: 2, width: 16, laps: 3,
    scale: 0.95,
    corners: [[-219, -265, 0], [-145, -274, 30], [-93, -260, 30], [-49, -308, 30], [2, -294, 30], [50, -300, 31], [173, -235, 27], [163, -144, 30], [134, -64, 29], [185, -37, 29], [231, -109, 30], [304, -166, 27], [410, -110, 31], [360, 44, 27], [294, 23, 27], [275, 82, 27], [209, 61, 27], [186, 131, 27], [318, 174, 27], [280, 290, 31], [145, 290, 27], [145, 177, 27], [77, 207, 30], [9, 177, 27], [9, 290, 27], [-130, 290, 31], [-165, 262, 30], [-196, 211, 30], [-266, 209, 30], [-284, 141, 30], [-354, 139, 30], [-385, 88, 30], [-420, 60, 31], [-407, 17, 30], [-411, -45, 30], [-355, -89, 30], [-379, -157, 30], [-343, -207, 30], [-330, -250, 31]],
    heights: [[0, 2], [0.16, 8], [0.32, 18], [0.48, 22], [0.64, 13], [0.8, 8], [0.94, 4]],
    hills: [6, 9],
    jumps: [[83, -283], [393, -58]],
    shortcuts: [
      { id: 'hollow-log', name: '통나무길', from: [114, -266], to: [363, -135], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'hollow-creek', name: '개울길', from: [383, -26], to: [295, 244], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'hollow-oak', name: '참나무길', from: [213, 290], to: [-58, 290], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
    ],
  },
  {
    id: 'forest-timber', name: '포레스트 벌목장', theme: 'forest-hollow', difficulty: 4, width: 14, laps: 3,
    scale: 0.78,
    corners: [[-289, -243, 0], [-215, -232, 24], [-176, -204, 24], [-128, -241, 24], [-93, -192, 24], [-47, -207, 24], [0, -200, 25], [44, -209, 24], [93, -196, 24], [129, -248, 24], [182, -214, 24], [218, -266, 24], [271, -232, 24], [307, -284, 24], [356, -271, 24], [400, -280, 25], [397, -157, 21], [264, -160, 21], [293, -81, 24], [261, -3, 21], [393, 0, 21], [390, 130, 25], [349, 149, 24], [317, 188, 24], [258, 167, 24], [235, 226, 24], [175, 204, 24], [152, 263, 24], [93, 242, 24], [61, 281, 24], [20, 300, 25], [-113, 252, 21], [-94, 122, 23], [-137, 106, 23], [-203, 158, 24], [-258, 200, 21], [-370, 160, 25], [-379, 30, 21], [-314, -28, 24], [-245, -38, 23], [-249, -84, 23], [-318, -87, 24], [-391, -132, 21], [-400, -260, 25]],
    heights: [[0, 2], [0.16, 10], [0.32, 24], [0.48, 30], [0.64, 18], [0.8, 10], [0.94, 4]],
    hills: [7, 10],
    jumps: [[-175, 136]],
    shortcuts: [
      { id: 'timber-mill', name: '제재소길', from: [399, -223], to: [392, 66], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'timber-skid', name: '목재 운반길', from: [-45, 277], to: [-326, 176], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'timber-fern', name: '고사리길', from: [-375, 97], to: [-396, -199], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'neon-jetty', name: '네온 제티', theme: 'neon-jetty', difficulty: 2, width: 16, laps: 3,
    scale: 1,
    corners: [[-138, -297, 0], [-63, -296, 30], [-1, -315, 30], [60, -272, 30], [122, -291, 30], [170, -290, 31], [250, -194, 27], [162, -121, 27], [225, -91, 30], [243, -24, 27], [331, -97, 27], [420, 10, 31], [393, 46, 30], [377, 104, 30], [310, 125, 30], [310, 195, 30], [243, 216, 30], [227, 274, 30], [200, 310, 31], [49, 306, 27], [17, 245, 30], [7, 185, 29], [-51, 183, 29], [-57, 244, 30], [-98, 303, 27], [-220, 300, 31], [-291, 195, 27], [-210, 140, 27], [-270, 105, 30], [-280, 36, 27], [-361, 92, 27], [-430, -10, 31], [-406, -48, 30], [-398, -102, 30], [-335, -123, 30], [-345, -187, 30], [-282, -208, 30], [-274, -262, 30], [-250, -300, 31]],
    heights: [[0, 2], [0.16, 6], [0.32, 14], [0.48, 18], [0.64, 11], [0.8, 6], [0.94, 4]],
    hills: [6, 9],
    jumps: [[161, 309], [-138, 302]],
    shortcuts: [
      { id: 'neon-arcade', name: '아케이드 골목', from: [201, -252], to: [379, -39], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'neon-cut', name: '네온 도심길', from: [117, 308], to: [-167, 301], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
      { id: 'neon-canal', name: '운하 옆길', from: [-251, 254], to: [-401, 33], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 12.5, points: [] },
    ],
  },
  {
    id: 'neon-downtown', name: '네온 다운타운', theme: 'neon-jetty', difficulty: 4, width: 14, laps: 3,
    scale: 0.81,
    corners: [[-298, -270, 0], [-223, -270, 24], [-176, -292, 24], [-129, -248, 24], [-82, -292, 24], [-35, -248, 24], [12, -270, 24], [60, -270, 25], [100, -249, 24], [129, -210, 24], [187, -229, 24], [206, -170, 24], [264, -190, 24], [283, -131, 24], [341, -150, 24], [370, -111, 24], [410, -90, 25], [410, 38, 21], [292, 42, 23], [292, 88, 23], [357, 153, 24], [410, 179, 21], [410, 320, 25], [244, 320, 21], [185, 256, 24], [181, 192, 23], [135, 192, 23], [125, 256, 24], [71, 320, 21], [-50, 320, 25], [-154, 262, 21], [-114, 190, 21], [-187, 184, 24], [-230, 126, 21], [-270, 198, 21], [-410, 120, 25], [-410, 75, 24], [-432, 32, 24], [-388, -11, 24], [-432, -54, 24], [-388, -96, 24], [-432, -139, 24], [-388, -182, 24], [-410, -225, 24], [-410, -270, 25]],
    heights: [[0, 2], [0.16, 7], [0.32, 16], [0.48, 20], [0.64, 12], [0.8, 7], [0.94, 4]],
    hills: [7, 10],
    jumps: [[354, 320]],
    shortcuts: [
      { id: 'downtown-alley', name: '뒷골목길', from: [410, -27], to: [410, 244], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'downtown-roof', name: '옥상 횡단길', from: [309, 320], to: [6, 320], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'downtown-market', name: '야시장길', from: [-86, 300], to: [-338, 160], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'canyon-switchback', name: '캐니언 스위치백', theme: 'canyon-switchback', difficulty: 4, width: 14, laps: 3,
    scale: 0.79,
    corners: [[-309, -246, 0], [-235, -257, 24], [-182, -242, 24], [-139, -293, 24], [-83, -257, 24], [-40, -308, 24], [13, -293, 24], [60, -300, 25], [102, -284, 24], [133, -248, 24], [189, -274, 24], [212, -217, 24], [268, -243, 24], [291, -186, 24], [347, -212, 24], [378, -176, 24], [420, -160, 25], [395, 4, 21], [275, -15, 21], [293, 70, 24], [250, 146, 21], [370, 165, 21], [350, 290, 25], [180, 296, 21], [127, 227, 24], [115, 157, 23], [69, 159, 23], [66, 229, 24], [13, 301, 21], [-69, 304, 24], [-114, 283, 24], [-157, 329, 24], [-202, 308, 24], [-250, 310, 25], [-290, 184, 21], [-257, 114, 24], [-209, 95, 23], [-223, 51, 23], [-277, 53, 24], [-340, 24, 21], [-365, -55, 24], [-357, -105, 24], [-413, -135, 24], [-406, -184, 24], [-420, -230, 25]],
    heights: [[0, 2], [0.16, 15], [0.32, 34], [0.48, 42], [0.64, 25], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[294, 292]],
    shortcuts: [
      { id: 'canyon-cut', name: '협곡 도약로', from: [407, -74], to: [358, 242], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'canyon-floor', name: '마른 강바닥길', from: [249, 293], to: [-57, 304], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'canyon-ledge', name: '벼랑 선반길', from: [-269, 251], to: [-361, -43], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'canyon-rim', name: '캐니언 협곡 능선', theme: 'canyon-switchback', difficulty: 5, width: 14, laps: 3,
    scale: 0.87,
    corners: [[-294, -196, 0], [-223, -221, 22], [-177, -213, 22], [-151, -268, 22], [-98, -240, 22], [-65, -274, 22], [-20, -290, 23], [102, -264, 19], [143, -204, 22], [140, -154, 21], [181, -145, 21], [203, -191, 22], [261, -230, 19], [400, -200, 23], [379, -73, 19], [289, -87, 19], [278, -17, 19], [187, -32, 19], [174, 50, 19], [355, 79, 19], [330, 230, 23], [286, 239, 22], [238, 226, 22], [204, 278, 22], [152, 244, 22], [118, 296, 22], [66, 262, 22], [32, 314, 22], [-16, 301, 22], [-60, 310, 23], [-88, 271, 22], [-131, 249, 22], [-121, 188, 22], [-164, 166, 22], [-211, 101, 19], [-143, 52, 19], [-211, 9, 22], [-230, -68, 19], [-298, -19, 19], [-400, -160, 23]],
    heights: [[0, 2], [0.16, 15], [0.32, 35], [0.48, 44], [0.64, 26], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[300, -222], [225, 58]],
    shortcuts: [
      { id: 'rim-arch', name: '바위 아치길', from: [27, -280], to: [335, -214], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'rim-mine', name: '폐광길', from: [392, -153], to: [341, 160], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'rim-wash', name: '마른 물길', from: [-171, 156], to: [-338, -74], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'glacier-crown', name: '글레이셔 크라운', theme: 'glacier-crown', difficulty: 5, width: 14, laps: 3,
    scale: 0.79,
    corners: [[-288, -293, 0], [-213, -294, 22], [-166, -274, 22], [-121, -319, 22], [-74, -276, 22], [-28, -299, 22], [20, -300, 23], [151, -243, 19], [107, -140, 19], [183, -140, 22], [235, -84, 19], [280, -187, 19], [410, -130, 23], [389, -8, 19], [280, 0, 21], [273, 41, 21], [322, 98, 22], [362, 146, 19], [340, 270, 23], [295, 273, 22], [249, 255, 22], [208, 302, 22], [161, 261, 22], [119, 309, 22], [72, 268, 22], [31, 315, 22], [-15, 297, 22], [-60, 300, 23], [-101, 281, 22], [-150, 282, 22], [-171, 223, 22], [-229, 244, 22], [-251, 186, 22], [-309, 207, 22], [-330, 148, 22], [-379, 149, 22], [-420, 130, 23], [-414, 3, 19], [-337, -47, 22], [-263, -50, 21], [-261, -92, 21], [-335, -105, 22], [-406, -158, 19], [-400, -290, 23]],
    heights: [[0, 2], [0.16, 18], [0.32, 40], [0.48, 50], [0.64, 30], [0.8, 18], [0.94, 4]],
    hills: [7, 10],
    jumps: [[54, -285], [303, 76]],
    shortcuts: [
      { id: 'glacier-cave', name: '얼음 동굴길', from: [92, -269], to: [339, -161], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'glacier-ridge', name: '설원 횡단길', from: [400, -72], to: [351, 210], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'glacier-cut', name: '빙하 균열길', from: [-418, 84], to: [-402, -239], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'glacier-fjord', name: '글레이셔 피오르', theme: 'glacier-crown', difficulty: 4, width: 14, laps: 3,
    scale: 0.74,
    corners: [[-269, -264, 0], [-195, -254, 24], [-151, -225, 24], [-98, -262, 24], [-57, -212, 24], [-8, -227, 24], [40, -220, 25], [84, -229, 24], [125, -259, 24], [179, -225, 24], [216, -277, 24], [269, -242, 24], [306, -294, 24], [356, -281, 24], [400, -290, 25], [388, -160, 21], [325, -166, 21], [318, -99, 21], [255, -105, 21], [248, -26, 21], [374, -14, 21], [360, 140, 25], [319, 158, 24], [286, 196, 24], [228, 173, 24], [204, 231, 24], [146, 209, 24], [122, 267, 24], [64, 244, 24], [31, 282, 24], [-10, 300, 25], [-141, 250, 21], [-109, 168, 21], [-175, 143, 21], [-143, 61, 21], [-220, 31, 21], [-283, 195, 21], [-400, 150, 25], [-394, 25, 21], [-341, -29, 24], [-291, -35, 23], [-288, -81, 23], [-338, -91, 24], [-386, -149, 21], [-380, -280, 25]],
    heights: [[0, 2], [0.16, 14], [0.32, 32], [0.48, 40], [0.64, 24], [0.8, 14], [0.94, 4]],
    hills: [7, 10],
    jumps: [[-241, 85]],
    shortcuts: [
      { id: 'fjord-ice', name: '빙판길', from: [395, -240], to: [367, 66], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'fjord-ridge', name: '눈마루길', from: [-68, 278], to: [-355, 167], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'fjord-hut', name: '산장길', from: [-398, 102], to: [-382, -227], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
    ],
  },
  {
    id: 'volcano-caldera', name: '볼케이노 칼데라', theme: 'volcano-caldera', difficulty: 3, width: 15, laps: 3,
    scale: 0.86,
    corners: [[-78, -310, 0], [-3, -310, 27], [45, -288, 27], [94, -332, 27], [142, -310, 27], [190, -310, 28], [260, -204, 24], [220, -178, 24], [253, -128, 24], [213, -101, 24], [253, -42, 24], [333, -96, 24], [410, 20, 28], [385, 57, 27], [340, 84, 27], [350, 148, 27], [287, 163, 27], [297, 227, 27], [234, 241, 27], [225, 293, 27], [200, 330, 28], [58, 330, 24], [20, 238, 27], [15, 145, 26], [-37, 145, 26], [-42, 238, 27], [-80, 330, 24], [-200, 330, 28], [-225, 293, 27], [-234, 241, 27], [-297, 227, 27], [-287, 163, 27], [-350, 148, 27], [-340, 84, 27], [-385, 57, 27], [-410, 20, 28], [-329, -102, 24], [-224, -32, 24], [-212, -103, 27], [-151, -141, 24], [-256, -211, 24], [-190, -310, 28]],
    heights: [[0, 2], [0.16, 13], [0.32, 29], [0.48, 36], [0.64, 22], [0.8, 13], [0.94, 4]],
    hills: [6, 10],
    jumps: [[156, 330], [-384, -19]],
    shortcuts: [
      { id: 'caldera-vent', name: '분기공길', from: [223, -261], to: [370, -40], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'caldera-ash', name: '화산재길', from: [122, 330], to: [-144, 330], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
      { id: 'caldera-rim', name: '화구 옆길', from: [-365, -48], to: [-220, -266], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 11.5, points: [] },
    ],
  },
  {
    id: 'volcano-magma', name: '볼케이노 마그마', theme: 'volcano-caldera', difficulty: 5, width: 14, laps: 3,
    scale: 0.78,
    corners: [[-289, -264, 0], [-214, -273, 22], [-171, -257, 22], [-135, -305, 22], [-88, -267, 22], [-53, -316, 22], [-6, -277, 22], [32, -304, 22], [80, -310, 23], [177, -227, 19], [183, -156, 22], [158, -112, 21], [190, -85, 21], [229, -118, 22], [301, -121, 19], [420, -20, 23], [394, 16, 22], [349, 40, 22], [358, 103, 22], [296, 114, 22], [304, 176, 22], [242, 187, 22], [251, 250, 22], [206, 274, 22], [180, 310, 23], [-28, 290, 19], [-19, 198, 19], [-87, 191, 19], [-78, 99, 19], [-159, 92, 19], [-177, 275, 19], [-330, 260, 23], [-350, 117, 19], [-199, 97, 19], [-240, 24, 22], [-220, -56, 19], [-371, -36, 19], [-382, -117, 22], [-409, -157, 22], [-393, -202, 22], [-400, -250, 23]],
    heights: [[0, 2], [0.16, 15], [0.32, 34], [0.48, 42], [0.64, 25], [0.8, 15], [0.94, 4]],
    hills: [7, 10],
    jumps: [[133, 305], [-165, 155]],
    shortcuts: [
      { id: 'magma-flow', name: '용암류길', from: [120, -276], to: [358, -73], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'magma-tube', name: '용암굴길', from: [47, 297], to: [-251, 268], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
      { id: 'magma-crust', name: '굳은 용암길', from: [-340, 187], to: [-380, -105], jumpGap: 32, joinSide: 1, handle: 85, exitHandle: 85, width: 10.5, points: [] },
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
