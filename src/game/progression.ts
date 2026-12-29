/** Checkpoints credited, in race order, after a shortcut joins its destination. */
export function checkpointsForShortcut(fromCheckpoint: number, toCheckpoint: number, checkpointCount: number): number[] {
  if (!Number.isInteger(checkpointCount) || checkpointCount < 2
    || !Number.isInteger(fromCheckpoint) || fromCheckpoint < 0 || fromCheckpoint >= checkpointCount
    || !Number.isInteger(toCheckpoint) || toCheckpoint < 0 || toCheckpoint >= checkpointCount
    || toCheckpoint === fromCheckpoint) return []

  const span = (toCheckpoint - fromCheckpoint + checkpointCount) % checkpointCount
  return Array.from({ length: span }, (_, index) => (fromCheckpoint + index + 1) % checkpointCount)
}
