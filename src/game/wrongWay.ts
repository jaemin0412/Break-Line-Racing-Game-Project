/** Filters brief sideways slides and steering corrections from a sustained reverse-direction run. */
export class WrongWayDetector {
  private reverseSeconds = 0
  private recoverySeconds = 0
  active = false

  update(alongTrackSpeed: number, seconds: number): boolean {
    const dt = Math.min(0.05, Math.max(0, seconds))
    if (alongTrackSpeed < -4) {
      this.reverseSeconds += dt
      this.recoverySeconds = 0
      if (this.reverseSeconds >= 0.5 - 1e-9) this.active = true
      return this.active
    }

    this.reverseSeconds = 0
    if (this.active && alongTrackSpeed > -1.2) {
      this.recoverySeconds += dt
      if (this.recoverySeconds >= 0.35 - 1e-9) this.reset()
    } else {
      this.recoverySeconds = 0
    }
    return this.active
  }

  reset(): void {
    this.reverseSeconds = 0
    this.recoverySeconds = 0
    this.active = false
  }
}
