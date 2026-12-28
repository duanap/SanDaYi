import {
  face,
  lane,
  weight,
  value,
  count,
  suits,
  type Cards,
  type Id,
  type Major,
} from '../cards/index.ts'
import { index, classify } from '../patterns/index.ts'
import { completion, reply, order } from '../rules/index.ts'
import type { Seat, Move } from '../match/index.ts'

// 保留少量部分埋牌方案，按损失与剩余组合价值逐层扩展。
export function burial(hand: Cards, m: Major, k: number, width = 8) {
  const ix = index(hand, m)
  const chains = new Set(
    [...ix.buckets.values()].flatMap((b) =>
      b.sequences.flatMap((s) => s.members),
    ),
  )
  let beam = [{ ids: [] as Id[], cost: 0 }],
    visited = 0
  for (const id of hand) {
    const f = face(id),
      paired = ix.byFace.get(f)!.length === 2
    const loss =
      value(f) * 2 +
      weight(f, m) +
      (lane(f, m) === 'M' ? 25 : 0) +
      (chains.has(f) ? 12 : 0)
    const layers = new Map<number, typeof beam>()
    for (const path of beam) {
      const choices = [path]
      if (path.ids.length < k) {
        const split = paired
          ? path.ids.some((x) => face(x) === f)
            ? -10
            : 10
          : 0
        choices.push({ ids: [...path.ids, id], cost: path.cost + loss + split })
      }
      for (const option of choices) {
        visited++
        const length = option.ids.length
        if (!layers.has(length)) layers.set(length, [])
        layers.get(length)!.push(option)
      }
    }
    beam = [...layers.values()].flatMap((xs) =>
      xs.sort((a, b) => a.cost - b.cost).slice(0, width),
    )
  }
  return { cards: beam.find((x) => x.ids.length === k)!.ids, visited }
}
export function options(v: Seat, limit = 24) {
  const h = v.hand,
    m = v.major,
    first = v.table[0]
  if (!first) {
    const ix = index(h, m)
    const runs = [...ix.buckets.values()].flatMap((b) =>
      b.sequences.map((s) => s.members.flatMap((f) => ix.byFace.get(f)!)),
    )
    return [
      ...runs,
      ...[...ix.byFace.values()].filter((x) => x.length === 2),
      ...h.map((c) => [c]),
    ].slice(0, limit)
  }
  const l = classify(first.cards, m)
  if (l.size === 1) {
    const same = h.filter((c) => lane(face(c), m) === l.key)
    return (same.length ? same : h).slice(0, limit).map((c) => [c])
  }
  const cost = (c: Id) =>
    weight(face(c), m) + (lane(face(c), m) === 'M' ? 20 : 0)
  const sorted = h.slice().sort((a, b) => cost(a) - cost(b))
  const candidates = [
    completion(l, h),
    completion(l, sorted),
    completion(l, sorted.reverse()),
    completion(
      l,
      h.slice().sort((a, b) => value(face(b)) - value(face(a))),
    ),
  ]
  return [
    ...new Map(candidates.map((p) => [p.slice().sort().join(), p])).values(),
  ].slice(0, limit)
}
export function decide(v: Seat, standard = false): Move {
  const { hand: h, major: m, stage: kind } = v
  const trumps = (s: Major) => h.filter((c) => lane(face(c), s) === 'M').length
  switch (kind) {
    case 'ready':
      return { kind }
    case 'bid': {
      const floor = v.size === 4 ? 80 : 60,
        ask = v.price ? v.price + 5 : floor
      const strength =
        Math.max(...suits.map(trumps)) +
        h.filter((c) => weight(face(c), m) >= 10).length
      return {
        kind,
        amount:
          ask <= Math.min(200, floor + (standard ? 5 * (strength - 10) : 0))
            ? ask
            : 'pass',
      }
    }
    case 'declare':
      return {
        kind,
        major: standard
          ? [...suits].sort((a, b) => trumps(b) - trumps(a))[0]
          : (suits.find((s) => s === h[0][0]) ?? 'NT'),
      }
    case 'take':
      return { kind, yes: !standard || trumps(m) < h.length * 0.7 }
    case 'put': {
      const k = v.size === 4 ? 8 : 7
      return { kind, cards: standard ? burial(h, m, k).cards : h.slice(0, k) }
    }
    case 'offer':
      return {
        kind,
        yes:
          standard &&
          h.every((c) => lane(face(c), m) === 'M' && weight(face(c), m) >= 10),
      }
    case 'play': {
      const moves = options(v, standard ? 24 : 1)
      if (!standard) return { kind, cards: moves[0] }
      const lead = v.table.length ? classify(v.table[0].cards, m) : null
      const best = v.table.reduce(
        (a, b) => (b.power && order(b.power, a.power!) > 0 ? b : a),
        v.table[0],
      )
      const ally = best && best.actor !== v.dealer && v.actor !== v.dealer
      const pot = count(v.table.flatMap((p) => p.cards))
      const seen = index(v.played, m),
        held = index(h, m)
      let top = -Infinity,
        cards = moves[0]
      for (const pick of moves) {
        const strength = lead ? reply(lead, h, pick) : null
        const wins = strength && order(strength, best.power!) > 0
        const score = count(pick),
          f = face(pick[0]),
          key = lane(f, m)
        const control = weight(f, m) + (key === 'M' ? 12 : 0)
        const split = pick.length === 1 && held.byFace.get(f)!.length === 2
        // 公开消耗越多，本门剩余高牌越少。
        const spent =
          seen.buckets
            .get(key)
            ?.cards.filter((c) => weight(face(c), m) > weight(f, m)).length ?? 0
        const utility = lead
          ? (wins && !ally ? pot + score + 10 : ally ? score : -score) -
            control * 0.45 -
            (split ? 9 : 0)
          : pick.length * 14 +
            weight(f, m) +
            spent -
            score * 0.5 -
            (key === 'M' && v.actor !== v.dealer ? 10 : 0)
        if (utility > top) {
          top = utility
          cards = pick
        }
      }
      return { kind, cards }
    }
    default:
      throw Error('已结算')
  }
}
