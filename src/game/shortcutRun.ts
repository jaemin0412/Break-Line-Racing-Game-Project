import type { Track, TrackNearest, TrackShortcut } from './track'

/** 지름길 끝에서 이만큼 남으면 지나온 것으로 본다. 체크포인트 통과 거리와 같다. */
const EXIT_REACH = 14

/** 출발선에서부터의 거리(m). 지름길 위에서는 입구에서 출구까지 나아간 비율만큼 본선 위를 나아간 것으로 본다. */
export function raceDistance(track: Track, near: Pick<TrackNearest, 'pathId' | 'pathS'>): number {
  const route = track.shortcuts.find(shortcut => shortcut.id === near.pathId)
  return route ? route.fromS + near.pathS / route.length * (route.toS - route.fromS) : near.pathS
}

/** 차가 지금 본선과 지름길 중 어디를 달리는지, 지름길을 끝까지 지났는지 따라간다. 서버의 `Room.followShortcut`과 같은 규칙이다. */
export class ShortcutRun {
  /** 달리고 있는 지름길. 본선이면 null. */
  active: string | null = null
  private s = 0

  reset(): void {
    this.active = null
    this.s = 0
  }

  /** 매 걸음 부른다. 체크포인트 `cp`에서 들어간 지름길을 방금 지났으면 그 지름길을 돌려준다. */
  update(track: Track, x: number, z: number, cp: number): TrackShortcut | null {
    const surface = track.nearest(x, z, this.active ?? track.id)
    const route = track.shortcuts.find(shortcut => shortcut.id === surface.pathId)
    const previous = this.active
    this.active = route?.id ?? null
    if (route) {
      if (previous !== route.id) this.s = 0
      // 입구부터 이어서 달린 거리만 센다. 출구로 거꾸로 들어오면 올라가지 않는다.
      if (surface.pathS <= this.s + 25) this.s = Math.max(this.s, surface.pathS)
      return route.fromCheckpoint === cp && this.s >= route.length - EXIT_REACH ? route : null
    }
    // 합류 구간에서 끝까지 가지 않고 본선으로 넘어와도 지름길을 지나온 것으로 본다.
    const left = track.shortcuts.find(shortcut => shortcut.id === previous && shortcut.fromCheckpoint === cp && this.s > shortcut.length * 0.6) ?? null
    this.s = 0
    return left
  }
}
