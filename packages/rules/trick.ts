import { index, classify, type Shape, type Bucket } from '../patterns/index.ts'
import {
  face,
  weight,
  discard,
  check,
  type Major,
  type Cards,
  type Lane,
  type Face,
} from '../cards/index.ts'

export function order(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}
// 按领出的每组级数分配不重叠的对子。相同优先级才比较牌力。
function fit(b: Bucket, lead: Shape) {
  const widths = lead.trains.map((s) => s.members.length)
  const memo = new Map<
    string,
    { lengths: number[]; tops: number[]; used: Face[] }
  >()
  function solve(
    i: number,
    left: Set<Face>,
  ): { lengths: number[]; tops: number[]; used: Face[] } {
    if (i === widths.length) return { lengths: [], tops: [], used: [] }
    const key = i + '|' + [...left].join(',')
    const cached = memo.get(key)
    if (cached) return cached
    let best = {
      lengths: widths.slice(i).map(() => 0),
      tops: [] as number[],
      used: [] as Face[],
    }
    for (const s of b.sequences) {
      const k = s.members.length
      if (k > widths[i] || !s.members.every((f) => left.has(f))) continue
      if (k < best.lengths[0]) break
      const unused = new Set(left)
      s.members.forEach((f) => unused.delete(f))
      const rest = solve(i + 1, unused)
      const option = {
        lengths: [k, ...rest.lengths],
        tops: [s.top, ...rest.tops],
        used: [...s.members, ...rest.used],
      }
      if (
        (order(option.lengths, best.lengths) || order(option.tops, best.tops)) >
        0
      )
        best = option
    }
    memo.set(key, best)
    return best
  }
  return solve(0, new Set(b.doubles))
}
export function reply(lead: Shape, hand: Cards, pick: Cards) {
  if (pick.length !== lead.size) throw Error('张数不足或过多')
  discard(hand, pick)
  const stock = index(hand, lead.major).buckets.get(lead.key)
  const groups = index(pick, lead.major).buckets
  const same = groups.get(lead.key)
  if (stock) {
    if (!same || same.cards.length !== Math.min(stock.cards.length, lead.size))
      throw Error('须先跟足本门')
    if (same.doubles.length < Math.min(stock.doubles.length, lead.pairCount))
      throw Error('应保留足够对子')
    if (order(fit(same, lead).lengths, fit(stock, lead).lengths) < 0)
      throw Error('须优先跟最高可用级数')
  }
  if (groups.size !== 1) return null
  const [key, b] = [...groups][0]
  return contender(lead, key, b)
}
export function contender(lead: Shape, key: Lane, b: Bucket) {
  if (key !== lead.key && key !== 'M') return null
  if (b.doubles.length < lead.pairCount) return null
  const match = fit(b, lead)
  if (lead.trains.some((s, i) => s.members.length !== match.lengths[i]))
    return null
  const priority = match.tops.length
    ? match.tops
    : [
        Math.max(
          ...(lead.pairCount ? b.doubles : b.cards.map(face)).map((f) =>
            weight(f, lead.major),
          ),
        ),
      ]
  return [key === 'M' ? 1 : 0, ...priority]
}
export interface Play {
  seat: number
  hand: Cards
  chosen: Cards
}
// 入参按实际出牌顺序，返回真实座位。非法出牌抛错，合法垫牌不参比。
export function resolve(m: Major, plays: readonly Play[]) {
  if (!plays.length || new Set(plays.map((p) => p.seat)).size !== plays.length)
    throw Error('座位冲突')
  check(plays.flatMap((p) => p.hand))
  let winning = plays[0]
  discard(winning.hand, winning.chosen)
  const lead = classify(winning.chosen, m)
  const b = index(winning.chosen, m).buckets.get(lead.key)!
  let high = contender(lead, lead.key, b)!
  for (const action of plays.slice(1)) {
    const strength = reply(lead, action.hand, action.chosen)
    if (strength && order(strength, high) > 0) {
      high = strength
      winning = action
    }
  }
  return winning.seat
}

// 仅裁判调用。单牌及对子按可拆牌面检查，不返回其他座位的暗牌。
export function inspect(m: Major, first: Play, others: readonly Cards[]) {
  check([...first.hand, ...others.flat()])
  discard(first.hand, first.chosen)
  const lead = classify(first.chosen, m)
  if (
    lead.exempt ||
    lead.trains.length + lead.independent.length + lead.singles.length <= 1
  )
    return null
  let highCard = -1,
    highPair = -1
  for (const hand of others) {
    const b = index(hand, m).buckets.get(lead.key)
    if (!b) continue
    for (const f of b.doubles) highPair = Math.max(highPair, weight(f, m))
    highCard = Math.max(highCard, highPair, ...b.loose.map((f) => weight(f, m)))
  }
  const least = (items: Face[], max: number) =>
    items
      .filter((f) => weight(f, m) < max)
      .sort((a, b) => weight(a, m) - weight(b, m))[0]
  const forced =
    least(lead.independent, highPair) ?? least(lead.singles, highCard)
  return forced ? lead.byFace.get(forced)! : null
}

// 从级数匹配的实际路径取牌，余位按调用方给出的偏好顺序补足。
export function completion(shape: Shape, ordered: Cards) {
  const ix = index(ordered, shape.major),
    b = ix.buckets.get(shape.key)
  if (!b) return ordered.slice(0, shape.size)
  const required = fit(b, shape).used
  const priority = [
    ...new Set([
      ...required,
      ...b.cards.map(face).filter((f) => b.doubles.includes(f)),
    ]),
  ].slice(0, shape.pairCount)
  return [
    ...new Set([
      ...priority.flatMap((f) => ix.byFace.get(f)!),
      ...b.cards,
      ...ordered,
    ]),
  ].slice(0, shape.size)
}
