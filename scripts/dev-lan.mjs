import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.env.PORT ?? 8787)

function isPrivateIpv4(address) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return false
  const parts = address.split('.').map(Number)
  if (parts.some(value => value < 0 || value > 255)) return false
  const [first, second] = parts
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535')

const addresses = Object.values(networkInterfaces()).flatMap(entries => entries ?? [])
  .filter(item => !item.internal && (item.family === 'IPv4' || item.family === 4) && isPrivateIpv4(item.address))
  .map(item => item.address)
const hostIp = process.env.LAN_HOST_IP ?? addresses[0] ?? '127.0.0.1'
if (hostIp !== '127.0.0.1' && !isPrivateIpv4(hostIp)) throw new Error('LAN_HOST_IP must be a private IPv4 address on this computer')
const bindHost = hostIp === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0'

console.log('Building the game for LAN play…')
const windows = process.platform === 'win32'
const build = spawnSync(windows ? 'pnpm.cmd' : 'pnpm', ['build'], {
  cwd: root,
  stdio: 'inherit',
  shell: windows,
})
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status ?? 1)

const sourceBootstrap = JSON.parse(readFileSync(resolve(root, 'public/multiplayer/bootstrap.json'), 'utf8'))
if (sourceBootstrap.version !== 1 || typeof sourceBootstrap.build !== 'string') throw new Error('Invalid public/multiplayer/bootstrap.json')
const distBootstrap = resolve(root, 'dist/multiplayer/bootstrap.json')
mkdirSync(dirname(distBootstrap), { recursive: true })
writeFileSync(distBootstrap, `${JSON.stringify({ ...sourceBootstrap, signalingUrl: `ws://${hostIp}:${port}/ws` }, null, 2)}\n`)

console.log('\nLAN racing is ready to start:')
console.log(`  Game URL for this network: http://${hostIp}:${port}/`)
if (hostIp === '127.0.0.1') console.log('  No private LAN IPv4 address was found; this URL is local to this computer only.')
else if (addresses.length > 1) console.log(`  Other private addresses detected: ${addresses.filter(address => address !== hostIp).join(', ')}`)
console.log('  Host: choose “방 만들기” and share the displayed room code.')
console.log('  Racers: open the same Game URL, enter that code, and choose “방 참가”.')
console.log('  Keep devices on the same trusted Wi-Fi/LAN; do not port-forward this unencrypted test server.\n')

const server = spawn(process.execPath, ['server/authoritative_server.mjs'], {
  cwd: root,
  env: { ...process.env, HOST: bindHost, PORT: String(port), ALLOWED_ORIGINS: '', STATIC_ROOT: resolve(root, 'dist') },
  stdio: 'inherit',
})
const stop = () => { if (!server.killed) server.kill('SIGTERM') }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
server.on('error', error => { console.error(`Could not start LAN game server: ${error.message}`); process.exitCode = 1 })
server.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0)
})
