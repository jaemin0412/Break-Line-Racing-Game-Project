export type RaceProgress = { lap: number; cp: number }

/** 서버 진행이 이 시간 동안 멈춰 있으면 로컬 체크포인트가 심판에게 인정되지 않은 것으로 본다. */
export const PROGRESS_STALL_MS = 2500

/**
 * 로컬 진행은 지연을 숨기려고 먼저 올라가므로 서버보다 잠깐 앞서는 것은 정상이다.
 * 서버가 앞섰거나, 같은 체크포인트에서 랩만 다르거나, 서버가 오래 멈춰 있을 때만 서버 값을 따른다.
 */
export class ProgressReconciler {
  private serverIndex = -1
  private stalledSince = -1

  reset(): void {
    this.serverIndex = -1
    this.stalledSince = -1
  }

  /** 로컬 진행을 서버 값으로 바꿔야 하면 true. */
  shouldAdopt(local: RaceProgress, server: RaceProgress, checkpoints: number, nowMs: number): boolean {
    const localIndex = local.lap * checkpoints + local.cp
    const serverIndex = server.lap * checkpoints + server.cp
    const moved = serverIndex !== this.serverIndex
    this.serverIndex = serverIndex
    if (localIndex === serverIndex) {
      this.stalledSince = -1
      return false
    }
    if (moved || this.stalledSince < 0) this.stalledSince = nowMs
    if (serverIndex < localIndex && server.cp !== local.cp && nowMs - this.stalledSince < PROGRESS_STALL_MS) return false
    this.stalledSince = -1
    return true
  }
}

/** Checkpoints credited, in race order, after a shortcut joins its destination. */
export function checkpointsForShortcut(fromCheckpoint: number, toCheckpoint: number, checkpointCount: number): number[] {
  if (!Number.isInteger(checkpointCount) || checkpointCount < 2
    || !Number.isInteger(fromCheckpoint) || fromCheckpoint < 0 || fromCheckpoint >= checkpointCount
    || !Number.isInteger(toCheckpoint) || toCheckpoint < 0 || toCheckpoint >= checkpointCount
    || toCheckpoint === fromCheckpoint) return []

  const span = (toCheckpoint - fromCheckpoint + checkpointCount) % checkpointCount
  return Array.from({ length: span }, (_, index) => (fromCheckpoint + index + 1) % checkpointCount)
}
