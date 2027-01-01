import { expect, it, vi } from 'vitest'
import rules from '../shared/rules.json'
import { buyVehicle, emptyWallet, nextVehicle, readWallet, SHOP_VEHICLES, STARTER_VEHICLE, writeWallet } from '../src/game/shop'
import { AccountClient } from '../src/net/account'

const memory = (initial?: string) => {
  let value = initial ?? null
  return { getItem: () => value, setItem: (_: string, next: string) => { value = next } }
}

it('모든 차량은 기본 차량이거나 가격이 있고, 뒤로 갈수록 비싸다', () => {
  expect([STARTER_VEHICLE, ...SHOP_VEHICLES.map(({ id }) => id)].sort()).toEqual(Object.keys(rules.vehicles).sort())
  SHOP_VEHICLES.forEach(({ price }, i) => expect(price).toBeGreaterThan(i === 0 ? 0 : SHOP_VEHICLES[i - 1].price))
})

it('순서대로, 코인이 충분할 때만 산다', () => {
  const [first, second] = SHOP_VEHICLES
  expect(buyVehicle({ ...emptyWallet(), coins: first.price - 1 }, first.id)).toBeNull()
  expect(buyVehicle({ ...emptyWallet(), coins: 99_999 }, second.id)).toBeNull()
  const wallet = buyVehicle({ ...emptyWallet(), coins: first.price + 5 }, first.id)!
  expect(wallet).toEqual({ coins: 5, vehicles: [STARTER_VEHICLE, first.id] })
  expect(buyVehicle({ ...wallet, coins: 99_999 }, first.id)).toBeNull()
  expect(nextVehicle(wallet.vehicles)).toEqual(second)
  expect(nextVehicle([STARTER_VEHICLE, ...SHOP_VEHICLES.map(({ id }) => id)])).toBeUndefined()
})

it('비회원 지갑을 저장하고, 깨진 값은 기본값으로 읽는다', () => {
  const storage = memory()
  writeWallet({ coins: 42, vehicles: ['kart', 'formula'] }, storage)
  expect(readWallet(storage)).toEqual({ coins: 42, vehicles: ['kart', 'formula'] })
  for (const broken of ['{', 'null', '[]', '{"coins":-3,"vehicles":["tank"]}', '{"coins":"9"}']) expect(readWallet(memory(broken)), broken).toEqual(emptyWallet())
})

it('달린 시간을 알리면 서버가 정한 코인으로 바뀌고, 로그인이 풀리면 비회원이 된다', async () => {
  const user = { username: 'racer_1', nickname: '번개', selectedVehicle: 'kart', selectedDriver: 'racer', coins: 10, vehicles: ['kart'], paints: {} }
  const replies = [[200, { available: true, user }], [200, { available: true, user, coins: 40 }], [503, { error: 'unavailable' }], [401, { error: 'login_required' }]] as const
  let call = 0
  const client = new AccountClient(vi.fn(async () => { const [status, body] = replies[call++]; return new Response(JSON.stringify(body), { status }) }) as unknown as typeof fetch)
  await client.refresh()
  expect(await client.addPlay(30)).toBe('ok')
  expect(client.state.user?.coins).toBe(40)
  expect(await client.addPlay(30)).toBe('failed')
  expect(client.state.user?.coins).toBe(40)
  expect(await client.addPlay(30)).toBe('login_required')
  expect(client.state.user).toBeNull()
})
