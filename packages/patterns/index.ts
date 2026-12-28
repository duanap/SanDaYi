import {
  check,
  face,
  lane,
  weight,
  value,
  type Cards,
  type Major,
  type Face,
  type Id,
  type Lane,
} from '../cards/index.ts'
export interface Sequence {
  members: Face[]
  top: number
}
export interface Bucket {
  cards: Id[]
  doubles: Face[]
  loose: Face[]
  sequences: Sequence[]
}
// 连续区间只在同门普通牌内延展。保留每个子区间以支持自由拆牌。
function intervals(doubles: Face[], m: Major) {
  const all: Sequence[] = []
  const offer = (top: number, ...members: Face[]) => {
    if (members.every((f) => doubles.includes(f))) all.push({ members, top })
  }
  const ordinary = doubles.filter((f) => weight(f, m) < 10)
  for (let start = 0; start < ordinary.length; start++) {
    for (let end = start + 1; end < ordinary.length; end++) {
      if (weight(ordinary[end], m) - weight(ordinary[start], m) !== end - start)
        break
      all.push({
        members: ordinary.slice(start, end + 1),
        top: weight(ordinary[end], m),
      })
    }
  }
  offer(13, 'BJ', 'RJ')
  if (m !== 'NT') {
    for (const other of doubles.filter((f) => weight(f, m) === 10)) {
      offer(11, other, `${m}2`)
      offer(10, `${m}A`, other)
      offer(10, `${m}K`, `${m}A`, other)
      offer(11, `${m}A`, other, `${m}2`)
    }
  }
  return all.sort(
    (a, b) => b.members.length - a.members.length || b.top - a.top,
  )
}
// 每次持牌变化都从当前快照构造新索引，不让旧分组影响下一次出牌。
export function index(cards: Cards, m: Major) {
  check(cards)
  const byFace = new Map<Face, Id[]>()
  const buckets = new Map<Lane, Bucket>()
  const scoring: Id[] = []
  for (const id of cards) {
    const f = face(id),
      key = lane(f, m)
    if (value(f)) scoring.push(id)
    if (!byFace.has(f)) byFace.set(f, [])
    byFace.get(f)!.push(id)
    if (!buckets.has(key))
      buckets.set(key, { cards: [], doubles: [], loose: [], sequences: [] })
    buckets.get(key)!.cards.push(id)
  }
  for (const f of [...byFace.keys()].sort()) {
    const b = buckets.get(lane(f, m))!
    if (byFace.get(f)!.length === 2) b.doubles.push(f)
    else b.loose.push(f)
  }
  for (const b of buckets.values()) {
    b.doubles.sort((a, b) => weight(a, m) - weight(b, m))
    b.sequences = intervals(b.doubles, m)
  }
  return { byFace, buckets, scoring }
}

export function classify(cards: Cards, m: Major) {
  const { buckets, byFace } = index(cards, m)
  if (buckets.size !== 1) throw Error('必须全主或同门副牌')
  const [key, b] = [...buckets][0]
  const unused = new Set(b.doubles)
  const trains: Sequence[] = []
  for (const run of b.sequences) {
    if (run.members.every((f) => unused.has(f))) {
      trains.push(run)
      for (const f of run.members) unused.delete(f)
    }
  }
  if (trains.length && b.loose.length) throw Error('姊妹对禁止带单牌')
  const exempt =
    m !== 'NT' &&
    cards.length === 6 &&
    b.doubles.length === 3 &&
    [m + 'K', m + 'A', m + '2'].every((f) => byFace.has(f as Face))
  return {
    major: m,
    key,
    size: cards.length,
    trains,
    exempt,
    independent: [...unused],
    singles: b.loose,
    pairCount: b.doubles.length,
    byFace,
  }
}
export type Shape = ReturnType<typeof classify>
