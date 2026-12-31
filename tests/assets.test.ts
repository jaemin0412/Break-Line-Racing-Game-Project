import { describe, expect, it } from 'vitest'
import { assetUrl } from '../src/engine/assets'

describe('assetUrl', () => {
  it('루트와 하위 경로 배포에서 페이지 기준으로 주소를 만든다', () => {
    expect(assetUrl('models/a.glb', 'https://host.test/?room=ABCD#x')).toBe('https://host.test/models/a.glb')
    expect(assetUrl('models/a.glb', 'https://host.test/game/?room=ABCD')).toBe('https://host.test/game/models/a.glb')
    expect(assetUrl('audio/manifest.json', 'https://host.test/game/index.html')).toBe('https://host.test/game/audio/manifest.json')
  })

  it('미리보기 경로에서는 앱 루트를 기준으로 한다', () => {
    expect(assetUrl('models/a.glb', 'https://host.test/app/__manus__/game-preview/1/')).toBe('https://host.test/app/models/a.glb')
  })
})
