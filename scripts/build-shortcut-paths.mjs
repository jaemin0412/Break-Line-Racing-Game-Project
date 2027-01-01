/**
 * 서버가 타임어택 기록을 검사할 때 쓰는 지름길 중심선을 shared/shortcut-paths.json으로 만든다.
 * 코스나 지름길을 바꿨으면 build-tracks.mjs 다음에 실행한다. 오래된 파일은 tests/records.test.ts가 알려 준다.
 */
import { writeFileSync } from 'node:fs'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { shortcutPaths } = await vite.ssrLoadModule('/src/game/shortcutPaths.ts')
  writeFileSync(new URL('../shared/shortcut-paths.json', import.meta.url), `${JSON.stringify(shortcutPaths(), null, 0).replaceAll('},{', '},\n{')}\n`)
} finally {
  await vite.close()
}
