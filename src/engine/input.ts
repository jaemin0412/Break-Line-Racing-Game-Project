/**
 * Unified input: keyboard and gamepad feed one action state. Gameplay reads `move` and
 * `held()/consume()`; it never checks raw keys.
 *
 * Call `endFrame()` once per rendered frame after gameplay consumed edge-triggered presses.
 */
export type Action = 'handbrake' | 'boost' | 'reset' | 'pause' | 'guide' | 'fullscreen' | 'confirm' | 'back'
export type InputMethod = 'keyboard' | 'gamepad' | 'touch'

const KEY_BINDINGS: Record<Action, string[]> = {
  handbrake: ['ShiftLeft', 'ShiftRight'],
  // Ctrl+W는 일반 창에서 막을 수 없다. 닫기 전 확인 창(main.ts)과 전체 화면 키 잠금(fullscreen.ts)으로 대비한다.
  boost: ['ControlLeft', 'ControlRight'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  guide: ['KeyH'],
  fullscreen: ['KeyF'],
  confirm: ['Enter', 'NumpadEnter'],
  // Menus handle Escape/Backspace themselves via DOM keydown; `back` is the gamepad B button.
  back: [],
}
const MOVE_KEYS = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] }
// Standard gamepad mapping: A=0, B=1, X=2, Y=3, LB=4, RB=5, RT=7, Back=8, Start=9, L3=10.
const PAD_BINDINGS: Record<Action, number[]> = { handbrake: [0, 2, 6], boost: [5], reset: [3], pause: [9], guide: [8], fullscreen: [], confirm: [0], back: [1] }
const DRIFT_RAMP_MS = 400
const smoothstep = (value: number): number => {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

export class Input {
  /** Movement intent in [-1, 1]: x = steer right, y = throttle forward / brake back. */
  readonly move = { x: 0, y: 0 }
  method: InputMethod = 'keyboard'
  /** 주행 중이면 Ctrl+S, Ctrl+D, Ctrl+R 같은 브라우저 단축키를 막는다. */
  driving = false
  /** Continuous drift pressure: keyboard ramps with hold time; gamepad reads LT pressure. */
  handbrakeStrength = 0

  /** B is a visual brake-light override only; it does not alter driving or braking physics. */
  get brakeLightOverride(): boolean {
    return this.keys.has('KeyB')
  }

  private keys = new Set<string>()
  private held_ = new Set<Action>()
  private pressed_ = new Set<Action>()
  private padPrev = new Set<Action>()
  private driftKeyStartedAt: number | null = null
  private listeners: Array<() => void> = []

  constructor(private readonly now: () => number = () => performance.now()) {
    const on = <K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void) => {
      target.addEventListener(type, fn as EventListener)
      this.listeners.push(() => target.removeEventListener(type, fn as EventListener))
    }
    on(window, 'keydown', e => {
      // Keep the page from scrolling, but never block typing in text fields (room code).
      // 반복 입력도 막아야 Space를 누르고 있을 때 포커스된 HUD 버튼이 눌리지 않는다.
      const typing = (e.target as HTMLElement | null)?.matches?.('input, textarea')
      if (!typing && (e.code === 'Space' || e.code.startsWith('Arrow') || (this.driving && e.ctrlKey))) e.preventDefault()
      if (e.repeat) return
      this.keys.add(e.code)
      if (KEY_BINDINGS.handbrake.includes(e.code) && this.driftKeyStartedAt === null) this.driftKeyStartedAt = this.now()
      this.method = 'keyboard'
      for (const [action, codes] of Object.entries(KEY_BINDINGS) as [Action, string[]][]) {
        if (codes.includes(e.code)) this.pressed_.add(action)
      }
    })
    on(window, 'keyup', e => {
      this.keys.delete(e.code)
      if (!KEY_BINDINGS.handbrake.some(code => this.keys.has(code))) this.driftKeyStartedAt = null
    })
    on(window, 'blur', () => {
      this.keys.clear()
      this.driftKeyStartedAt = null
    })
  }

  /** Sample continuous sources. Call once per rendered frame before gameplay reads input. */
  update(): void {
    const k = (codes: string[]) => codes.some(code => this.keys.has(code))
    let x = (k(MOVE_KEYS.right) ? 1 : 0) - (k(MOVE_KEYS.left) ? 1 : 0)
    let y = (k(MOVE_KEYS.up) ? 1 : 0) - (k(MOVE_KEYS.down) ? 1 : 0)
    const handbrakeKey = k(KEY_BINDINGS.handbrake)
    const heldMilliseconds = this.driftKeyStartedAt === null ? 0 : Math.max(0, this.now() - this.driftKeyStartedAt)
    const keyboardDriftStrength = handbrakeKey ? smoothstep(heldMilliseconds / DRIFT_RAMP_MS) : 0
    let gamepadDriftStrength = 0
    this.held_.clear()
    for (const [action, codes] of Object.entries(KEY_BINDINGS) as [Action, string[]][]) {
      if (k(codes)) this.held_.add(action)
    }
    const pad = navigator.getGamepads?.().find(p => p && p.connected)
    if (pad) {
      const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : v)
      const lx = dead(pad.axes[0] ?? 0)
      const ly = dead(pad.axes[1] ?? 0)
      const padActive = lx !== 0 || ly !== 0 || pad.buttons.some(b => b.pressed) || (pad.buttons[6]?.value ?? 0) > 0.04
      if (padActive) this.method = 'gamepad'
      if (lx !== 0) x = lx
      // Left stick forward (negative axis) is throttle; back is brake.
      if (ly !== 0) y = -ly
      const now = new Set<Action>()
      for (const [action, buttons] of Object.entries(PAD_BINDINGS) as [Action, number[]][]) {
        if (action === 'handbrake') {
          const faceButton = buttons.some(i => i !== 6 && pad.buttons[i]?.pressed)
          const trigger = Math.max(0, Math.min(1, pad.buttons[6]?.value ?? 0))
          gamepadDriftStrength = Math.max(faceButton ? 1 : 0, trigger)
          if (gamepadDriftStrength > 0.04) now.add(action)
          continue
        }
        if (buttons.some(i => pad.buttons[i]?.pressed)) now.add(action)
      }
      for (const action of now) {
        this.held_.add(action)
        if (!this.padPrev.has(action)) this.pressed_.add(action)
      }
      this.padPrev = now
    }
    this.handbrakeStrength = Math.max(keyboardDriftStrength, gamepadDriftStrength)
    const len = Math.hypot(x, y)
    this.move.x = len > 1 ? x / len : x
    this.move.y = len > 1 ? y / len : y
  }

  held(action: Action): boolean {
    return this.held_.has(action)
  }

  /** True once per physical press. */
  pressed(action: Action): boolean {
    return this.pressed_.has(action)
  }

  /**
   * Read and clear a press. Use this inside fixed simulation steps: several steps can run in one
   * rendered frame, and a press must trigger exactly one action.
   */
  consume(action: Action): boolean {
    return this.pressed_.delete(action)
  }

  endFrame(): void {
    this.pressed_.clear()
  }

  dispose(): void {
    for (const off of this.listeners) off()
    this.listeners = []
  }
}
