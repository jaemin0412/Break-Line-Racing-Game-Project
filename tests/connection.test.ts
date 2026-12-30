import { describe, expect, it } from 'vitest'
import { validEndpoint } from '../src/net/connection'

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
