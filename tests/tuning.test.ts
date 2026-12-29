import { afterEach, describe, expect, it } from 'vitest'
import { CONFIG, DEFAULT_CONFIG } from '../src/game/config'
import { tuning } from '../src/game/tuning'

const defaults = Object.fromEntries(tuning.controls.map(control => [control.id, control.default]))

afterEach(() => tuning.apply(defaults))

describe('presentation tuning', () => {
  it('exposes only live cosmetic controls, because the server owns the rules', () => {
    expect(tuning.controls.length).toBeGreaterThan(2)
    expect(new Set(tuning.controls.map(control => control.id)).size).toBe(tuning.controls.length)
    for (const control of tuning.controls as readonly { applyMode: string; integrity: string; category: string }[]) {
      expect(control.applyMode).toBe('LIVE')
      expect(control.integrity).toBe('COSMETIC')
    }
    expect(tuning.controls.map(control => control.id)).toContain('camera.fov')
  })

  it('applies a valid patch to the live config and reports it', () => {
    tuning.apply({ 'camera.fov': 70, 'camera.height': 8 })
    expect(CONFIG.camera.fov).toBe(70)
    expect(CONFIG.camera.height).toBe(8)
    const state = tuning.read()
    expect(state.active['camera.fov']).toBe(70)
    expect(state.requested['camera.fov']).toBe(70)
  })

  it('validates the whole patch before committing anything', () => {
    const before = CONFIG.camera.fov
    expect(() => tuning.apply({ 'camera.fov': 70, 'camera.height': 999 })).toThrow()
    expect(CONFIG.camera.fov).toBe(before)
    expect(() => tuning.apply({ 'camera.fov': 999 })).toThrow()
    expect(() => tuning.apply({ 'camera.unknown': 1 })).toThrow()
    expect(() => tuning.apply({ 'camera.fov': 70.5 })).toThrow()
    expect(() => tuning.apply(null)).toThrow()
  })

  it('restores the source defaults on reset', () => {
    tuning.apply({ 'camera.fov': 70 })
    tuning.apply(defaults)
    expect(CONFIG.camera.fov).toBe(DEFAULT_CONFIG.camera.fov)
  })
})
