import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ko from '../src/i18n/ko.json'
import { DICTIONARY_KEYS, I18n } from '../src/engine/i18n'

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8')

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: { lang: '' } })
})

describe('dictionary', () => {
  it('has only non-empty Korean strings', () => {
    expect(DICTIONARY_KEYS.length).toBeGreaterThan(30)
    for (const key of DICTIONARY_KEYS) {
      const value = (ko as Record<string, string>)[key]
      expect(value.trim().length, key).toBeGreaterThan(0)
      expect(value, key).not.toContain('undefined')
      expect(value, key).not.toContain('TODO')
    }
  })

  it('covers every key the UI and the game reference', () => {
    const sources = ['src/ui/ui.ts', 'src/ui/accountPanel.ts', 'src/ui/garagePanel.ts', 'src/ui/memberPanel.ts', 'src/ui/privacyPanel.ts', 'src/ui/rankingPanel.ts', 'src/ui/coursePanel.ts', 'src/ui/replayPanel.ts', 'src/ui/touchControls.ts', 'src/main.ts', 'src/game/game.ts'].map(read).join('\n')
    const referenced = new Set<string>()
    for (const match of sources.matchAll(/data-i18n(?:-label|-placeholder)?="([^"]+)"/g)) referenced.add(match[1])
    for (const match of sources.matchAll(/\bt\('([^']+)'/g)) referenced.add(match[1])
    const missing = [...referenced].filter(key => !key.includes('${') && !(key in ko))
    expect(missing).toEqual([])
  })
})

describe('lookup', () => {
  it('fixes the document language to Korean', () => {
    const i18n = new I18n()
    expect(i18n.locale).toBe('ko')
    expect(document.documentElement.lang).toBe('ko')
  })

  it('interpolates placeholders and leaves unknown ones visible', () => {
    const i18n = new I18n()
    expect(i18n.t('hud.room', { room: 'ABC123' })).toContain('ABC123')
    expect(i18n.t('hud.lap', { lap: 2, laps: 3 })).toContain('2')
    expect(i18n.t('hud.lap', { lap: 2, laps: 3 })).toBe('LAP 2/3')
    expect(i18n.t('hud.room', {})).toContain('{room}')
  })

  it('renders the key itself when a translation is missing', () => {
    const i18n = new I18n()
    expect(i18n.t('nope.missing')).toBe('nope.missing')
  })

  it('notifies listeners and unsubscribes', () => {
    const i18n = new I18n()
    const listener = vi.fn()
    const off = i18n.onChange(listener)
    i18n.refresh()
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    i18n.refresh()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
