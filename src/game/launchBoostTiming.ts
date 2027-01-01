/**
 * 출발 부스터. 출발 신호에 맞춰 가속을 새로 눌러야 걸린다. 미리 눌러 두고 있으면 걸리지 않고, 떼었다가
 * 맞춰 다시 누르면 된다. 타임어택과 온라인 카운트다운이 같은 규칙을 쓴다.
 */
export const LAUNCH_EARLY_MS = 300
export const LAUNCH_LATE_MS = 350
/** 온라인에서는 카운트다운이 끝나고 서버의 출발 신호가 조금 늦게 온다. */
const SIGNAL_DELAY_MS = 400

export class LaunchBoostTiming {
  private armed = false
  private buffered = false
  private graceMs = 0
  private held = true

  arm(): void {
    this.armed = true
    this.buffered = false
    this.graceMs = 0
    // 카운트다운 전부터 누르고 있던 것은 새로 누른 것이 아니다.
    this.held = true
  }

  /** 이번에 새로 눌렀는지. */
  private press(throttle: boolean): boolean {
    const fresh = throttle && !this.held
    this.held = throttle
    return fresh
  }

  /** 카운트다운 동안 매 스텝 부른다. 출발 직전에 새로 누른 것을 기억한다. */
  observe(throttle: boolean, remainingMs: number): void {
    if (!this.armed || this.graceMs > 0) return
    if (this.press(throttle)) this.buffered = remainingMs <= LAUNCH_EARLY_MS && remainingMs >= -SIGNAL_DELAY_MS
  }

  /** Called once when the countdown reaches GO. Returns true if a buffered press should fire now. */
  begin(): boolean {
    if (!this.armed) return false
    if (this.buffered) {
      this.clear()
      return true
    }
    this.graceMs = LAUNCH_LATE_MS
    return false
  }

  /** 출발한 뒤 잠깐 동안 새로 누른 것도 받아 준다. */
  advance(throttle: boolean, elapsedMs: number): boolean {
    if (!this.armed || this.graceMs <= 0) return false
    const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0
    if (this.press(throttle)) {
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
