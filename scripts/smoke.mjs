// End-to-end smoke test. Run `pnpm build` and `pnpm --dir server install` first.
// Starts the authoritative server on a free port, serves a copy of dist/ with a loopback bootstrap,
// opens two headless browsers in one room, readies both racers, starts from the host, and verifies snapshots.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'

const ROOM = 'SMOKE1'
const PAINTS = ['#2376ff', '#f4f6f8']
const out = process.env.SHOTS_DIR ?? 'shots'
const captureScreenshots = process.env.SMOKE_SCREENSHOTS === '1'
if (captureScreenshots) mkdirSync(out, { recursive: true })
if (!existsSync('dist/index.html')) throw new Error('smoke: run `pnpm build` first')
if (!existsSync('server/node_modules/ws')) throw new Error('smoke: run `pnpm --dir server install` first')

const site = mkdtempSync(join(tmpdir(), 'brakeline-smoke-'))
cpSync('dist', site, { recursive: true })
const server = spawn(process.execPath, ['server/authoritative_server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', STATIC_ROOT: site, ALLOWED_ORIGINS: '', DB_USER: '', COUNTDOWN_MS: '1200' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
const errors = []
const guard = setTimeout(() => fail('timed out'), 240_000)

function cleanup() {
  clearTimeout(guard)
  try { server.kill('SIGTERM') } catch {}
  rmSync(site, { recursive: true, force: true })
}

async function fail(message) {
  console.error(`smoke: FAIL — ${message}`)
  if (errors.length) console.error(errors.join('\n'))
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}

/** The server prints one JSON line with its bound port before anything else. */
function serverPort() {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: server.stdout })
    lines.once('line', line => {
      try { resolve(JSON.parse(line).port) } catch (error) { reject(error) }
    })
    server.once('exit', code => reject(new Error(`server exited (${code})`)))
  })
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Polls a page-evaluated predicate until it is truthy. */
async function until(page, script, label, timeout = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await page.evaluate(script).catch(() => false)) { console.log(`smoke: reached ${label}`); return }
    await sleep(100)
  }
  const state = await page.evaluate(() => ({
    screen: window.__game?.ui?.screen,
    role: window.__game?.game?.role,
    phase: window.__game?.game?.state?.phase,
    room: document.body.innerText.slice(-700),
  })).catch(error => ({ diagnosticError: String(error) }))
  await fail(`waiting for ${label}: ${JSON.stringify(state)}`)
}

try {
  const port = await serverPort()
  console.log(`smoke: local referee listening on ${port}`)
  const origin = `http://127.0.0.1:${port}`
  writeFileSync(join(site, 'multiplayer/bootstrap.json'), JSON.stringify({ version: 1, build: 'brakeline-v4', signalingUrl: `ws://127.0.0.1:${port}/ws` }))

  browser = await chromium.launch({ args: ['--ignore-gpu-blocklist'] })
  console.log('smoke: Chromium started')
  const contexts = []
  const players = []
  for (const [index, name] of ['p1', 'p2'].entries()) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    contexts.push(context)
    // Exercise networking and controls without paying for two software-rendered medium-quality scenes.
    await context.addInitScript(() => {
      try {
        localStorage.setItem('brakeline.save', JSON.stringify({ version: 1, musicVolume: 0, sfxVolume: 0, muted: true, quality: 'low', reducedMotion: false }))
        localStorage.setItem('brakeline.wallet', JSON.stringify({ coins: 0, vehicles: ['kart', 'formula', 'aero', 'turbo', 'bike', 'atv'] }))
      } catch {}
    })
    const page = await context.newPage()
    page.on('console', message => { if (message.type() === 'error') errors.push(`${name}: ${message.text()}`) })
    page.on('pageerror', error => errors.push(`${name}: ${error.message}`))
    await page.goto(`${origin}/?room=${ROOM}`)
    // Background tabs throttle rAF and timers; each player must be the active tab while used.
    await page.bringToFront()
    await until(page, "document.querySelector('.screen-title')?.classList.contains('is-active')", `${name} title screen`, 30000)
    const choice = index === 0 ? 'bike' : 'atv'
    // 소프트웨어 렌더링에서는 클릭 판정이 밀려 시간 초과가 나므로 이벤트를 직접 보낸다.
    const press = selector => page.evaluate(value => document.querySelector(value).click(), selector)
    await press('[data-action="garage"]')
    await until(page, "document.querySelector('.screen-garage').classList.contains('is-active')", `${name} garage`)
    await press(`[data-garage-vehicle="${choice}"]`)
    await until(page, `window.__game.garage.shown === '${choice}'`, `${name} garage preview of ${choice}`, 30000)
    const paint = PAINTS[index]
    await press(`[data-paint="${paint}"]`)
    await until(page, `window.__game.garage.slots.get('${choice}').view.paintHex === '${paint}'`, `${name} garage paint`)
    await press('[data-action="garage-select"]')
    await until(page, "document.querySelector('.screen-title').classList.contains('is-active')", `${name} back on the title`)
    const storedVehicle = await page.evaluate(() => localStorage.getItem('brakeline.vehicle'))
    if (storedVehicle !== choice) await fail(`${name}: vehicle preference was not saved (${storedVehicle})`)
    await page.click(index === 0 ? '[data-action="room-create"]' : '[data-action="room-join"]')
    await until(page, "document.querySelector('.screen-hud')?.classList.contains('is-active')", `${name} race HUD`, 15000)
    await page.evaluate(() => window.__game?.game?.renderer?.gl?.setPixelRatio?.(0.5))
    players.push(page)
    await until(page, "window.__game?.game.state?.phase === 'waiting'", `${name} room state`, 30000)
    await page.click('[data-action="ready"]')
    await until(page, `window.__game.game.state?.seats.${name}?.ready === true`, `${name} ready`)
  }
  const [p1, p2] = players
  await p1.bringToFront()
  await until(p1, "window.__game.game.state?.seats.p2?.ready === true", 'both players ready')
  console.log('smoke: host controls', await p1.evaluate(() => {
    const button = document.querySelector('[data-action="start-race"]')
    const rect = button?.getBoundingClientRect()
    return { host: window.__game.game.state?.host, role: window.__game.game.role, phase: window.__game.game.state?.phase, disabled: button?.disabled, hidden: button?.classList.contains('is-hidden'), rect: rect && [rect.x, rect.y, rect.width, rect.height] }
  }))
  await p1.evaluate(() => document.querySelector('[data-action="start-race"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
  await until(p1, "window.__game.game.state?.phase === 'live'", 'the race to go live', 20000)
  const ownVehicles = await Promise.all(players.map(page => page.evaluate('({ seat: window.__game.game.role, vehicle: window.__game.game.views[window.__game.game.role].vehicleId })')))
  if (ownVehicles[0].seat !== 'p1' || ownVehicles[0].vehicle !== 'bike' || ownVehicles[1].seat !== 'p2' || ownVehicles[1].vehicle !== 'atv') {
    await fail(`selected vehicle was not applied to each player's car: ${JSON.stringify(ownVehicles)}`)
  }
  // 고른 차체 색이 상대 화면에도 보이고, 상대 차에만 좌석 표식이 뜨는지.
  const painted = await Promise.all(players.map(page => page.evaluate("['p1', 'p2'].map(seat => [window.__game.game.views[seat].paintHex, window.__game.game.views[seat].marker.visible])")))
  if (JSON.stringify(painted) !== JSON.stringify([[[PAINTS[0], false], [PAINTS[1], true]], [[PAINTS[0], true], [PAINTS[1], false]]])) {
    await fail(`paint or seat markers were not applied: ${JSON.stringify(painted)}`)
  }

  await p1.keyboard.down('Shift')
  await p1.waitForTimeout(1400)
  const sustainedDrift = await p1.evaluate('window.__game.input.update(); window.__game.input.handbrakeStrength')
  await p1.keyboard.up('Shift')
  const releasedDrift = await p1.evaluate('window.__game.input.update(); window.__game.input.handbrakeStrength')
  if (!(sustainedDrift > 0.99 && releasedDrift === 0)) {
    await fail(`Shift pressure did not reach maximum and reset: ${JSON.stringify({ sustainedDrift, releasedDrift })}`)
  }

  await p1.keyboard.down('ArrowLeft')
  await until(p1, 'window.__game.game.steerVisual < -0.3', 'ArrowLeft to steer left', 3000)
  await p1.keyboard.up('ArrowLeft')
  await p1.waitForTimeout(100)
  await p1.keyboard.down('ArrowRight')
  await until(p1, 'window.__game.game.steerVisual > 0.3', 'ArrowRight to steer right', 3000)
  await p1.keyboard.up('ArrowRight')
  if (captureScreenshots) await p1.screenshot({ path: join(out, 'smoke-p1-start.png') })

  const start = await p1.evaluate('({ x: window.__game.game.own.x, z: window.__game.game.own.z })')
  await p1.keyboard.down('ArrowUp')
  await sleep(1500)
  // 한 프레임은 게임 시간으로 최대 50ms라, 느린 화면에서는 1.5초를 눌러도 몇 m밖에 못 간다.
  await until(p1, `Math.hypot(window.__game.game.own.x - (${start.x}), window.__game.game.own.z - (${start.z})) > 4`, 'the car to drive 4 m')
  // Read and capture while the throttle is held: the start straight is short, a wall stops the car,
  // and a screenshot of the canvas can take long enough to hide that.
  const own = await p1.evaluate(`({
    x: window.__game.game.own.x, z: window.__game.game.own.z,
    speed: window.__game.game.speedKmh, lap: window.__game.game.lapNumber,
    hudSpeed: Number(document.querySelector('[data-slot="speed"]').textContent),
    hudLap: document.querySelector('.hud-lap').textContent,
  })`)
  if (captureScreenshots) await p1.screenshot({ path: join(out, 'smoke-p1-driving.png') })
  await p1.keyboard.up('ArrowUp')
  // Seed one earned slot so the smoke can verify the real Ctrl action and both exhaust render paths.
  await p1.evaluate('window.__game.game.own.boostSlots = 1')
  await p1.keyboard.down('ControlLeft')
  await until(p1, "window.__game.game.own.boostRemaining > 0 && window.__game.game.views.p1.boostFlames.some(flame => flame.visible)", 'the local exhaust flames')
  if (captureScreenshots) await p1.screenshot({ path: join(out, 'smoke-p1-boost.png') })
  await p1.keyboard.up('ControlLeft')
  await p2.bringToFront()
  await until(p2, 'window.__game.game.remote.p1.boosting === true', 'the opponent boost effect')
  await until(p2, "window.__game.game.remote.p1.vehicle === 'bike' && window.__game.game.views.p1.vehicleId === 'bike'", 'the opponent vehicle appearance')
  await until(p2, "window.__game.game.views.p2.vehicleId === 'atv'", 'the local ATV model')
  await sleep(200)
  const seen = await p2.evaluate('({ x: window.__game.game.remote.p1.x, z: window.__game.game.remote.p1.z })')
  await p1.bringToFront()
  const now = await p1.evaluate('({ x: window.__game.game.own.x, z: window.__game.game.own.z })')
  const diagnostics = await p1.evaluate(`({
    move: window.__game.input.move, screen: window.__game.ui.screen,
    phase: window.__game.game.state?.phase, role: window.__game.game.role,
    playing: window.__game.game.state?.seats?.p1?.playing, own: { x: window.__game.game.own.x, z: window.__game.game.own.z },
  })`)
  if (own.speed < 12) await fail(`the car did not reach racing speed (${own.speed.toFixed(1)} km/h)`)
  if (Math.hypot(now.x - start.x, now.z - start.z) < 4) await fail(`the car did not move on the track ${JSON.stringify({ start, own, now, diagnostics })}`)
  if (own.hudSpeed < 10) await fail(`the HUD speed is wrong: ${own.hudSpeed}`)
  if (!own.hudLap.includes('3')) await fail(`the HUD lap counter is wrong: ${own.hudLap}`)
  // Player 2 sees player 1 through the relayed poses (a few metres of projection is expected).
  if (Math.hypot(seen.x - now.x, seen.z - now.z) > 8) await fail(`the other car is not where it should be (${seen.x.toFixed(1)}, ${seen.z.toFixed(1)} vs ${now.x.toFixed(1)}, ${now.z.toFixed(1)})`)
  // Pose assertions cover P2; its second live WebGL context can stall PNG readback in headless Chromium.

  // The pause menu opens and closes without leaving the race.
  await p1.keyboard.press('Escape')
  await p1.waitForSelector('.screen-menu.is-active')
  if (captureScreenshots) await p1.screenshot({ path: join(out, 'smoke-p1-menu.png') })
  await p1.keyboard.press('Escape')
  await p1.waitForSelector('.screen-hud.is-active')
  // HUD는 메뉴 아래에서도 활성 상태다. 메뉴가 닫힌 뒤에 눌러야 다음 Escape가 같은 프레임에 합쳐지지 않는다.
  await p1.waitForSelector('.screen-menu.is-active', { state: 'detached' })

  // Leaving closes the seat and returns to the title; the other player sees the seat go away.
  await p1.keyboard.press('Escape')
  await p1.waitForSelector('.screen-menu.is-active')
  await p1.locator('.screen-menu.is-active [data-action="leave"]').click()
  await p1.waitForSelector('.screen-title.is-active')
  await until(p2, "document.querySelector('.hud-driver-p1').classList.contains('is-away')", 'player 1 to leave the room')

  if (errors.length) await fail(`console errors:\n${errors.join('\n')}`)
  console.log(`smoke: OK — two players raced in room ${ROOM}; screenshots in ${out}/`)
  await browser.close()
  cleanup()
  process.exit(0)
} catch (error) {
  await fail(String(error?.stack ?? error))
}
