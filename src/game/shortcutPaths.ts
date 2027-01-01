import { Track } from './track'
import { TIME_ATTACK_TRACKS } from './tracks'

/** 점 사이 간격(표본 수). 표본은 약 1m마다 있다. */
const STRIDE = 3

export type ShortcutPath = { course: string; fromCheckpoint: number; toCheckpoint: number; length: number; points: [x: number, z: number, half: number][] }

const round = (value: number) => Math.round(value * 100) / 100

/** 서버에 넘길 지름길 중심선. 지름길 곡선 계산을 서버에 또 만들지 않으려고 결과만 저장한다. */
export function shortcutPaths(): ShortcutPath[] {
  return TIME_ATTACK_TRACKS.flatMap(data => new Track(data).shortcuts.map(route => ({
    course: data.id, fromCheckpoint: route.fromCheckpoint, toCheckpoint: route.toCheckpoint, length: round(route.length),
    points: route.samples.filter((_, i) => i % STRIDE === 0 || i === route.samples.length - 1).map(({ x, z, half }): [number, number, number] => [round(x), round(z), round(half ?? route.width / 2)]),
  })))
}
