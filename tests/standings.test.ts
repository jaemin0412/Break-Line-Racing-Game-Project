import { expect, it } from 'vitest'
import { ordinal, updateOrder, type RaceEntry } from '../src/game/standings'

const entries = (totals: Record<string, number>, finished: Record<string, number> = {}) =>
  new Map<string, RaceEntry>(Object.entries(totals).map(([key, total]) => [key, { total, finishMs: finished[key] ?? 0 }]))

it('앞지르면 바로 순위가 바뀌고, 나란히 달릴 때는 그대로 둔다', () => {
  let order = updateOrder([], entries({ me: 0, a: 8, b: 16 }))
  expect(order).toEqual(['b', 'a', 'me'])
  order = updateOrder(order, entries({ me: 20, a: 19.8, b: 30 }))
  expect(order).toEqual(['b', 'a', 'me'])
  order = updateOrder(order, entries({ me: 21, a: 20, b: 30 }))
  expect(order).toEqual(['b', 'me', 'a'])
  expect(updateOrder(order, entries({ me: 40, a: 39, b: 30 }))).toEqual(['me', 'a', 'b'])
})

it('완주한 차는 기록 순서로 앞에 남는다', () => {
  expect(updateOrder(['a', 'b', 'me'], entries({ me: 100, a: 99, b: 300 }, { me: 900, a: 800 }))).toEqual(['a', 'me', 'b'])
  expect([1, 2, 3, 4].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th'])
})
