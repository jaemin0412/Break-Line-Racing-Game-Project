import bonusTrackJson from '../../shared/bonus-tracks.json'
import { DEFAULT_TRACK, Track, type TrackData } from './track'

export type TrackDifficulty = 1 | 2 | 3 | 4 | 5
export type TimeAttackTrack = TrackData & { difficulty: TrackDifficulty }

const harbor: TimeAttackTrack = { ...DEFAULT_TRACK, laps: 2, difficulty: 3 }
const bonusTracks = bonusTrackJson as TimeAttackTrack[]

/** Five offline circuits in ascending star difficulty. Online racing still uses DEFAULT_TRACK. */
export const TIME_ATTACK_TRACKS: readonly TimeAttackTrack[] = [
  ...bonusTracks.filter(track => track.difficulty < 3),
  harbor,
  ...bonusTracks.filter(track => track.difficulty > 3),
].sort((a, b) => a.difficulty - b.difficulty)

export function getTimeAttackTrack(id: string): TimeAttackTrack {
  return TIME_ATTACK_TRACKS.find(track => track.id === id) ?? TIME_ATTACK_TRACKS[0]
}

/** Doubles the existing per-course top speed while preserving its length-based scaling. */
export function timeAttackMaxSpeed(track: TimeAttackTrack): number {
  const length = new Track(track).length
  const previousSpeed = Math.round(Math.min(26, Math.max(14, (length / 60) * 1.15)) * 10) / 10
  return previousSpeed * 2
}
