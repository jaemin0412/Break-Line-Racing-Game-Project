import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const root = resolve('dist')
if (!existsSync(resolve(root, 'index.html'))) throw new Error('time-attack smoke: run `pnpm build` first')
const mime = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2',
}
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
  const candidate = resolve(root, `.${pathname}`)
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    response.writeHead(400).end('Bad path')
    return
  }
  let file = candidate
  try {
    if (statSync(file).isDirectory()) file = resolve(file, 'index.html')
  } catch {
    file = resolve(root, 'index.html')
  }
  if (!existsSync(file)) {
    response.writeHead(404).end('Not found')
    return
  }
  if (pathname === '/multiplayer/bootstrap.json') {
    response.writeHead(200, { 'content-type': mime['.json'], 'cache-control': 'no-store' }).end(JSON.stringify({ version: 1, build: 'brakeline-v2', signalingUrl: '' }))
    return
  }
  response.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' })
  response.end(readFileSync(file))
})

let browser
try {
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const { port } = server.address()
  const origin = `http://127.0.0.1:${port}`
  browser = await chromium.launch({ args: ['--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  const sockets = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', socket => sockets.push(socket.url()))
  await page.goto(origin)
  await page.waitForSelector('.screen-title.is-active', { timeout: 30_000 })
  const gamepadBefore = await page.locator('.track-select').inputValue()
  await page.evaluate(`(() => {
    const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) }
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] })
    window.__smokeGamepad = pad
    document.querySelector('.track-select').focus()
  })()`)
  await page.evaluate('window.__smokeGamepad.axes[0] = 1')
  await page.waitForFunction(`document.querySelector('.track-select').value !== ${JSON.stringify(gamepadBefore)}`, null, { timeout: 3000 })
  await page.evaluate('window.__smokeGamepad.axes[0] = 0')
  await page.waitForTimeout(260)
  await page.evaluate('window.__smokeGamepad.axes[0] = -1')
  await page.waitForFunction(`document.querySelector('.track-select').value === ${JSON.stringify(gamepadBefore)}`, null, { timeout: 3000 })
  await page.evaluate('window.__smokeGamepad.axes[0] = 0')
  await page.waitForTimeout(260)
  await page.selectOption('.track-select', 'sunset-coast')
  await page.click('[data-action="time-attack"]')
  await page.waitForFunction("window.__game?.game?.mode === 'time-attack'")
  await page.waitForFunction("window.__game?.game?.phaseSeconds() === 0", null, { timeout: 6_000 })
  const shortcut = await page.evaluate(`(() => {
    const track = window.__game.game.track
    const branch = track.shortcuts[0]
    const middle = branch.samples[Math.floor(branch.samples.length / 2)]
    const nearest = track.nearest(middle.x, middle.z)
    const span = (branch.toCheckpoint - branch.fromCheckpoint + track.checkpoints) % track.checkpoints
    return {
      count: track.shortcuts.length,
      id: branch.id,
      pathId: nearest.pathId,
      distance: nearest.distance,
      span,
      ratio: branch.length / (track.length / track.checkpoints * span),
      width: branch.width,
      mainWidth: track.width,
    }
  })()`)
  if (shortcut.count !== 1 || shortcut.pathId !== shortcut.id || shortcut.distance > 0.5
    || shortcut.span < 2 || shortcut.span > 3 || shortcut.ratio >= 0.8 || shortcut.width >= shortcut.mainWidth) {
    throw new Error(`time-attack shortcut was not loaded as a driveable path: ${JSON.stringify(shortcut)}`)
  }
  const branchProgress = await page.evaluate(`(() => {
    const { game } = window.__game
    const route = game.track.shortcuts[0]
    const middle = route.samples[Math.floor(route.samples.length / 2)]
    game.progress = { lap: 0, cp: route.fromCheckpoint }
    game.activeTimeAttackShortcut = null
    game.own.x = middle.x
    game.own.z = middle.z
    game.updateTimeAttackProgress()
    const cpAfterEntering = game.progress.cp
    const exit = game.track.checkpoint(route.toCheckpoint)
    game.own.x = exit.x
    game.own.z = exit.z
    game.updateTimeAttackProgress()
    return { from: route.fromCheckpoint, to: route.toCheckpoint, cpAfterEntering, cpAtExit: game.progress.cp, lap: game.progress.lap }
  })()`)
  if (branchProgress.cpAfterEntering !== branchProgress.from || branchProgress.cpAtExit !== branchProgress.to || branchProgress.lap !== 0) {
    throw new Error(`shortcut did not credit skipped checkpoints at its exit: ${JSON.stringify(branchProgress)}`)
  }
  const start = await page.evaluate('({ x: window.__game.game.own.x, z: window.__game.game.own.z })')
  await page.keyboard.down('KeyW')
  await new Promise(resolveSleep => setTimeout(resolveSleep, 1300))
  await page.keyboard.up('KeyW')
  const result = await page.evaluate(`({
    x: window.__game.game.own.x,
    z: window.__game.game.own.z,
    speed: window.__game.game.speedKmh,
    mode: window.__game.game.mode,
    trackId: window.__game.game.track.id,
    connection: window.__game.connection.state,
    best: document.querySelector('[data-slot="best"]').textContent,
    hudMode: document.querySelector('.screen-hud').dataset.mode,
  })`)
  if (result.mode !== 'time-attack' || result.hudMode !== 'time-attack' || result.trackId !== 'sunset-coast') throw new Error(`solo mode or selected track did not enter: ${JSON.stringify(result)}`)
  if (result.connection !== 'stopped' || sockets.length !== 0) throw new Error(`time attack opened a network connection: ${JSON.stringify({ result, sockets })}`)
  if (result.speed < 10 || Math.hypot(result.x - start.x, result.z - start.z) < 3) throw new Error(`solo car did not drive: ${JSON.stringify({ start, result })}`)
  if (!result.best) throw new Error('time-attack best-lap HUD is missing')
  await page.evaluate(`(() => {
    const { game } = window.__game
    const point = game.track.pointAt(game.track.length * 0.08, 0)
    game.own.place(point.x, point.z, point.yaw)
    game.own.vx = Math.sin(point.yaw) * 15
    game.own.vz = Math.cos(point.yaw) * 15
  })()`)
  const yawBeforeRight = await page.evaluate('window.__game.game.own.yaw')
  await page.keyboard.down('ArrowRight')
  await new Promise(resolveSleep => setTimeout(resolveSleep, 350))
  await page.keyboard.up('ArrowRight')
  const yawAfterRight = await page.evaluate('window.__game.game.own.yaw')
  const rightTurn = Math.atan2(Math.sin(yawAfterRight - yawBeforeRight), Math.cos(yawAfterRight - yawBeforeRight))
  if (rightTurn >= -0.01) throw new Error(`ArrowRight did not turn toward the chase-camera screen-right: ${rightTurn}`)
  const yawBeforeLeft = await page.evaluate('window.__game.game.own.yaw')
  await page.keyboard.down('ArrowLeft')
  await new Promise(resolveSleep => setTimeout(resolveSleep, 350))
  await page.keyboard.up('ArrowLeft')
  const yawAfterLeft = await page.evaluate('window.__game.game.own.yaw')
  const leftTurn = Math.atan2(Math.sin(yawAfterLeft - yawBeforeLeft), Math.cos(yawAfterLeft - yawBeforeLeft))
  if (leftTurn <= 0.01) throw new Error(`ArrowLeft did not turn toward the chase-camera screen-left: ${leftTurn}`)
  const finish = await page.evaluate(`(() => {
    const { game, ui } = window.__game
    game.timeAttackElapsedMs = 0
    game.timeAttackLapStartedMs = 0
    game.progress = { lap: 0, cp: game.track.checkpoints - 1 }
    game.timeAttackStartCrossed = false
    let lapAfterOne = 0
    for (let i = 0; i <= game.track.checkpoints * 2; i += 1) {
      const next = (game.progress.cp + 1) % game.track.checkpoints
      const checkpoint = game.track.checkpoint(next)
      game.own.x = checkpoint.x
      game.own.z = checkpoint.z
      game.timeAttackElapsedMs += i === 0 ? 2000 : 5000
      game.updateTimeAttackProgress()
      if (i === game.track.checkpoints) lapAfterOne = game.lapNumber
    }
    return {
      screen: ui.screen,
      finished: game.timeAttackFinished,
      lap: game.lapNumber,
      lapAfterOne,
      total: document.querySelector('[data-slot="result-total"]').textContent,
      best: document.querySelector('[data-slot="result-best"]').textContent,
    }
  })()`)
  if (!finish.finished || finish.screen !== 'results' || finish.lap !== 2 || finish.lapAfterOne !== 2 || finish.total !== '2:02.00' || finish.best !== '1:00.00') {
    throw new Error(`two-lap finish/results failed: ${JSON.stringify(finish)}`)
  }
  await page.click('[data-action="retry"]')
  await page.waitForFunction("window.__game?.game?.timeAttackFinished === false && window.__game?.ui?.screen === 'hud'")
  const retryTrack = await page.evaluate('window.__game.game.track.id')
  if (retryTrack !== 'sunset-coast') throw new Error(`retry changed the selected track: ${retryTrack}`)
  if (errors.length) throw new Error(`browser errors: ${errors.join('\n')}`)
  console.log('time-attack smoke: OK — shortcut savings/skip progression, screen-direction steering, offline two-lap results and retry passed')
} finally {
  await browser?.close().catch(() => {})
  await new Promise(resolveClose => server.close(() => resolveClose()))
}
