// 바탕화면에 게임 아이콘을 만든다: pnpm shortcut
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') throw new Error('바탕화면 아이콘은 Windows에서만 만들 수 있습니다.')

const here = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('../..', import.meta.url))
const quote = value => `'${value.replaceAll("'", "''")}'`
// conhost --headless는 검은 콘솔 창 없이 node를 실행한다.
const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$path = Join-Path ([Environment]::GetFolderPath('Desktop')) '브레이크라인.lnk'
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\\conhost.exe'
$shortcut.Arguments = ${quote(`--headless "${process.execPath}" "${join(here, 'launch.mjs')}"`)}
$shortcut.WorkingDirectory = ${quote(root)}
$shortcut.IconLocation = ${quote(`${join(here, 'breakline.ico')},0`)}
$shortcut.Description = '브레이크라인 실행'
$shortcut.Save()
Write-Output "바탕화면에 아이콘을 만들었습니다: $path"
`
const result = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'inherit', windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
