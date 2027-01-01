import { describe, expect, it } from 'vitest'
import ko from '../src/i18n/ko.json'
import { PAINT_PRESETS, isPaint, readPaints, writePaints } from '../src/game/paint'

describe('vehicle paint', () => {
  it('restores saved colours and drops values it cannot use', () => {
    let saved = ''
    writePaints({ bike: '#2376ff' }, { setItem: (_key, value) => { saved = value } })
    expect(readPaints({ getItem: () => saved })).toEqual({ bike: '#2376ff' })
    expect(readPaints({ getItem: () => '{"car":"red","tank":"#000000","atv":"#16181c"}' })).toEqual({ atv: '#16181c' })
    expect(readPaints({ getItem: () => '{broken' })).toEqual({})
  })

  it('offers valid, distinct and named presets', () => {
    expect(new Set(PAINT_PRESETS.map(item => item.color)).size).toBe(PAINT_PRESETS.length)
    for (const { id, color } of PAINT_PRESETS) {
      expect(isPaint(color)).toBe(true)
      expect(ko).toHaveProperty([`paint.${id}`])
    }
  })
})
