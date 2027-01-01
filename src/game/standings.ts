/** 나란히 달릴 때 순위가 깜빡이지 않도록, 이만큼(m) 앞서야 추월로 본다. */
const OVERTAKE_MARGIN = 0.6

export type RaceEntry = { /** 달린 거리(m). */ total: number; /** 완주 기록. 아직 달리는 중이면 0. */ finishMs: number }

/** 직전 순서에서 시작해 앞지른 차만 자리를 바꾼다. 서버의 `Room.updateOrder`와 같은 규칙이다. */
export function updateOrder<K extends string>(previous: readonly K[], entries: ReadonlyMap<K, RaceEntry>): K[] {
  const order = previous.filter(key => entries.has(key))
  for (const key of entries.keys()) if (!order.includes(key)) order.push(key)
  const passes = (behind: RaceEntry, ahead: RaceEntry) => behind.finishMs > 0 || ahead.finishMs > 0
    ? (behind.finishMs || Infinity) < (ahead.finishMs || Infinity)
    : behind.total > ahead.total + OVERTAKE_MARGIN
  for (let i = 1; i < order.length; i += 1) for (let j = i; j > 0 && passes(entries.get(order[j])!, entries.get(order[j - 1])!); j -= 1) [order[j - 1], order[j]] = [order[j], order[j - 1]]
  return order
}

/** 1st, 2nd, 3rd, 4th. */
export function ordinal(place: number): string {
  return `${place}${['th', 'st', 'nd', 'rd'][place] ?? 'th'}`
}
