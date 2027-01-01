// 바탕화면 아이콘이 실행하는 파일. 필요할 때만 빌드하고, 게임 서버 하나로 화면, 회원 API, 온라인 대전을 함께 연다.
// 게임 창을 모두 닫으면 서버도 꺼진다(server/authoritative_server.mjs의 /local/session).
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { browserCommand } from './browser.mjs'
import { loadingPage } from './loadingPage.mjs'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const home = join(root, '.desktop')
const app = join(home, 'app')
const logFile = join(home, 'launcher.log')
// pnpm dev와 같은 주소여야 브라우저에 저장된 기록, 고스트, 설정이 그대로 이어진다.
const host = '127.0.0.1'
const port = Number(process.env.BREAKLINE_PORT ?? 3000)
const url = `http://${host}:${port}/`

mkdirSync(home, { recursive: true })

/** 이미 떠 있는 게임(아이콘으로 켠 것이나 pnpm dev)이면 'game', 다른 프로그램이면 'other', 비어 있으면 'free'. */
async function probe() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    return (await response.text()).includes('<title>브레이크라인') ? 'game' : 'other'
  } catch (error) {
    return error.cause?.code === 'ECONNREFUSED' ? 'free' : 'other'
  }
}

function openGame(target = url) {
  if (process.env.BREAKLINE_NO_BROWSER) return
  const [command, args] = browserCommand(target)
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  child.on('error', error => console.error('브라우저를 열지 못했습니다:', error.message))
  child.unref()
}

function run(command, args, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, CI: 'true' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => process.stdout.write(data))
    child.on('error', fail)
    child.on('close', code => code === 0 ? done() : fail(new Error(`${basename(command)} 종료 코드 ${code}`)))
  })
}

function fingerprint(paths) {
  const hash = createHash('sha1')
  const visit = path => {
    const info = statSync(path, { throwIfNoEntry: false })
    if (!info) return
    if (info.isDirectory()) { for (const name of readdirSync(path).sort()) visit(join(path, name)) }
    else hash.update(`${path}|${info.size}|${info.mtimeMs}\n`)
  }
  for (const path of paths) visit(join(root, path))
  return hash.digest('hex')
}

/** 지난번과 달라진 것만 다시 한다. 표시 파일은 성공한 뒤에 쓰므로 중간에 꺼져도 다음에 다시 한다. */
function step(name, paths, ready, work) {
  const stamp = join(home, `${name}.stamp`)
  const current = fingerprint(paths)
  if (ready() && existsSync(stamp) && readFileSync(stamp, 'utf8') === current) return null
  return async () => {
    rmSync(stamp, { force: true })
    await work()
    writeFileSync(stamp, current)
  }
}

const install = step('install', ['package.json', 'pnpm-lock.yaml', 'server/package.json', 'server/pnpm-lock.yaml'],
  () => existsSync(join(root, 'node_modules/vite')) && existsSync(join(root, 'server/node_modules/ws')),
  async () => {
    await run('pnpm install --frozen-lockfile', [], { shell: true })
    await run('pnpm --dir server install --frozen-lockfile', [], { shell: true })
  })

const build = step('build', ['index.html', 'src', 'public', 'shared', 'vite.config.ts', 'pnpm-lock.yaml', 'scripts/manus-tuning', 'scripts/desktop'],
  () => existsSync(join(app, 'index.html')),
  async () => {
    await run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', app, '--emptyOutDir', '--logLevel', 'warn'])
    const bootstrapFile = join(app, 'multiplayer/bootstrap.json')
    const bootstrap = JSON.parse(readFileSync(bootstrapFile, 'utf8'))
    writeFileSync(bootstrapFile, JSON.stringify({ ...bootstrap, signalingUrl: `ws://${host}:${port}/ws` }))
    // 창이 열려 있는 동안 서버와 연결을 유지한다. 모든 창이 닫히면 서버가 스스로 꺼진다.
    const indexFile = join(app, 'index.html')
    writeFileSync(indexFile, readFileSync(indexFile, 'utf8').replace('</head>', "<script>new EventSource('/local/session')</script></head>"))
  })

/** 준비하는 동안 보여 줄 화면을 연다. 오류를 전달하고 나면 스스로 꺼져서 아이콘을 다시 누를 수 있다. */
async function openLoading(listenPort) {
  const status = { state: 'working', message: '' }
  const server = createServer((request, response) => {
    if (request.url === '/launch-status') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close' })
      response.end(JSON.stringify(status))
      if (status.state === 'error') setTimeout(() => process.exit(1), 1000)
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' })
    response.end(loadingPage)
  })
  await new Promise((done, fail) => server.once('error', fail).listen(listenPort, host, done))
  openGame(`http://${host}:${server.address().port}/`)
  return {
    say(message) { status.message = message },
    fail(message) {
      Object.assign(status, { state: 'error', message })
      // 창이 이미 닫혀 아무도 묻지 않아도 남아 있지 않게 한다.
      setTimeout(() => process.exit(1), 60_000)
    },
    close: () => new Promise(done => { server.close(done); server.closeAllConnections() }),
  }
}

async function main() {
  const state = await probe()
  if (state === 'game') { openGame(); return }

  // 창 없이 실행되므로 출력은 파일로 남긴다.
  const log = createWriteStream(logFile)
  process.stdout.write = process.stderr.write = chunk => log.write(chunk)

  if (state === 'other') {
    const page = await openLoading(0)
    page.fail(`다른 프로그램이 ${port}번 포트를 쓰고 있어 게임을 켤 수 없습니다.\n그 프로그램을 끄고 아이콘을 다시 눌러 주세요.`)
    return
  }

  let page = null
  try {
    if (install || build) {
      page = await openLoading(port)
      if (install) { page.say('필요한 파일을 설치하고 있습니다'); await install() }
      if (build) { page.say('새 버전을 준비하고 있습니다'); await build() }
    }
  } catch (error) {
    console.error(error)
    if (page) page.fail(`게임을 준비하지 못했습니다.\n자세한 내용: ${logFile}`)
    // 거의 동시에 두 번 눌러 다른 쪽이 먼저 열었다면 그 창이 이어서 진행한다.
    return
  }
  await page?.close()

  Object.assign(process.env, { HOST: host, PORT: String(port), STATIC_ROOT: app, LOCAL_SESSION: '1' })
  await import(pathToFileURL(join(root, 'server/authoritative_server.mjs')).href)
  if (!page) {
    for (let attempt = 0; attempt < 50 && await probe() !== 'game'; attempt++) await new Promise(done => setTimeout(done, 100))
    openGame()
  }
}

await main()
