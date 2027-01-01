import { checkpointsForShortcut } from './progression'
import { GUARDRAIL_OFFSET, type Track, type TrackNearest } from './track'

/** 체크포인트는 중심에서 이 거리 안을 지나면 통과다. */
const CHECKPOINT_REACH = 14
/** 한 걸음에 나아갈 수 있는 거리의 여유(m). 이보다 멀리 건너뛰면 이어서 달린 것이 아니다. */
const STEP_REACH = 25

/** 출발선에서부터의 거리(m). 지름길 위에서는 입구에서 출구까지 나아간 비율만큼 본선 위를 나아간 것으로 본다. */
export function raceDistance(track: Track, near: Pick<TrackNearest, 'pathId' | 'pathS'>): number {
  const route = track.shortcuts.find(shortcut => shortcut.id === near.pathId)
  return route ? route.fromS + near.pathS / route.length * (route.toS - route.fromS) : near.pathS
}

/**
 * 차가 지금 본선과 지름길 중 어디를 달리는지, 지름길을 지났는지 따라가며 통과한 체크포인트를 센다.
 * 서버의 `Room.followShortcut`, `verifyRun`과 같은 규칙이다.
 */
export class ShortcutRun {
  /** 달리고 있는 지름길. 본선이면 null. */
  active: string | null = null
  private s = 0

  reset(): void {
    this.active = null
    this.s = 0
  }

  /** 매 걸음 부른다. 마지막 체크포인트가 `cp`일 때 방금 통과한 체크포인트를 차례로 준다. 지름길을 지나면 건너뛴 것까지 준다. */
  update(track: Track, x: number, z: number, cp: number): number[] {
    const surface = track.nearest(x, z, this.active ?? track.id)
    const route = track.shortcuts.find(shortcut => shortcut.id === surface.pathId)
    if (!route) this.s = 0
    else {
      if (this.active !== route.id) this.s = 0
      // 입구부터 이어서 달린 거리만 센다. 두 길이 벌어지기 전이면 어디서 옮겨 타도 입구로 들어온 것이다.
      if (surface.pathS <= Math.max(this.s, route.clearFrom) + STEP_REACH) this.s = Math.max(this.s, surface.pathS)
    }
    this.active = route?.id ?? null
    if (route && this.s > Math.max(route.length * 0.6, route.jump?.landS ?? 0)) {
      // 갈림목과 겹친 체크포인트를 본선에서 이미 지났을 수 있으므로 남은 것만 준다.
      const skipped = checkpointsForShortcut(route.fromCheckpoint, route.toCheckpoint, track.checkpoints)
      const done = (cp - route.fromCheckpoint + track.checkpoints) % track.checkpoints
      if (done < skipped.length) return skipped.slice(done)
    }
    // 지름길 옆을 지나는 본선 체크포인트는 세지 않는다. 두 길이 겹치는 곳에서는 센다.
    if (route && track.distanceToMain(x, z) > track.halfWidth + GUARDRAIL_OFFSET) return []
    const next = (cp + 1) % track.checkpoints
    return track.distanceToCheckpoint(x, z, next) > CHECKPOINT_REACH ? [] : [next]
  }
}

/** 자세만 아는 차(온라인 상대, 리플레이)가 점프 지름길의 틈에서 떨어진 깊이. 부스터 없이 틈에 들어서면 떨어진다. */
export class GapFall {
  drop = 0
  private speed = 0
  private falling: boolean | null = null

  update(track: Track, near: TrackNearest, boosting: boolean, seconds: number): number {
    const route = track.gapAt(near)
    if (!route) {
      this.drop = this.speed = 0
      this.falling = null
      return 0
    }
    this.falling ??= !boosting
    if (!this.falling) return 0
    this.speed += 26 * seconds
    this.drop = Math.min(route.samples[near.index].lift ?? 0, this.drop + this.speed * seconds)
    return this.drop
  }
}
