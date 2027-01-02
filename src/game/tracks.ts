import bonusTrackJson from '../../shared/bonus-tracks.json'
import { DEFAULT_TRACK, Track, type TrackData } from './track'

export type TrackDifficulty = 1 | 2 | 3 | 4 | 5
export type TimeAttackTrack = TrackData & { difficulty: TrackDifficulty }

const bonusTracks = bonusTrackJson as unknown as TimeAttackTrack[]

/** 코스 선택 화면에서 보여 주는 테마의 차례. 이름은 `theme.*` 문구다. */
export const COURSE_THEMES = ['sunset-coast', 'forest-hollow', 'neon-jetty', 'harbor-tech-loop', 'canyon-switchback', 'glacier-crown', 'volcano-caldera'] as const

export const themeOf = (track: TrackData): string => track.theme ?? track.id
const themeOrder = (track: TrackData): number => COURSE_THEMES.indexOf(themeOf(track) as typeof COURSE_THEMES[number])

/** 테마끼리 모으고 그 안에서는 쉬운 코스부터 늘어놓는다. 온라인 기본 코스는 DEFAULT_TRACK이다. */
export const TIME_ATTACK_TRACKS: readonly TimeAttackTrack[] = [...bonusTracks].sort((a, b) => themeOrder(a) - themeOrder(b) || a.difficulty - b.difficulty)

/** 온라인에서 방장이 고르는 코스. id는 서버 `COURSES`와 같아야 한다. */
export const ONLINE_COURSES: readonly { id: string; name: string; theme: string }[] = [{ id: 'harbor-sprint', name: DEFAULT_TRACK.name, theme: themeOf(DEFAULT_TRACK) }, ...TIME_ATTACK_TRACKS.map(track => ({ id: track.id, name: track.name, theme: themeOf(track) }))]

export function getTimeAttackTrack(id: string): TimeAttackTrack {
  return TIME_ATTACK_TRACKS.find(track => track.id === id) ?? TIME_ATTACK_TRACKS[0]
}

/** Doubles the existing per-course top speed while preserving its length-based scaling. */
export function timeAttackMaxSpeed(track: TimeAttackTrack): number {
  const length = new Track(track).length
  const previousSpeed = Math.round(Math.min(26, Math.max(14, (length / 60) * 1.15)) * 10) / 10
  return previousSpeed * 2
}
