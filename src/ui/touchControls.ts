import type { Input, TouchState } from '../engine/input'

export const TOUCH_TEMPLATE = /* html */ `
<div class="touch-controls" aria-hidden="true">
  <div class="touch-steer"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><i class="touch-knob"></i><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
  <div class="touch-button touch-drift" data-touch="drift"><span data-i18n="touch.drift"></span></div>
  <div class="touch-button touch-brake" data-touch="brake"><span data-i18n="touch.brake"></span></div>
  <div class="touch-button touch-gas" data-touch="throttle"><span data-i18n="guide.accelerate"></span></div>
  <div class="touch-button touch-boost" data-touch="boost"><span data-i18n="guide.boost"></span><em data-slot="touch-slots"></em></div>
  <button class="touch-reset" type="button" data-action="reset-car" data-i18n-label="guide.reset"><svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.4-5.3M5 4v4.6h4.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
</div>
<div class="rotate-hint"><svg viewBox="0 0 48 48" aria-hidden="true"><rect x="15" y="5" width="18" height="32" rx="3.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M6 30c2 7 8 12 16 12m0 0-4-4m4 4-4 3.4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><b data-i18n="touch.rotate"></b></div>`

/** 손가락이 조향판 끝까지 가지 않아도 끝까지 꺾이는 비율. */
const STEER_REACH = 0.72
const STEER_DEAD = 0.06

/** 조향판 가운데에서 잰 손가락 위치(-1~1)를 조향 값으로 바꾼다. 가운데 근처는 살살 꺾인다. */
export function steerFromOffset(offset: number): number {
  const amount = Math.min(1, Math.max(0, (Math.abs(offset) / STEER_REACH - STEER_DEAD) / (1 - STEER_DEAD)))
  return Math.sign(offset) * amount ** 1.35
}

/** 화면 버튼. 손가락마다 따로 추적해 조향, 드리프트, 부스터를 동시에 누를 수 있다. */
export class TouchControls {
  private readonly pointers = new Map<number, (event: PointerEvent | null) => void>()

  constructor(root: HTMLElement, private readonly input: Input) {
    const pad = root.querySelector<HTMLElement>('.touch-steer')!
    const knob = root.querySelector<HTMLElement>('.touch-knob')!
    this.bind(pad, event => {
      if (!event) {
        input.touch.steer = 0
        knob.style.transform = ''
        return
      }
      const box = pad.getBoundingClientRect()
      const offset = Math.max(-1, Math.min(1, (event.clientX - (box.left + box.width / 2)) / (box.width / 2)))
      input.touch.steer = steerFromOffset(offset)
      knob.style.transform = `translateX(${offset * (box.width / 2 - 30)}px)`
    })
    for (const button of root.querySelectorAll<HTMLElement>('[data-touch]')) {
      const key = button.dataset.touch as Exclude<keyof TouchState, 'steer'>
      this.bind(button, event => {
        input.touch[key] = event !== null
        button.classList.toggle('is-held', event !== null)
      })
    }
    root.querySelector('.touch-controls')!.addEventListener('contextmenu', event => event.preventDefault())
  }

  private bind(element: HTMLElement, change: (event: PointerEvent | null) => void): void {
    element.addEventListener('pointerdown', event => {
      event.preventDefault()
      // 손가락이 버튼 밖으로 미끄러져도 떼기 전까지는 누른 것으로 본다.
      try { element.setPointerCapture(event.pointerId) } catch {}
      this.pointers.set(event.pointerId, change)
      change(event)
    })
    element.addEventListener('pointermove', event => { if (this.pointers.get(event.pointerId) === change) change(event) })
    const release = (event: PointerEvent) => {
      if (this.pointers.get(event.pointerId) !== change) return
      this.pointers.delete(event.pointerId)
      if (![...this.pointers.values()].includes(change)) change(null)
    }
    element.addEventListener('pointerup', release)
    element.addEventListener('pointercancel', release)
    element.addEventListener('lostpointercapture', release)
  }

  /** 메뉴를 여는 등 화면이 바뀌면 누르던 것을 모두 뗀다. */
  release(): void {
    for (const change of new Set(this.pointers.values())) change(null)
    this.pointers.clear()
    this.input.releaseTouch()
  }
}
