import type { Track, TrackNearest } from './track'

/** 점프대에서 떠오른 차에 걸리는 중력(m/s²)과, 떠오르는 속도의 상한(m/s). 부스터를 켜도 너무 멀리 날지 않게 한다. */
const GRAVITY = 32
const MAX_LAUNCH = 7.2
/** 이보다 느리면(m/s) 떠오르지 않고 점프대를 타고 내려간다. */
const MIN_SPEED = 16

/**
 * 본선 점프대에서 떠오른 차의 높이. 길의 모양과 속도만으로 정해지므로,
 * 내 차와 AI, 자세만 아는 온라인 상대와 리플레이가 모두 같은 규칙으로 난다.
 */
export class Airtime {
  /** 노면에서 떠 있는 높이(m). */
  height = 0
  /** 떠 있는 동안 위로 향한 속도(m/s). */
  rise = 0
  flying = false
  private y = 0
  private lastS = Infinity

  reset(): void {
    Object.assign(this, { height: 0, rise: 0, flying: false, lastS: Infinity })
  }

  /** `along`은 길을 따라 나아가는 속도. 이번 걸음에 내려앉았으면 true. */
  update(track: Track, near: Pick<TrackNearest, 'pathId' | 'pathS' | 'y'>, along: number, seconds: number): boolean {
    const from = this.lastS
    this.lastS = near.pathS
    if (near.pathId !== track.id) {
      const landed = this.flying
      this.reset()
      return landed
    }
    if (!this.flying) {
      const jump = along < MIN_SPEED ? undefined : track.jumps.find(({ lipS }) => from <= lipS && near.pathS > lipS && near.pathS - from < 12)
      if (!jump) return false
      this.flying = true
      this.rise = Math.min(MAX_LAUNCH, Math.max(0, jump.grade * along))
      this.y = jump.y
    }
    this.rise -= GRAVITY * seconds
    this.y += this.rise * seconds
    this.height = Math.max(0, this.y - near.y)
    if (this.height > 0 || this.rise > 0) return false
    this.flying = false
    return true
  }
}
