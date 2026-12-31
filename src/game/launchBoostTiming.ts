/**
 * Buffers a launch-throttle press near GO so a one-frame timing miss does not lose the boost.
 * The same timing helper is used by time attack and the online countdown.
 */
export const LAUNCH_INPUT_BUFFER_MS = 1500
export const LAUNCH_START_GRACE_MS = 450

export class LaunchBoostTiming {
  private armed = false
  private buffered = false
  private graceMs = 0

  arm(): void {
    this.armed = true
    this.buffered = false
    this.graceMs = 0
  }

  /** Remember a throttle press in the final 1.5 seconds, plus small network-tick tolerance. */
  observe(throttle: boolean, remainingMs: number): void {
    if (!this.armed || !throttle || !Number.isFinite(remainingMs)) return
    if (remainingMs <= LAUNCH_INPUT_BUFFER_MS && remainingMs >= -150) this.buffered = true
  }

  /** Called once when the countdown reaches GO. Returns true if a buffered press should fire now. */
  begin(): boolean {
    if (!this.armed) return false
    if (this.buffered) {
      this.clear()
      return true
    }
    this.graceMs = LAUNCH_START_GRACE_MS
    return false
  }

  /** Accept an immediate post-GO press, then expire the buffer after a short grace period. */
  advance(throttle: boolean, elapsedMs: number): boolean {
    if (!this.armed || this.graceMs <= 0) return false
    const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0
    if (elapsed > this.graceMs) {
      this.clear()
      return false
    }
    if (this.buffered) {
      this.clear()
      return true
    }
    if (throttle) {
      this.clear()
      return true
    }
    this.graceMs -= elapsed
    if (this.graceMs <= 0) this.clear()
    return false
  }

  clear(): void {
    this.armed = false
    this.buffered = false
    this.graceMs = 0
  }
}
