import { it, expect } from 'vitest'
import { Match } from '../../packages/match/index.ts'
import { decide, options } from '../../packages/ai/index.ts'
import { Pool } from '../../packages/ai/pool.ts'
import { restore } from '../../packages/replay/index.ts'
import { copies, type Cards, type Face } from '../../packages/cards/index.ts'
import { classify, index } from '../../packages/patterns/index.ts'
import { reply, completion } from '../../packages/rules/index.ts'

function advance(m: Match, smart = false) {
  const s = m.view()
  m.submit({ actor: s.actor, seq: s.seq, move: decide(s, smart) })
}
for (const size of [4, 5] as const)
  for (const smart of [true, false]) {
    it(size + ' 人整局重建每墩与终局 ' + smart, () => {
      const m = new Match({ size, seed: 92 })
      while (!m.finished) {
        expect(m.view().seq).toBeLessThan(160)
        advance(m, smart)
      }
      const copy = restore(JSON.parse(JSON.stringify(m.archive())))
      expect(copy.history).toEqual(m.history)
      expect(copy.result).toEqual(m.result)
      expect(m.result!.changes.reduce((x, y) => x + y)).toBe(0)
      const next = m.restart(55)
      for (let i = 0; i < size; i++) advance(next)
      expect(next.view().turn).toEqual(m.view().dealer)
      expect(() => m.submit(m.archive().actions.at(-1)!)).toThrow()
    })
  }
it('过期与非法动作不改变手牌，底牌和随机源不随视图发送', () => {
  const m = new Match({ size: 4, seed: 6 })
  expect(m.view().hand).toEqual([])
  while (m.view().stage !== 'put') advance(m)
  const v = m.view(),
    other = m.view((v.actor + 1) % 4)
  expect(Object.keys(other).sort()).toEqual(
    [
      'actor',
      'seq',
      'size',
      'turn',
      'stage',
      'price',
      'dealer',
      'major',
      'hand',
      'played',
      'table',
      'score',
    ].sort(),
  )
  expect(v.hand).toHaveLength(29)
  expect(other.hand).toHaveLength(21)
  expect(v.hand.some((id) => other.hand.includes(id))).toBe(false)
  expect(() =>
    m.submit({ actor: v.actor, seq: v.seq, move: { kind: 'put', cards: [] } }),
  ).toThrow()
  expect(() => m.submit(m.archive().actions[0])).toThrow()
  expect(m.view()).toEqual(v)
  expect(() => restore({ ...m.archive(), version: 'wrong' })).toThrow()
})
it('工作线程按期返回、取消旧任务、超时回退仍可提交', async () => {
  const pool = new Pool(1)
  try {
    const m = new Match({ size: 5, seed: 923 })
    while (m.view().stage !== 'play' || !m.view().table.length) advance(m)
    const s = m.view()
    const old = pool.request('table', s, 3000)
    const current = pool.request('table', s, 3000)
    expect(await old).toBeNull()
    const hit = await current
    expect(hit?.source).toBe('worker')
    expect(hit?.move).toEqual(decide(s, true))
    const pending = pool.request('seat', s)
    pool.cancel('seat')
    expect(await pending).toBeNull()
    const timeout = await pool.request('seat', s, 0.00001)
    expect(timeout?.source).toBe('fallback')
    m.submit({ actor: s.actor, seq: timeout!.seq, move: timeout!.move })
  } finally {
    pool.close()
  }
})
it('完整枚举 8 张手牌的 70 种四张选法，裁剪不限制手选', () => {
  const hand: Cards = (['H5', 'H6', 'H9', 'H10'] as Face[]).flatMap(copies)
  const cards = [...copies('HJ'), ...copies('HQ')]
  const lead = classify(cards, 'NT')
  const v = {
    ...new Match({ size: 4, seed: 2 }).view(),
    hand: [...hand],
    table: [{ actor: 3, cards, power: [0, 7] }],
  }
  expect(index(hand, 'NT').buckets.get('H')!.sequences).toHaveLength(2)
  expect(options(v, 1)).toHaveLength(1)
  let tested = 0,
    valid = 0
  for (let mask = 0; mask < 256; mask++) {
    const pick = hand.filter((_, i) => mask & (1 << i))
    if (pick.length !== 4) continue
    tested++
    const expected = mask === 15 || mask === 240
    let accepted = true
    try {
      reply(lead, hand, pick)
    } catch {
      accepted = false
    }
    expect(accepted).toBe(expected)
    if (accepted) valid++
  }
  expect([tested, valid]).toEqual([70, 2])
  expect(() => reply(lead, hand, completion(lead, hand))).not.toThrow()
})
it('分支回放覆盖放弃与主动挑战后的最终倍率', () => {
  const m = new Match({ size: 4, seed: 3668339987 })
  while (!m.finished && m.view().stage !== 'offer')
    advance(m, m.view().actor === 0)
  const { actor, seq, stage } = m.view()
  expect(stage).toBe('offer')
  const stop = restore(m.archive())
  stop.submit({ actor, seq, move: { kind: 'offer', yes: false } })
  expect(stop.result!.phase).toBe('won')
  m.submit({ actor, seq, move: { kind: 'offer', yes: true } })
  while (!m.finished) advance(m, m.view().actor === 0)
  expect(['sweep', 'failed']).toContain(m.result!.phase)
  expect(restore(m.archive()).result).toEqual(m.result)
})
it('所有座位经线程池连续提交至结算', async () => {
  const pool = new Pool(2)
  try {
    await Promise.all(
      ([4, 5] as const).map(async (size) => {
        const m = new Match({ size, seed: 505 })
        while (!m.finished) {
          const v = m.view()
          const answer = await pool.request(String(size), v, 3000)
          expect(answer?.source).toBe('worker')
          m.submit({ actor: v.actor, seq: answer!.seq, move: answer!.move })
        }
        expect(restore(m.archive()).history).toEqual(m.history)
      }),
    )
  } finally {
    pool.close()
  }
}, 15000)
