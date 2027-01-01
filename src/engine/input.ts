/**
 * Unified input: keyboard and gamepad feed one action state. Gameplay reads `move` and
 * `held()/consume()`; it never checks raw keys.
 *
 * Call `endFrame()` once per rendered frame after gameplay consumed edge-triggered presses.
 */
export type Action = 'handbrake' | 'boost' | 'reset' | 'pause' | 'camera' | 'lookBack' | 'guide' | 'fullscreen' | 'confirm' | 'back'
export type InputMethod = 'keyboard' | 'gamepad' | 'touch'
/** 화면 버튼의 상태. `steer`는 오른쪽이 +1이다. */
export type TouchState = { steer: number; throttle: boolean; brake: boolean; drift: boolean; boost: boolean }

const KEY_BINDINGS: Record<Action, string[]> = {
  handbrake: ['ShiftLeft', 'ShiftRight'],
  // Ctrl+W는 일반 창에서 막을 수 없다. 닫기 전 확인 창(main.ts)과 전체 화면 키 잠금(fullscreen.ts)으로 대비한다.
  boost: ['ControlLeft', 'ControlRight'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  camera: ['KeyV'],
  lookBack: ['KeyC'],
  guide: ['KeyH'],
  fullscreen: ['KeyF'],
  confirm: ['Enter', 'NumpadEnter'],
  // Menus handle Escape/Backspace themselves via DOM keydown; `back` is the gamepad B button.
  back: [],
}
const MOVE_KEYS = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] }
// Standard gamepad mapping: A=0, B=1, X=2, Y=3, LB=4, RB=5, LT=6, RT=7, Back=8, Start=9, L3=10, R3=11, 십자 위=12.
const PAD_BRAKE = 6
const PAD_THROTTLE = 7
const TRIGGER_DEAD_ZONE = 0.04
const PAD_BINDINGS: Record<Action, number[]> = { handbrake: [0, 2, 4], boost: [5], reset: [3], pause: [9], camera: [12], lookBack: [11], guide: [8], fullscreen: [], confirm: [0], back: [1] }
/** 누르자마자 걸리는 드리프트 세기와, 가장 세질 때까지 눌러야 하는 시간. */
const DRIFT_TAP_STRENGTH = 0.25
const DRIFT_RAMP_MS = 1200
const driftPressure = (heldMs: number): number => DRIFT_TAP_STRENGTH + (1 - DRIFT_TAP_STRENGTH) * Math.max(0, Math.min(1, heldMs / DRIFT_RAMP_MS))

export class Input {
  /** Movement intent in [-1, 1]: x = steer right, y = throttle forward / brake back. */
  readonly move = { x: 0, y: 0 }
  method: InputMethod = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches ? 'touch' : 'keyboard'
  /** `src/ui/touchControls.ts`가 손가락 위치를 여기에 쓴다. */
  readonly touch: TouchState = { steer: 0, throttle: false, brake: false, drift: false, boost: false }
  /** 터치로 달릴 때 브레이크를 밟지 않으면 저절로 가속한다. */
  autoThrottle = false
  /** 이번 프레임에 키, 패드 버튼, 화면 중 무엇이든 새로 눌렀는지. 연출을 건너뛸 때 쓴다. */
  anyPressed = false
  /** 이번 프레임에 화면을 새로 눌렀는지. */
  pointerPressed = false
  /** 주행 중이면 Ctrl+S, Ctrl+D, Ctrl+R 같은 브라우저 단축키를 막는다. */
  driving = false
  /** Continuous drift pressure: keys and pad buttons ramp with hold time. */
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
  private driftPadStartedAt: number | null = null
  private driftTouchStartedAt: number | null = null
  /** 트리거를 한 번이라도 쓴 패드는 왼쪽 스틱을 조향에만 쓴다. 꺾다가 스틱이 기울어 브레이크가 걸리는 일을 막는다. */
  private padTriggers = false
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
      this.anyPressed = true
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
    on(window, 'pointerdown', e => {
      this.anyPressed = this.pointerPressed = true
      if (e.pointerType === 'touch') this.method = 'touch'
      else if (this.method === 'touch') this.method = 'keyboard'
    })
    on(window, 'blur', () => {
      this.keys.clear()
      this.driftKeyStartedAt = null
      this.releaseTouch()
    })
  }

  /** Sample continuous sources. Call once per rendered frame before gameplay reads input. */
  update(): void {
    const k = (codes: string[]) => codes.some(code => this.keys.has(code))
    let x = (k(MOVE_KEYS.right) ? 1 : 0) - (k(MOVE_KEYS.left) ? 1 : 0)
    let y = (k(MOVE_KEYS.up) ? 1 : 0) - (k(MOVE_KEYS.down) ? 1 : 0)
    const handbrakeKey = k(KEY_BINDINGS.handbrake)
    const heldMilliseconds = this.driftKeyStartedAt === null ? 0 : Math.max(0, this.now() - this.driftKeyStartedAt)
    const keyboardDriftStrength = handbrakeKey ? driftPressure(heldMilliseconds) : 0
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
      const trigger = (index: number) => {
        const value = Math.max(0, Math.min(1, pad.buttons[index]?.value ?? 0))
        return value > TRIGGER_DEAD_ZONE ? value : 0
      }
      const drive = trigger(PAD_THROTTLE) - trigger(PAD_BRAKE)
      if (drive !== 0) this.padTriggers = true
      const padActive = lx !== 0 || ly !== 0 || pad.buttons.some(b => b.pressed) || trigger(PAD_BRAKE) > 0 || trigger(PAD_THROTTLE) > 0
      if (padActive) this.method = 'gamepad'
      // 스틱은 원 안에서만 움직여 대각선으로 끝까지 밀어도 각 축이 71%에 머문다. 정사각형으로 펴서 두 축을 모두 끝까지 쓴다.
      const spread = Math.hypot(lx, ly) / Math.max(Math.abs(lx), Math.abs(ly), 1e-6)
      if (lx !== 0) x = lx * (this.padTriggers ? 1 : spread)
      // Left stick forward (negative axis) is throttle; back is brake.
      if (drive !== 0) y = drive
      else if (ly !== 0 && (!this.padTriggers || !this.driving)) y = -ly * spread
      const now = new Set<Action>()
      for (const [action, buttons] of Object.entries(PAD_BINDINGS) as [Action, number[]][]) {
        if (buttons.some(i => pad.buttons[i]?.pressed)) now.add(action)
      }
      for (const action of now) {
        this.held_.add(action)
        if (!this.padPrev.has(action)) {
          this.pressed_.add(action)
          this.anyPressed = true
        }
      }
      this.padPrev = now
      if (!now.has('handbrake')) this.driftPadStartedAt = null
      else this.driftPadStartedAt ??= this.now()
      gamepadDriftStrength = this.driftPadStartedAt === null ? 0 : driftPressure(this.now() - this.driftPadStartedAt)
    }
    let touchDriftStrength = 0
    if (this.method === 'touch') {
      const { touch } = this
      if (touch.steer !== 0) x = touch.steer
      if (touch.brake) y = -1
      else if (touch.throttle || this.autoThrottle) y = 1
      if (touch.boost) this.held_.add('boost')
      if (touch.drift) this.held_.add('handbrake')
      this.driftTouchStartedAt = touch.drift ? this.driftTouchStartedAt ?? this.now() : null
      if (this.driftTouchStartedAt !== null) touchDriftStrength = driftPressure(this.now() - this.driftTouchStartedAt)
    }
    this.handbrakeStrength = Math.max(keyboardDriftStrength, gamepadDriftStrength, touchDriftStrength)
    // 가속과 조향은 서로 다른 조작이므로 함께 눌러도 줄이지 않는다.
    this.move.x = Math.max(-1, Math.min(1, x))
    this.move.y = Math.max(-1, Math.min(1, y))
  }

  held(action: Action): boolean {
    return this.held_.has(action)
  }

  /** 화면 버튼처럼 키가 아닌 곳에서 동작을 한 번 누른다. */
  press(action: Action): void {
    this.pressed_.add(action)
  }

  releaseTouch(): void {
    Object.assign(this.touch, { steer: 0, throttle: false, brake: false, drift: false, boost: false })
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
    this.anyPressed = this.pointerPressed = false
  }

  dispose(): void {
    for (const off of this.listeners) off()
    this.listeners = []
  }
}
