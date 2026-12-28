import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import {
  pack,
  distribute,
  replayRandom,
  face,
  copies,
  discard,
  lane,
  count,
  weight,
  type Cards,
  type Face,
  type Major,
} from '../../packages/cards/index.ts'
import { classify, index } from '../../packages/patterns/index.ts'
import {
  Bidding,
  Reserve,
  inspect,
  reply,
  resolve,
} from '../../packages/rules/index.ts'
import { Ledger, threshold } from '../../packages/scoring/index.ts'
const pairs = (...faces: Face[]) => faces.flatMap(copies)
const one = (f: Face) => copies(f)[0]
const single = (...faces: Face[]) => faces.map(one)
const action = (chosen: Cards, seat = 0) => ({ seat, hand: chosen, chosen })

function verify(h: Cards, m: Major) {
  const { buckets, byFace, scoring } = index(h, m)
  expect(scoring.reduce((v, id) => v + count([id]), 0)).toBe(count(h))
  expect([...byFace.values()].flat().sort()).toEqual(h.slice().sort())
  for (const key of ['S', 'H', 'C', 'D', 'M'] as const) {
    const raw = h.filter((id) => lane(face(id), m) === key)
    const b = buckets.get(key)
    expect(b?.cards ?? []).toEqual(raw)
    const expected = raw
      .filter((id) => id.endsWith(':0') && raw.includes(copies(face(id))[1]))
      .map(face)
    expect((b?.doubles ?? []).slice().sort()).toEqual(expected.sort())
    // 直接枚举同门普通点数区间，与优化后的索引对照。
    const found =
      b?.sequences
        .filter((s) => s.top < 10)
        .map((s) => s.members.length + '@' + s.top) ?? []
    const all: string[] = []
    for (let a = 0; a < 9; a++)
      for (let z = a + 1; z < 10; z++) {
        if (
          expected.filter((f) => weight(f, m) >= a && weight(f, m) <= z)
            .length ===
          z - a + 1
        )
          all.push(z - a + 1 + '@' + z)
      }
    expect(found.sort()).toEqual(all.sort())
  }
}
for (const size of [4, 5] as const) {
  describe(size + ' 人', () => {
    it('固定洗牌及发牌、取底、埋回、拆牌后的索引', () => {
      fc.assert(
        fc.property(
          fc.integer(),
          fc.constantFrom<Major>('NT', 'H', 'D', 'C', 'S'),
          (seed, m) => {
            const d = distribute(size, replayRandom(seed))
            expect(d).toEqual(distribute(size, replayRandom(seed)))
            const all = d.hands.flat().concat(d.kitty)
            expect(all.slice().sort()).toEqual(pack.slice().sort())
            expect(count(all)).toBe(200)
            const b = new Bidding(size, replayRandom(seed), 1)
            b.call(1, 200)
            const h = d.hands[1],
              r = new Reserve(b, h, d.kitty)
            verify(h, m)
            r.trump(1, m)
            r.take(1, true)
            expect(r.view(0).kitty).toBeUndefined()
            const big = r.view(1).hand!
            expect(big.length).toBe(size === 4 ? 29 : 24)
            verify(big, m)
            r.put(1, big.slice(0, d.kitty.length))
            const rest = r.finish().hand
            expect(rest.length).toBe(size === 4 ? 21 : 17)
            verify(rest, m)
            verify(discard(rest, rest.slice(0, 1)), m)
          },
        ),
        { numRuns: 100, seed: 92 },
      )
    })
    it('全员不叫与不扣底', () => {
      const b = new Bidding(size, () => size - 1)
      for (let i = 0; i < size; i++) b.call(b.next!, 'pass')
      expect(b.result).toEqual({
        size,
        dealer: size - 1,
        bid: size === 4 ? 80 : 60,
      })
      const d = distribute(size, replayRandom(52))
      const r = new Reserve(b, d.hands[size - 1], d.kitty)
      expect(() => r.trump(0, 'H')).toThrow()
      r.trump(size - 1, 'NT')
      expect(() => r.trump(size - 1, 'S')).toThrow()
      r.take(size - 1, false)
      expect(r.view(size - 1).kitty).toBeUndefined()
      expect(() => r.put(size - 1, d.kitty)).toThrow()
    })
    for (let price = size === 4 ? 80 : 60; price <= 200; price += 5) {
      it('首叫 ' + price + ' 及小关', () => {
        const b = new Bidding(size, () => 0)
        b.call(0, price)
        while (b.next !== null) b.call(b.next, 'pass')
        expect(b.result?.bid).toBe(price)
        const gate = threshold(price)
        expect(gate % 5).toBe(0)
        expect(2 * gate >= price && 2 * (gate - 5) < price).toBe(true)
      })
    }
    for (const take of [false, true])
      for (const [phase, rate] of [
        ['won', 1],
        ['lost', -1],
        ['bald', -4],
        ['below', -2],
        ['sweep', 4],
        ['failed', -2],
      ] as const) {
        it(phase + ' 扣底 ' + take, () => {
          const ledger = new Ledger(100, 0, size, 2, take)
          const fill = pack.filter((id) => !count([id]))
          const tens = pack.filter((id) => count([id]) === 10)
          const kitty = pack
            .filter((id) => count([id]) === 5)
            .slice(0, size === 4 ? 8 : 7)
          function takePoints(n: number) {
            const cards = tens.splice(0, n)
            ledger.trick(
              0,
              cards.concat(fill.splice(0, (size - (n % size)) % size)),
              false,
            )
          }
          if (phase === 'sweep') ledger.trick(0, fill.splice(0, size), true)
          else if (phase === 'failed' || phase === 'won') {
            takePoints(10)
            expect(ledger.status.phase).toBe('offer')
            ledger.challenge(phase === 'failed')
            if (phase === 'failed') ledger.trick(1, fill.splice(0, size), false)
          } else {
            if (phase === 'bald') ledger.penalize(0)
            else takePoints(phase === 'lost' ? 5 : 4)
            ledger.trick(1, fill.splice(0, size), true)
          }
          const result = ledger.final(kitty)
          expect(result.phase).toBe(phase)
          expect(result.reserve).toBe(phase === 'sweep' ? count(kitty) : 0)
          expect(result.changes[0]).toBe(rate * 2 * (take ? 1 : 2) * (size - 1))
          expect(result.changes.reduce((a, b) => a + b)).toBe(0)
          expect(() => ledger.penalize(2)).toThrow()
        })
      }
  })
}
it('轮转中退出后不再轮到该玩家', () => {
  const b = new Bidding(4, () => 0)
  expect(() => b.call(1, 80)).toThrow()
  for (const v of [75, 83, 205]) expect(() => b.call(0, v)).toThrow()
  b.call(0, 80)
  b.call(1, 'pass')
  b.call(2, 85)
  b.call(3, 95)
  b.call(0, 135)
  expect(b.next).toBe(2)
  b.call(2, 200)
  expect(b.result?.dealer).toBe(2)
  expect(() => b.call(3, 200)).toThrow()
})
it('普通十级、特殊三级、二级与无主', () => {
  const long = pairs(
    'S5',
    'S6',
    'S7',
    'S8',
    'S9',
    'S10',
    'SJ',
    'SQ',
    'SK',
    'SA',
  )
  expect(classify(long, 'NT').trains[0].members.length).toBe(10)
  for (const cards of [pairs('HK', 'HA', 'D2'), pairs('HA', 'H2', 'S2')])
    expect(classify(cards, 'H').trains[0].members.length).toBe(3)
  for (const cards of [pairs('RJ', 'BJ'), pairs('H2', 'D2'), pairs('HA', 'S2')])
    expect(classify(cards, 'H').trains[0].members.length).toBe(2)
  expect(classify(pairs('H2', 'D2'), 'NT').trains).toEqual([])
  expect(classify(single('D2', 'S2'), 'H').pairCount).toBe(0)
  expect(
    inspect('H', action(pairs('HK', 'HA', 'H2')), [pairs('RJ')]),
  ).toBeNull()
  expect(() => classify([...pairs('S5', 'S6'), one('SA')], 'NT')).toThrow()
  expect(() => classify(single('C6', 'D6'), 'NT')).toThrow()
})
it('四级优先跟三级，二级加二级不可替代', () => {
  const lead = classify(pairs('SJ', 'SQ', 'SK', 'SA'), 'H')
  const held = pairs('S5', 'S6', 'S7', 'S9', 'S10')
  expect(() => reply(lead, held, pairs('S5', 'S6', 'S9', 'S10'))).toThrow()
  expect(reply(lead, held, pairs('S5', 'S6', 'S7', 'S9'))).toBeNull()
  expect(reply(lead, held, pairs('S5', 'S6', 'S7', 'S10'))).toBeNull()
})
it('跟两对拆姊妹对，跟副牌缺一张可补王', () => {
  const shape = classify(pairs('SA', 'SQ'), 'H')
  const held = [...pairs('S5', 'S6'), ...single('S7', 'S8')]
  expect(() => reply(shape, held, held.slice(2))).toThrow()
  expect(reply(shape, held, held.slice(0, 4))).toBeTruthy()
  const short = classify(pairs('SK'), 'H')
  expect(
    reply(short, [one('S7'), ...pairs('RJ')], single('S7', 'RJ')),
  ).toBeNull()
  expect(reply(short, pairs('C5', 'RJ'), pairs('C5'))).toBeNull()
  expect(reply(short, single('H5', 'H6'), single('H5', 'H6'))).toBeNull()
  expect(() =>
    reply(short, single('S6', 'S7', 'H8'), single('S6', 'H8')),
  ).toThrow()
})
it('多人盖毙、自由拆分、同级先出', () => {
  const winning = (...sets: Cards[]) => resolve('H', sets.map(action))
  expect(winning(pairs('SA', 'SQ'), pairs('BJ', 'HK'), pairs('RJ', 'H5'))).toBe(
    2,
  )
  expect(winning(pairs('SA', 'SQ'), pairs('H5', 'H6'))).toBe(1)
  expect(winning(pairs('S5', 'S6', 'S9'), pairs('HQ', 'HK', 'HA'))).toBe(1)
  expect(
    winning(
      pairs('S5', 'S6', 'S9'),
      pairs('H5', 'H6', 'RJ'),
      pairs('HQ', 'HK', 'BJ'),
    ),
  ).toBe(2)
  expect(
    winning(
      [...pairs('SA'), one('SK')],
      [...pairs('HQ'), one('RJ')],
      [...pairs('HK'), one('H5')],
    ),
  ).toBe(2)
  expect(winning(single('S2'), single('C2'))).toBe(0)
})
it('甩牌检查所有人，取最小违规对子，独立于毙牌', () => {
  const offer = action([...pairs('S5', 'SA'), one('S7')])
  expect(inspect('H', offer, [[], [], pairs('SJ', 'SQ')])).toEqual(pairs('S5'))
  expect(inspect('H', offer, [pairs('H9', 'H10')])).toBeNull()
  expect(inspect('H', offer, [pairs('S8')])).toEqual(pairs('S5'))
  expect(
    inspect('H', action([...pairs('SA'), one('S7')]), [pairs('S8', 'S9')]),
  ).toEqual(single('S7'))
})
it('罚小超过总分立即终局，不补当前墩', () => {
  const l = new Ledger(200, 0, 4, 1, true)
  const scoring = pack.filter((id) => count([id]) > 0)
  l.trick(0, scoring.slice(2).concat(single('SJ', 'SQ')), false)
  expect(l.status.eaten).toBe(190)
  l.penalize(3)
  expect(l.status).toMatchObject({ eaten: 210, phase: 'won' })
  expect(() => l.trick(0, [], false)).toThrow()
})
