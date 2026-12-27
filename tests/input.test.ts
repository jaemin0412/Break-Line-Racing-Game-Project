import { afterEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../src/engine/input'

type KeyEventName = 'keydown' | 'keyup'
type KeyHandler = (event: KeyboardEvent) => void

function makeInput() {
  const handlers = new Map<string, KeyHandler>()
  const fakeWindow = {
    addEventListener: (type: string, listener: EventListener) => handlers.set(type, listener as KeyHandler),
    removeEventListener: (type: string) => handlers.delete(type),
  }
  vi.stubGlobal('window', fakeWindow as unknown as Window)
  vi.stubGlobal('navigator', { getGamepads: () => [] })
  const input = new Input()
  const key = (type: KeyEventName, code: string) => {
    const event = { code, repeat: false, target: null, preventDefault: vi.fn() } as unknown as KeyboardEvent
    handlers.get(type)?.(event)
  }
  return { input, key }
}

afterEach(() => vi.unstubAllGlobals())

describe('keyboard controls', () => {
  it('steers toward the pressed arrow and keeps the existing WASD mapping', () => {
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
    key('keydown', 'KeyD')
    input.update()
    expect(input.move.x).toBe(-1)
  })

  it('uses Shift to drift and Ctrl to activate boost', () => {
    const { input, key } = makeInput()
    key('keydown', 'ShiftLeft')
    input.update()
    expect(input.held('handbrake')).toBe(true)
    expect(input.held('boost')).toBe(false)

    key('keyup', 'ShiftLeft')
    key('keydown', 'ControlRight')
    input.update()
    expect(input.held('handbrake')).toBe(false)
    expect(input.held('boost')).toBe(true)
  })
})
