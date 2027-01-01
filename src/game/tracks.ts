import bonusTrackJson from '../../shared/bonus-tracks.json'
import { DEFAULT_TRACK, Track, type TrackData } from './track'

export type TrackDifficulty = 1 | 2 | 3 | 4 | 5
export type TimeAttackTrack = TrackData & { difficulty: TrackDifficulty }

const bonusTracks = bonusTrackJson as unknown as TimeAttackTrack[]

/** Five offline circuits in ascending star difficulty. Online racing still uses DEFAULT_TRACK. */
export const TIME_ATTACK_TRACKS: readonly TimeAttackTrack[] = [...bonusTracks].sort((a, b) => a.difficulty - b.difficulty)

/** 온라인에서 방장이 고르는 코스. id는 서버 `COURSES`와 같아야 한다. */
export const ONLINE_COURSES: readonly { id: string; name: string }[] = [{ id: 'harbor-sprint', name: DEFAULT_TRACK.name }, ...TIME_ATTACK_TRACKS]

export function getTimeAttackTrack(id: string): TimeAttackTrack {
  return TIME_ATTACK_TRACKS.find(track => track.id === id) ?? TIME_ATTACK_TRACKS[0]
}

/** Doubles the existing per-course top speed while preserving its length-based scaling. */
export function timeAttackMaxSpeed(track: TimeAttackTrack): number {
  const length = new Track(track).length
  const previousSpeed = Math.round(Math.min(26, Math.max(14, (length / 60) * 1.15)) * 10) / 10
  return previousSpeed * 2
}
