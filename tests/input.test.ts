import { afterEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../src/engine/input'

type KeyEventName = 'keydown' | 'keyup'
type KeyHandler = (event: KeyboardEvent) => void

function makeInput() {
  const handlers = new Map<string, KeyHandler>()
  let pad: { axes: [number, number]; buttons: Partial<Record<number, number>> } | null = null
  let now = 0
  const fakeWindow = {
    addEventListener: (type: string, listener: EventListener) => handlers.set(type, listener as KeyHandler),
    removeEventListener: (type: string) => handlers.delete(type),
  }
  vi.stubGlobal('window', fakeWindow as unknown as Window)
  vi.stubGlobal('navigator', {
    getGamepads: () => pad === null ? [] : [{
      connected: true,
      axes: pad.axes,
      buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: (pad!.buttons[index] ?? 0) >= 0.5, value: pad!.buttons[index] ?? 0 })),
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
    setGamepad: (axes: [number, number], buttons: Partial<Record<number, number>> = {}) => { pad = { axes, buttons } },
    advanceTime: (milliseconds: number) => { now += milliseconds },
    blur: () => handlers.get('blur')?.({} as KeyboardEvent),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('keyboard controls', () => {
  it('maps A/left arrow left and D/right arrow right without weakening throttle or steering', () => {
    const { input, key } = makeInput()
    key('keydown', 'ArrowUp')
    key('keydown', 'ArrowLeft')
    input.update()

    expect(input.move.y).toBe(1)
    expect(input.move.x).toBe(-1)

    key('keyup', 'ArrowUp')
    key('keyup', 'ArrowLeft')
    key('keydown', 'ArrowDown')
    key('keydown', 'ArrowRight')
    input.update()
    expect(input.move.y).toBe(-1)
    expect(input.move.x).toBe(1)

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
    advanceTime(400)
    input.update()
    expect(light).toBeGreaterThan(0.2)
    expect(light).toBeLessThan(0.35)
    expect(input.handbrakeStrength).toBeGreaterThan(0.5)
    expect(input.handbrakeStrength).toBeLessThan(0.7)
    advanceTime(600)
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

  it('게임패드 오른쪽 트리거는 가속, 왼쪽 트리거는 브레이크다', () => {
    const { input, setGamepad } = makeInput()
    input.driving = true
    setGamepad([0.7, 0.7], { 7: 0.6 })
    input.update()
    expect(input.move.y).toBeCloseTo(0.6)
    expect(input.move.x).toBeCloseTo(0.7)
    setGamepad([0, 0], { 6: 1 })
    input.update()
    expect(input.move.y).toBe(-1)
    expect(input.held('handbrake')).toBe(false)
    // 트리거를 쓰는 사람이 꺾다가 스틱을 아래로 기울여도 브레이크가 걸리지 않는다.
    setGamepad([0.7, 0.7])
    input.update()
    expect(input.move.y).toBe(0)
  })

  it('스틱만 쓰면 대각선에서도 가속과 조향이 끝까지 간다', () => {
    const { input, setGamepad } = makeInput()
    setGamepad([Math.SQRT1_2, -Math.SQRT1_2])
    input.update()
    expect(input.move.x).toBeCloseTo(1)
    expect(input.move.y).toBeCloseTo(1)
  })

  it('게임패드 버튼을 누르고 있으면 드리프트가 점점 강해진다', () => {
    const { input, setGamepad, advanceTime } = makeInput()
    setGamepad([0, 0], { 0: 1 })
    input.update()
    expect(input.held('handbrake')).toBe(true)
    expect(input.handbrakeStrength).toBeCloseTo(0.25)
    advanceTime(1000)
    input.update()
    expect(input.handbrakeStrength).toBeCloseTo(1)
    setGamepad([0, 0])
    input.update()
    expect(input.handbrakeStrength).toBe(0)
  })
})

describe('터치 입력', () => {
  it('자동 가속은 브레이크를 밟는 동안 멈추고 조향, 드리프트와 함께 쓸 수 있다', () => {
    const { input } = makeInput()
    input.method = 'touch'
    input.autoThrottle = true
    Object.assign(input.touch, { steer: -0.5, drift: true })
    input.update()
    expect(input.move).toEqual({ x: -0.5, y: 1 })
    expect(input.held('handbrake')).toBe(true)
    input.touch.brake = true
    input.update()
    expect(input.move.y).toBe(-1)
    input.releaseTouch()
    input.autoThrottle = false
    input.update()
    expect(input.move).toEqual({ x: 0, y: 0 })
  })
})
