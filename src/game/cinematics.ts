import type { CornerMap } from './cornerPreview'
import type { Track } from './track'

/** 연출용 카메라 한 프레임. 좌표는 월드 기준, 화각은 도 단위다. */
export type Shot = { x: number; y: number; z: number; lookX: number; lookY: number; lookZ: number; fov: number }
export type CarPose = { x: number; y: number; z: number; yaw: number }
type Ground = (x: number, z: number) => number

const smooth = (value: number) => {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** 추적 카메라가 차 바로 뒤에 섰을 때의 거리, 높이와 바라보는 곳. 연출이 끝나면 이 구도로 이어진다. */
type ChaseFrame = { distance: number; height: number; lookAhead: number; lookHeight: number; fov: number }

/** 차를 중심으로 `angle`만큼 돈 자리에서 본 구도. 0이면 바로 뒤, PI면 앞이다. */
function around(car: CarPose, angle: number, distance: number, height: number, lookAhead: number, lookHeight: number, fov: number): Shot {
  const back = car.yaw + Math.PI + angle
  return {
    x: car.x + Math.sin(back) * distance, y: car.y + height, z: car.z + Math.cos(back) * distance,
    lookX: car.x + Math.sin(car.yaw) * lookAhead, lookY: car.y + lookHeight, lookZ: car.z + Math.cos(car.yaw) * lookAhead, fov,
  }
}

const AERIAL_MS = 2600
const CORNER_MS = 2300
const GRID_MS = 2100
/** 코스 소개 카메라의 전체 길이(ms). */
export const INTRO_MS = AERIAL_MS + CORNER_MS + GRID_MS

/** 출발 전 코스 소개: 코스 전체를 내려다보고, 가장 급한 코너를 훑은 뒤, 내 차 앞에서 뒤로 돌아온다. */
export class CourseIntro {
  private readonly center: { x: number; z: number }
  private readonly size: number
  private readonly cornerS: number

  constructor(private readonly track: Track, corners: CornerMap, private readonly ground: Ground, private readonly car: CarPose, private readonly chase: ChaseFrame) {
    const xs = track.samples.map(sample => sample.x)
    const zs = track.samples.map(sample => sample.z)
    const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    this.center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }
    this.size = Math.max(maxX - minX, maxZ - minZ)
    const hardest = corners.corners.reduce<(typeof corners.corners)[number] | null>((best, corner) => (best && Math.abs(best.turn) >= Math.abs(corner.turn) ? best : corner), null)
    this.cornerS = hardest?.start ?? track.length / 2
  }

  /** 몇 번째 장면인지. 장면이 바뀌는 순간을 알 때 쓴다. */
  scene(ms: number): number {
    return ms < AERIAL_MS ? 0 : ms < AERIAL_MS + CORNER_MS ? 1 : 2
  }

  at(ms: number): Shot {
    const scene = this.scene(ms)
    if (scene === 0) {
      const t = ms / AERIAL_MS
      const angle = this.car.yaw + Math.PI - 0.5 + t * 0.55
      const radius = this.size * mix(0.66, 0.56, t)
      const x = this.center.x + Math.sin(angle) * radius
      const z = this.center.z + Math.cos(angle) * radius
      return { x, y: Math.max(this.size * mix(0.46, 0.4, t), this.ground(x, z) + 12), z, lookX: this.center.x, lookY: 0, lookZ: this.center.z, fov: 52 }
    }
    if (scene === 1) {
      const t = (ms - AERIAL_MS) / CORNER_MS
      const s = this.cornerS + mix(-62, 14, t)
      const eye = this.track.pointAt(s, 0)
      const look = this.track.pointAt(s + 26, 0)
      return { x: eye.x, y: Math.max(eye.y, this.ground(eye.x, eye.z)) + mix(8.5, 5.5, t), z: eye.z, lookX: look.x, lookY: look.y + 0.6, lookZ: look.z, fov: 62 }
    }
    const t = smooth((ms - AERIAL_MS - CORNER_MS) / GRID_MS)
    const { distance, height, lookAhead, lookHeight, fov } = this.chase
    return around(this.car, Math.PI * 0.86 * (1 - t), mix(5.4, distance, t), mix(1.25, height, t), mix(0, lookAhead, t), mix(0.75, lookHeight, t), mix(44, fov, t))
  }
}

/** 결승선을 지난 뒤 이 시간(초) 동안 연출을 보여 주고 결과 화면으로 넘어간다. */
export const FINISH_SCENE_SECONDS = 3.6

/** 결승선을 지난 차의 뒤에서 앞으로 돌아 들어간 뒤 천천히 계속 도는 카메라. */
export function finishShot(car: CarPose, seconds: number, chase: ChaseFrame): Shot {
  const t = smooth(seconds / 2.6)
  const angle = Math.PI * 0.84 * t + Math.max(0, seconds - 2.6) * 0.1
  return around(car, angle, mix(chase.distance, 5.8, t), mix(chase.height, 1.45, t), mix(chase.lookAhead, 0, t), mix(chase.lookHeight, 0.85, t), mix(chase.fov, 46, t))
}

/** 결승선을 지난 차가 벽에 박지 않고 길을 따라 천천히 굴러가게 하는 조향과 제동. */
export function cruise(track: Track, car: { x: number; z: number; yaw: number; forward: number }): { steer: number; brake: number; throttle: number } {
  const here = track.nearest(car.x, car.z, track.id)
  const target = track.pointAt(here.pathS + 9 + car.forward * 0.45, here.lateral * 0.5)
  const error = Math.atan2(target.x - car.x, target.z - car.z) - car.yaw
  // yaw가 커지는 쪽이 화면 왼쪽이라 조향 부호가 반대다.
  const steer = Math.max(-1, Math.min(1, -Math.atan2(Math.sin(error), Math.cos(error)) * 2.4))
  return { steer, brake: car.forward > 13 ? 0.55 : 0, throttle: car.forward < 8 ? 0.35 : 0 }
}

export const REPLAY_CAMERAS = ['auto', 'chase', 'trackside', 'air'] as const
export type ReplayCamera = (typeof REPLAY_CAMERAS)[number]
/** 트랙 옆 중계 카메라 한 대가 맡는 거리(m). */
const SECTION = 96
/** 자동 중계에서 구간마다 번갈아 쓰는 구도. */
const PROGRAM = ['trackside', 'chase', 'trackside', 'air', 'front', 'trackside', 'chase'] as const

/**
 * 리플레이 중계 구도. 차의 위치만으로 정해지므로 앞뒤로 건너뛰어도 같은 장면이 나온다.
 * `shot`이 null이면 추적 카메라를 쓴다. `key`가 바뀌면 장면이 전환된 것이다.
 */
export function replayShot(track: Track, car: CarPose, camera: ReplayCamera, ground: Ground): { key: string; shot: Shot | null } {
  if (camera === 'chase') return { key: 'chase', shot: null }
  const here = track.nearest(car.x, car.z)
  const sections = Math.max(1, Math.round(track.length / SECTION))
  const index = Math.min(sections - 1, Math.floor(here.pathS / track.length * sections))
  const onMain = here.pathId === track.id
  let kind: string = camera === 'auto' ? PROGRAM[index % PROGRAM.length] : camera
  // 지름길에는 트랙 옆 카메라가 없어 위에서 따라간다.
  if (!onMain && kind !== 'chase') kind = 'air'
  if (kind === 'chase') return { key: `chase${index}`, shot: null }
  const along = Math.atan2(here.tx, here.tz)
  if (kind === 'trackside') {
    const post = track.pointAt((index + 0.62) * track.length / sections, (index % 2 === 0 ? 1 : -1) * (track.halfWidth + 3.2))
    // 가드레일과 트랙 옆 네온 기둥(2.6m)보다 높아야 차가 가려지지 않는다.
    const y = Math.max(post.y, ground(post.x, post.z)) + 3.9
    const distance = Math.hypot(car.x - post.x, car.y - y, car.z - post.z)
    // 멀리 있을 때는 당겨 찍고 다가오면 넓힌다.
    const fov = Math.max(15, Math.min(58, 2 * Math.atan(4.6 / Math.max(1, distance)) * 180 / Math.PI))
    return { key: `trackside${index}`, shot: { x: post.x, y, z: post.z, lookX: car.x, lookY: car.y + 0.7, lookZ: car.z, fov } }
  }
  if (kind === 'front') return { key: `front${index}`, shot: around({ ...car, yaw: along }, Math.PI * 0.93, 6.6, 1.5, 0, 0.8, 50) }
  return { key: camera === 'air' ? 'air' : `air${index}`, shot: around({ ...car, yaw: along }, 0.35, 17, 12, 5, 0, 48) }
}
