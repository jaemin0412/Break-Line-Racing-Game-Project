import { describe, expect, it } from 'vitest'
import { Ui } from '../src/ui/ui'

describe('미니맵 방향', () => {
  it('+Z로 달릴 때 화면 오른쪽(-X)이 지도에서도 오른쪽이다', () => {
    const map = (Ui.prototype as unknown as { mapCoordinate(x: number, z: number): [number, number] }).mapCoordinate
    const view = { miniMapBounds: { cx: 0, cz: 0, size: 100 } }
    const [x, y] = map.call(view, 0, 0)
    expect(map.call(view, -10, 0)[0]).toBeGreaterThan(x)
    expect(map.call(view, 0, 10)[1]).toBeLessThan(y)
  })
})
