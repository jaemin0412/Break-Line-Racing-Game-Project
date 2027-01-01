import { DEFAULT_TRACK, Track, type TrackShortcut } from './track'
import { ONLINE_COURSES, TIME_ATTACK_TRACKS } from './tracks'

/** 점 사이 간격(표본 수). 표본은 약 1m마다 있다. */
const STRIDE = 3

export type ShortcutPath = { course: string; fromCheckpoint: number; toCheckpoint: number; fromS: number; toS: number; length: number; /** 본선과 벌어지는 곳. 여기까지는 어디서 옮겨 타도 입구로 들어온 것이다. */ clearFrom: number; /** 점프대 끝과 착지대 시작. */ takeoffS: number; landS: number; /** 틈을 건너지 못하면 돌아오는 자리. */ retry: [x: number, z: number]; points: [x: number, z: number, half: number][] }

const round = (value: number) => Math.round(value * 100) / 100

/** 서버에 넘길 지름길 중심선. 지름길 곡선 계산을 서버에 또 만들지 않으려고 결과만 저장한다. */
export function shortcutPaths(): ShortcutPath[] {
  const courses = [{ course: ONLINE_COURSES[0].id, data: DEFAULT_TRACK }, ...TIME_ATTACK_TRACKS.map(data => ({ course: data.id, data }))]
  const retryPoint = (track: Track, route: TrackShortcut): [number, number] => {
    const { x, z } = track.respawnAt(track.nearest(route.samples[0].x, route.samples[0].z, route.id))
    return [round(x), round(z)]
  }
  return courses.flatMap(({ course, data }) => { const track = new Track(data); return track.shortcuts.map(route => ({
    course, fromCheckpoint: route.fromCheckpoint, toCheckpoint: route.toCheckpoint, fromS: round(route.fromS), toS: round(route.toS), length: round(route.length), clearFrom: round(route.clearFrom), takeoffS: round(route.jump?.takeoffS ?? 0), landS: round(route.jump?.landS ?? 0), retry: retryPoint(track, route),
    points: route.samples.filter((_, i) => i % STRIDE === 0 || i === route.samples.length - 1).map(({ x, z, half }): [number, number, number] => [round(x), round(z), round(half ?? route.width / 2)]),
  })) })
}
