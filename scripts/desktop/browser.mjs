import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'

// PATH에 System32가 없는 환경에서도 되도록 전체 경로를 쓴다.
const windows = process.env.SystemRoot ?? 'C:\\Windows'
// 주소창 없는 앱 창(--app)을 지원하는 브라우저.
const APP_MODE = new Set(['chrome.exe', 'msedge.exe', 'brave.exe', 'whale.exe', 'vivaldi.exe'])

/** reg query 결과에서 값만 꺼낸다. 없으면 빈 문자열. */
function registry(key, name) {
  try {
    const output = execFileSync(join(windows, 'System32/reg.exe'), ['query', key, ...(name ? ['/v', name] : ['/ve'])], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    return output.match(/REG_(?:EXPAND_)?SZ\s+(.+)/)?.[1].trim() ?? ''
  } catch { return '' }
}

/** 브라우저 실행 명령(`"C:\...\chrome.exe" --single-argument %1`)에서 exe 경로만 꺼낸다. */
export function executableOf(command) {
  return command.match(/^"([^"]+\.exe)"/i)?.[1] ?? command.match(/^(\S+\.exe)/i)?.[1] ?? ''
}

/** 기본 브라우저를 그대로 쓴다. 다른 브라우저로 열면 저장된 기록과 로그인이 보이지 않는다. */
export function commandFor(executable, url) {
  if (APP_MODE.has(basename(executable.replaceAll('\\', '/')).toLowerCase())) return [executable, [`--app=${url}`]]
  return ['explorer.exe', [url]]
}

export function browserCommand(url) {
  if (process.platform === 'darwin') return ['open', [url]]
  if (process.platform !== 'win32') return ['xdg-open', [url]]
  const progId = registry('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', 'ProgId')
  return commandFor(progId ? executableOf(registry(`HKCR\\${progId}\\shell\\open\\command`)) : '', url)
}
