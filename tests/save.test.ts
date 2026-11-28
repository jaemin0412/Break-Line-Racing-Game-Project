import { describe, expect, it } from 'vitest'
import { SAVE_KEY, SaveStore, defaultSave, parseSave } from '../src/engine/save'

describe('save data', () => {
  it('starts from the defaults when nothing is stored', () => {
    expect(parseSave(null)).toEqual(defaultSave())
    expect(defaultSave()).toMatchObject({ version: 1, quality: 'high', muted: false, reducedMotion: false })
    expect('locale' in defaultSave()).toBe(false)
  })

  it('falls back on corrupt or foreign data instead of throwing', () => {
    expect(parseSave('{')).toEqual(defaultSave())
    expect(parseSave('[]')).toEqual(defaultSave())
    expect(parseSave('"text"')).toEqual(defaultSave())
    expect(parseSave(JSON.stringify({ version: 2, quality: 'low' }))).toEqual(defaultSave())
  })

  it('clamps volumes and drops unknown values', () => {
    const parsed = parseSave(JSON.stringify({
      version: 1, musicVolume: 4, sfxVolume: -2, muted: 'yes', quality: 'ultra', reducedMotion: true, locale: 'en',
    }))
    expect(parsed.musicVolume).toBe(1)
    expect(parsed.sfxVolume).toBe(0)
    expect(parsed.muted).toBe(false)
    expect(parsed.quality).toBe('high')
    expect(parsed.reducedMotion).toBe(true)
    expect('locale' in parsed).toBe(false)
  })

  it('keeps valid values across a reload', () => {
    const storage = new Map<string, string>()
    const store = new SaveStore({ getItem: key => storage.get(key) ?? null, setItem: (key, value) => void storage.set(key, value) })
    store.update({ musicVolume: 0.25, quality: 'low', muted: true })
    expect(storage.has(SAVE_KEY)).toBe(true)
    const reloaded = new SaveStore({ getItem: key => storage.get(key) ?? null, setItem: () => {} })
    expect(reloaded.data).toMatchObject({ musicVolume: 0.25, quality: 'low', muted: true })
  })

  it('survives storage that throws', () => {
    const store = new SaveStore({ getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(store.data).toEqual(defaultSave())
    expect(() => store.update({ sfxVolume: 0.1 })).not.toThrow()
    expect(store.data.sfxVolume).toBe(0.1)
  })
})
