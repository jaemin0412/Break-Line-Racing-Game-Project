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
  const titleRecordRows = await page.locator('.screen-title .track-record-list li').count()
  if (titleRecordRows !== 5) throw new Error(`title screen did not list all five course records: ${titleRecordRows}`)
  await page.click('[data-action="time-attack"]')
  await page.waitForSelector('.screen-course.is-active')
  await page.evaluate(`(() => {
    const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) }
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] })
    window.__smokeGamepad = pad
  })()`)
  const gamepadNavigation = await page.evaluate(`(() => {
    const selected = () => document.querySelector('.course-card[aria-pressed="true"]').dataset.course
    const before = selected()
    window.__smokeGamepad.axes[0] = 1
    window.__game.input.update()
    window.__game.ui.frame(0.24)
    const right = selected()
    window.__smokeGamepad.axes[0] = 0
    window.__game.input.update()
    window.__game.ui.frame(0.24)
    window.__smokeGamepad.axes[0] = -1
    window.__game.input.update()
    window.__game.ui.frame(0.24)
    const left = selected()
    window.__smokeGamepad.axes[0] = 0
    window.__game.input.update()
    return { before, right, left }
  })()`)
  if (gamepadNavigation.right === gamepadNavigation.before || gamepadNavigation.left !== gamepadNavigation.before) {
    throw new Error(`gamepad track navigation failed: ${JSON.stringify(gamepadNavigation)}`)
  }
  await page.click('.course-card[data-course="sunset-coast"]')
  await page.click('[data-action="course-start"]')
  await page.waitForFunction("window.__game?.game?.mode === 'time-attack'")
  const intro = await page.evaluate('({ scene: window.__game.game.cinematic, countdown: window.__game.game.phaseSeconds() })')
  if (intro.scene !== 'intro' || intro.countdown !== 3) throw new Error(`course intro did not play before the countdown: ${JSON.stringify(intro)}`)
  await page.keyboard.press('Space')
  await page.waitForFunction('window.__game.game.cinematic === null')
  const startGrid = await page.evaluate(`(() => {
    const game = window.__game.game
    const line = game.track.checkpoint(0)
    const nearest = game.track.nearest(game.own.x, game.own.z)
    return { distance: Math.hypot(game.own.x - line.x, game.own.z - line.z), lateral: nearest.lateral }
  })()`)
  if (startGrid.distance < 2.5 || startGrid.distance > 7.5 || Math.abs(startGrid.lateral) > 0.75) {
    throw new Error(`time-attack car did not start immediately before the start line: ${JSON.stringify(startGrid)}`)
  }
  await page.waitForFunction("window.__game?.game?.phaseSeconds() === 0", null, { timeout: 30_000 })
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
    || shortcut.span < 2 || shortcut.span > 4 || shortcut.ratio >= 0.8 || shortcut.width >= shortcut.mainWidth) {
    throw new Error(`time-attack shortcut was not loaded as a driveable path: ${JSON.stringify(shortcut)}`)
  }
  const branchProgress = await page.evaluate(`(() => {
    const { game } = window.__game
    const route = game.track.shortcuts[0]
    const original = { x: game.own.x, z: game.own.z, yaw: game.own.yaw, progress: { ...game.progress } }
    const middle = route.samples[Math.floor(route.samples.length / 2)]
    game.progress = { lap: 0, cp: route.fromCheckpoint }
    game.activeTimeAttackShortcut = null
    // 입구부터 이어서 달려야 인정되므로 표본을 차례로 밟는다.
    for (const sample of route.samples) {
      if (sample.s > middle.s) break
      game.own.x = sample.x
      game.own.z = sample.z
      game.updateTimeAttackProgress()
    }
    const cpAfterEntering = game.progress.cp
    for (const sample of route.samples) {
      if (sample.s <= middle.s) continue
      game.own.x = sample.x
      game.own.z = sample.z
      game.updateTimeAttackProgress()
    }
    const result = { from: route.fromCheckpoint, to: route.toCheckpoint, cpAfterEntering, cpAtExit: game.progress.cp, lap: game.progress.lap }
    game.own.place(original.x, original.z, original.yaw)
    game.progress = original.progress
    game.activeTimeAttackShortcut = null
    return result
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
    yaw: window.__game.game.own.yaw,
    forward: window.__game.game.own.forward,
    lateral: window.__game.game.own.lateral,
    input: { ...window.__game.input.move },
    nearest: window.__game.game.track.nearest(window.__game.game.own.x, window.__game.game.own.z, window.__game.game.track.id),
    minimap: (() => {
      window.__game.ui.frame(0.016)
      return {
        tracks: document.querySelectorAll('.minimap-track').length,
        shortcuts: document.querySelectorAll('.minimap-shortcut').length,
        finish: document.querySelector('.minimap-finish')?.getAttribute('d') ?? '',
        rect: (() => {
          const { x, y, width, height } = document.querySelector('.hud-minimap').getBoundingClientRect()
          return { x, y, width, height }
        })(),
      }
    })(),
    speed: window.__game.game.speedKmh,
    mode: window.__game.game.mode,
    trackId: window.__game.game.track.id,
    connection: window.__game.connection.state,
    best: document.querySelector('[data-slot="best"]').textContent,
    hudMode: document.querySelector('.screen-hud').dataset.mode,
  })`)
  if (result.mode !== 'time-attack' || result.hudMode !== 'time-attack' || result.trackId !== 'sunset-coast') throw new Error(`solo mode or selected track did not enter: ${JSON.stringify(result)}`)
  if (result.connection !== 'stopped' || sockets.length !== 0) throw new Error(`time attack opened a network connection: ${JSON.stringify({ result, sockets })}`)
  if (result.speed < 10 || Math.hypot(result.x - start.x, result.z - start.z) < 0.5) throw new Error(`solo car did not drive: ${JSON.stringify({ start, result })}`)
  if (result.minimap.tracks !== 1 || result.minimap.shortcuts !== 1 || !result.minimap.finish || result.minimap.rect.width < 80 || result.minimap.rect.height < 60) {
    throw new Error(`active HUD minimap did not render the course, shortcut and finish marker: ${JSON.stringify(result.minimap)}`)
  }
  if (!result.best) throw new Error('time-attack best-total HUD is missing')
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
    game.progress = { lap: 0, cp: game.track.checkpoints - 1 }
    game.timeAttackStartCrossed = false
    let lapAfterOne = 0
    let clockAfterOne = 0
    for (let i = 0; i <= game.track.checkpoints * 3; i += 1) {
      const next = (game.progress.cp + 1) % game.track.checkpoints
      const checkpoint = game.track.checkpoint(next)
      game.own.x = checkpoint.x
      game.own.z = checkpoint.z
      game.timeAttackElapsedMs += i === 0 ? 2000 : 5000
      game.updateTimeAttackProgress()
      if (i === game.track.checkpoints) {
        lapAfterOne = game.lapNumber
        clockAfterOne = game.raceTimeMs
      }
    }
    const scene = game.cinematic
    game.finishSeconds = 2
    game.skipCinematic()
    return {
      scene,
      screen: ui.screen,
      finished: game.timeAttackFinished,
      lap: game.lapNumber,
      lapAfterOne,
      clockAfterOne,
      total: document.querySelector('[data-slot="result-total"]').textContent,
      best: document.querySelector('[data-slot="result-best"]').textContent,
      storedTotal: localStorage.getItem('brakeline.timeAttack.' + game.track.id + '.3lap.v2.bestTotalMs'),
    }
  })()`)
  await page.waitForFunction("document.querySelector('[data-slot=lap]').textContent === 'LAP 3/3' && document.querySelector('[data-slot=time]').textContent === '3:02.00'")
  const finishDisplay = await page.evaluate(`(() => ({
    lapLabel: document.querySelector('[data-slot="lap"]').textContent,
    hudTime: document.querySelector('[data-slot="time"]').textContent,
    hudLaps: [...document.querySelectorAll('.hud-laps b')].map(item => item.textContent).join(' '),
    resultLaps: [...document.querySelectorAll('.result-laps b')].map(item => item.textContent).join(' '),
    titleRows: [...document.querySelectorAll('.screen-title .track-record-list li')].map(row => ({ track: row.dataset.trackId, time: row.querySelector('b').textContent })),
    resultRows: [...document.querySelectorAll('.result-record-list li')].map(row => ({ track: row.dataset.trackId, time: row.querySelector('b').textContent, current: row.classList.contains('is-current') })),
  }))()`)
  if (finish.scene !== 'finish' || !finish.finished || finish.screen !== 'results' || finish.lap !== 3 || finish.lapAfterOne !== 2
    || finish.clockAfterOne !== 62_000 || finish.total !== '3:02.00' || finish.best !== '3:02.00'
    || finishDisplay.lapLabel !== 'LAP 3/3' || finishDisplay.hudTime !== '3:02.00' || finish.storedTotal !== '182000'
    || finishDisplay.hudLaps !== '1:02.00 1:00.00 1:00.00' || finishDisplay.resultLaps !== finishDisplay.hudLaps
    || finishDisplay.titleRows.length !== 5 || finishDisplay.resultRows.length !== 5
    || finishDisplay.titleRows.find(row => row.track === 'sunset-coast')?.time !== '3:02.00'
    || finishDisplay.resultRows.find(row => row.track === 'sunset-coast')?.time !== '3:02.00'
    || !finishDisplay.resultRows.find(row => row.track === 'sunset-coast')?.current) {
    throw new Error(`three-lap finish/results failed: ${JSON.stringify({ finish, finishDisplay })}`)
  }
  await page.click('[data-action="replay"]')
  await page.waitForFunction("window.__game.ui.screen === 'replay' && window.__game.game.replayState.ms > 300", null, { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await page.waitForFunction("window.__game.ui.screen === 'results' && window.__game.game.replayState === null")
  await page.click('[data-action="retry"]')
  await page.waitForFunction("window.__game?.game?.timeAttackFinished === false && window.__game?.ui?.screen === 'hud'")
  const retryTrack = await page.evaluate('window.__game.game.track.id')
  if (retryTrack !== 'sunset-coast') throw new Error(`retry changed the selected track: ${retryTrack}`)
  await page.evaluate(`document.querySelector('.screen-menu [data-action="leave"]').click(); document.querySelector('[data-action="ai-race"]').click(); document.querySelector('[data-action="course-start"]').click(); window.__game.game.skipCinematic()`)
  const ai = await page.evaluate(`(() => {
    const game = window.__game.game
    const start = game.place
    game.timeAttackCountdownMs = 1
    for (let i = 0; i < 600; i += 1) game.step(1 / 60)
    return { start, place: game.place, moved: game.rivals.map(rival => Math.round(rival.driver.distance.total)) }
  })()`)
  if (ai.start !== 4 || ai.moved.length !== 3 || ai.moved.some(distance => distance < 50)) throw new Error(`AI race failed: ${JSON.stringify(ai)}`)
  if (errors.length) throw new Error(`browser errors: ${errors.join('\n')}`)
  console.log('time-attack smoke: OK — shortcut savings/skip progression, screen-direction steering, offline three-lap results and retry passed')
} finally {
  await browser?.close().catch(() => {})
  await new Promise(resolveClose => server.close(() => resolveClose()))
}
