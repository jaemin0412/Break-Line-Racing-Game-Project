import { afterEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../src/engine/input'

type KeyEventName = 'keydown' | 'keyup'
type KeyHandler = (event: KeyboardEvent) => void

function makeInput() {
  const handlers = new Map<string, KeyHandler>()
  let gamepadValue = 0
  let now = 0
  const fakeWindow = {
    addEventListener: (type: string, listener: EventListener) => handlers.set(type, listener as KeyHandler),
    removeEventListener: (type: string) => handlers.delete(type),
  }
  vi.stubGlobal('window', fakeWindow as unknown as Window)
  vi.stubGlobal('navigator', {
    getGamepads: () => gamepadValue === 0 ? [] : [{
      connected: true,
      axes: [0, 0],
      buttons: Array.from({ length: 7 }, (_, index) => ({ pressed: index === 6 && gamepadValue >= 0.5, value: index === 6 ? gamepadValue : 0 })),
    }],
  })
  const input = new Input(() => now)
  const key = (type: KeyEventName, code: string, repeat = false, ctrlKey = false) => {
    const event = { code, repeat, ctrlKey, target: null, preventDefault: vi.fn() } as unknown as KeyboardEvent
    handlers.get(type)?.(event)
    return event
  }
  return {
    input, key,
    setGamepad: (value: number) => { gamepadValue = value },
    advanceTime: (milliseconds: number) => { now += milliseconds },
    blur: () => handlers.get('blur')?.({} as KeyboardEvent),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('keyboard controls', () => {
  it('maps A/left arrow left and D/right arrow right', () => {
    const { input, key } = makeInput()
    key('keydown', 'ArrowUp')
    key('keydown', 'ArrowLeft')
    input.update()

    expect(input.move.y).toBeCloseTo(Math.SQRT1_2)
    expect(input.move.x).toBeCloseTo(-Math.SQRT1_2)

    key('keyup', 'ArrowUp')
    key('keyup', 'ArrowLeft')
    key('keydown', 'ArrowDown')
    key('keydown', 'ArrowRight')
    input.update()
    expect(input.move.y).toBeCloseTo(-Math.SQRT1_2)
    expect(input.move.x).toBeCloseTo(Math.SQRT1_2)

    key('keyup', 'ArrowDown')
    key('keyup', 'ArrowRight')
    key('keydown', 'KeyA')
    input.update()
    expect(input.move.x).toBe(-1)
    key('keyup', 'KeyA')
    key('keydown', 'KeyD')
    input.update()
    expect(input.move.x).toBe(1)
  })

  it('uses Shift to drift and Ctrl to activate boost', () => {
    const { input, key } = makeInput()
    key('keydown', 'ShiftLeft')
    input.update()
    expect(input.held('handbrake')).toBe(true)
    expect(input.held('boost')).toBe(false)

    key('keyup', 'ShiftLeft')
    key('keydown', 'ControlLeft')
    input.update()
    expect(input.held('handbrake')).toBe(false)
    expect(input.held('boost')).toBe(true)
  })

  it('주행 중에만 Ctrl 조합 단축키를 막고 가속과 부스터를 함께 받는다', () => {
    const { input, key } = makeInput()
    key('keydown', 'ControlLeft')
    expect(key('keydown', 'KeyS', false, true).preventDefault).not.toHaveBeenCalled()
    key('keyup', 'KeyS')
    input.driving = true
    for (const code of ['KeyW', 'KeyD', 'KeyR']) expect(key('keydown', code, false, true).preventDefault, code).toHaveBeenCalled()
    key('keyup', 'KeyD')
    input.update()
    expect(input.held('boost')).toBe(true)
    expect(input.move.y).toBe(1)
  })

  it('blocks repeated Space keydowns so a focused HUD button is not clicked', () => {
    const { key } = makeInput()
    expect(key('keydown', 'Space', true).preventDefault).toHaveBeenCalled()
  })

  it('ramps keyboard drift strength while Shift is held, then resets on release', () => {
    const { input, key, advanceTime } = makeInput()
    key('keydown', 'ShiftLeft')
    advanceTime(40)
    input.update()
    const light = input.handbrakeStrength
    advanceTime(200)
    input.update()
    expect(light).toBeGreaterThan(0)
    expect(light).toBeLessThan(0.1)
    expect(input.handbrakeStrength).toBeGreaterThan(0.5)
    advanceTime(200)
    input.update()
    expect(input.handbrakeStrength).toBeCloseTo(1)

    key('keyup', 'ShiftLeft')
    input.update()
    expect(input.handbrakeStrength).toBe(0)
  })

  it('resets keyboard drift pressure when the window loses focus', () => {
    const { input, key, advanceTime, blur } = makeInput()
    key('keydown', 'ShiftLeft')
    advanceTime(80)
    input.update()
    expect(input.handbrakeStrength).toBeGreaterThan(0)

    blur()
    input.update()
    expect(input.held('handbrake')).toBe(false)
    expect(input.handbrakeStrength).toBe(0)
  })

  it('reads analog gamepad left-trigger pressure directly', () => {
    const { input, setGamepad } = makeInput()
    setGamepad(0.32)
    input.update()
    expect(input.handbrakeStrength).toBeCloseTo(0.32)
    expect(input.held('handbrake')).toBe(true)
  })
})
