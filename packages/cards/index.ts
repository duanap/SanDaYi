// 面值与副本分开，例如 H10:0 和 H10:1 是不同实体。
export const suits = ['S', 'H', 'C', 'D'] as const
export type Suit = (typeof suits)[number]
export type Major = Suit | 'NT'
export type Lane = Suit | 'M'
export const ranks = [
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
  '2',
] as const
export type Face = `${Suit}${(typeof ranks)[number]}` | 'BJ' | 'RJ'
export type Id = `${Face}:${0 | 1}`
export type Cards = readonly Id[]
export function copies(f: Face): Id[] {
  return [`${f}:0`, `${f}:1`]
}
const faces: Face[] = ['BJ', 'RJ']
for (const s of suits) for (const r of ranks) faces.push(`${s}${r}`)
export const pack: Cards = Object.freeze(faces.flatMap(copies))
const valid = new Set(pack)
export function check(ids: Cards) {
  if (new Set(ids).size !== ids.length || ids.some((id) => !valid.has(id)))
    throw Error('手牌实体冲突')
}
export function face(id: Id) {
  return id.split(':')[0] as Face
}
export function lane(f: Face, m: Major): Lane {
  if (f === 'BJ' || f === 'RJ' || f.endsWith('2') || f[0] === m) return 'M'
  return f[0] as Suit
}
export function weight(f: Face, m: Major) {
  if (f === 'RJ') return 13
  if (f === 'BJ') return 12
  if (f.endsWith('2')) return f[0] === m ? 11 : 10
  return ranks.findIndex((r) => r === f.slice(1))
}
export function value(f: Face) {
  return f.endsWith('5') ? 5 : f.endsWith('10') || f.endsWith('K') ? 10 : 0
}
export function count(ids: Cards) {
  return ids.reduce((n, c) => n + value(face(c)), 0)
}
export function discard(holding: Cards, selection: Cards) {
  check(holding)
  check(selection)
  const remaining = new Set(holding)
  for (const card of selection)
    if (!remaining.delete(card)) throw Error('不持有该牌')
  return [...remaining]
}
// 固定种子只用于离线复现；在线房间须另供服务端随机源。
export function replayRandom(seed: number) {
  let state = seed >>> 0 || 0x1234abcd
  return (limit: number) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return Math.floor(((state >>> 0) / 4294967296) * limit)
  }
}
export function randomIndex(source: (n: number) => number, limit: number) {
  const i = source(limit)
  if (!Number.isInteger(i) || i < 0 || i >= limit) throw Error('随机下标错误')
  return i
}
export function distribute(size: 4 | 5, source: (n: number) => number) {
  if (size !== 4 && size !== 5) throw Error('房间人数错误')
  const pool = pack.slice()
  const take = () => pool.splice(randomIndex(source, pool.length), 1)[0]
  const hands = Array.from({ length: size }, (): Id[] => [])
  for (let round = 0; round < (size === 4 ? 21 : 17); round++)
    for (const h of hands) h.push(take())
  return { hands, kitty: pool }
}
