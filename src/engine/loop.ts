/**
 * Fixed-step simulation loop with interpolated rendering.
 *
 * Gameplay and physics advance in constant `stepSeconds` increments so behaviour is identical on
 * 30 Hz phones and 144 Hz monitors. Rendering happens once per animation frame and receives the
 * interpolation factor `alpha` (0..1) between the previous and current simulation state.
 */
export type LoopCallbacks = {
  /** 프레임당 한 번, 시뮬레이션 스텝보다 먼저 호출된다. 입력 샘플링에 쓴다. */
  begin?: () => void
  /** Advance simulation by exactly one fixed step. */
  step: (stepSeconds: number) => void
  /** Draw the current frame; `alpha` blends the last two simulation states. `frameSeconds` is wall time. */
  render: (alpha: number, frameSeconds: number) => void
}

export class GameLoop {
  readonly stepSeconds: number
  private accumulator = 0
  private last = 0
  private handle = 0
  private running = false
  /** Simulation is paused (menus); rendering continues so UI and backgrounds stay alive. */
  paused = false
  /** Bound catch-up work and visual deltas after a hidden tab or a stalled device. */
  private readonly maxFrameSeconds = 0.05

  constructor(private readonly callbacks: LoopCallbacks, stepHz = 60) {
    this.stepSeconds = 1 / stepHz
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.last = performance.now()
    const frame = (now: number) => {
      if (!this.running) return
      // Keep the loop alive if a callback throws. Scheduling first also lets a
      // callback's stop() cancel the successor without leaving a second loop.
      this.handle = requestAnimationFrame(frame)
      const frameSeconds = Math.min((now - this.last) / 1000, this.maxFrameSeconds)
      this.last = now
      try {
        this.callbacks.begin?.()
        if (!this.paused) {
          this.accumulator += frameSeconds
          while (this.accumulator >= this.stepSeconds) {
            this.callbacks.step(this.stepSeconds)
            this.accumulator -= this.stepSeconds
          }
        }
        this.callbacks.render(this.paused ? 1 : this.accumulator / this.stepSeconds, frameSeconds)
      } catch (error) {
        // Failed updates may have partially advanced gameplay. Do not replay
        // their accumulated time, and keep the original error observable.
        this.resetAccumulator()
        throw error
      }
    }
    this.handle = requestAnimationFrame(frame)
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.handle)
  }

  /** Drop pending simulation time, e.g. when resuming from pause so the world does not jump. */
  resetAccumulator(): void {
    this.accumulator = 0
    this.last = performance.now()
  }
}
