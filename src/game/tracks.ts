import bonusTrackJson from '../../shared/bonus-tracks.json'
import { Track, type TrackData } from './track'

export type TrackDifficulty = 1 | 2 | 3 | 4 | 5
export type TimeAttackTrack = TrackData & { difficulty: TrackDifficulty }

const bonusTracks = bonusTrackJson as unknown as TimeAttackTrack[]

/** Five offline circuits in ascending star difficulty. Online racing still uses DEFAULT_TRACK. */
export const TIME_ATTACK_TRACKS: readonly TimeAttackTrack[] = [...bonusTracks].sort((a, b) => a.difficulty - b.difficulty)

export function getTimeAttackTrack(id: string): TimeAttackTrack {
  return TIME_ATTACK_TRACKS.find(track => track.id === id) ?? TIME_ATTACK_TRACKS[0]
}

/** Doubles the existing per-course top speed while preserving its length-based scaling. */
export function timeAttackMaxSpeed(track: TimeAttackTrack): number {
  const length = new Track(track).length
  const previousSpeed = Math.round(Math.min(26, Math.max(14, (length / 60) * 1.15)) * 10) / 10
  return previousSpeed * 2
}
