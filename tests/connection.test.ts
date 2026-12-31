import { afterEach, describe, expect, it, vi } from 'vitest'
import { Connection, validEndpoint } from '../src/net/connection'

describe('multiplayer WebSocket endpoint policy', () => {
  it('accepts secure public endpoints and local or private-LAN ws endpoints', () => {
    for (const endpoint of [
      'wss://race.example.com/ws',
      'wss://race.example.com:9443/ws',
      'ws://localhost:8787/ws',
      'ws://127.0.0.1:8787/ws',
      'ws://[::1]:8787/ws',
      'ws://10.0.0.12:8787/ws',
      'ws://172.20.1.5:8787/ws',
      'ws://192.168.1.20:8787/ws',
    ]) expect(validEndpoint(endpoint), endpoint).toBe(true)
  })

  it('rejects insecure public hosts, malformed URLs, and non-WebSocket paths', () => {
    for (const endpoint of [
      'ws://race.example.com/ws',
      'ws://8.8.8.8:8787/ws',
      'ws://172.32.0.1:8787/ws',
      'ws://192.168.1.999:8787/ws',
      'http://192.168.1.20:8787/ws',
      'ws://192.168.1.20:8787/other',
      'ws://user:pass@192.168.1.20:8787/ws',
      'ws://192.168.1.20:8787/ws?room=ABC123',
      'not a URL',
    ]) expect(validEndpoint(endpoint), endpoint).toBe(false)
  })
})

describe('server discovery', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  const discover = async (fetcher: (signal: AbortSignal) => Promise<unknown>) => {
    vi.useFakeTimers()
    const request = vi.fn((_url: string, init: { signal: AbortSignal }) => fetcher(init.signal))
    vi.stubGlobal('fetch', request)
    vi.stubGlobal('window', globalThis)
    const states: string[] = []
    new Connection({ state: state => { states.push(state) }, text: () => {}, lost: () => {} }).discover('https://race.test/bootstrap.json', 'b', value => value)
    await vi.advanceTimersByTimeAsync(60_000)
    return { calls: request.mock.calls.length, last: states.at(-1) }
  }

  it('시간 초과면 세 번까지 다시 찾고, 그래도 안 되면 포기한다', async () => {
    const stuck = (signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    expect(await discover(stuck)).toEqual({ calls: 3, last: 'unavailable' })
  })

  it('서버 설정이 없으면 다시 찾지 않는다', async () => {
    expect(await discover(async () => ({ ok: false, text: async () => '' }))).toEqual({ calls: 1, last: 'unavailable' })
  })
})
