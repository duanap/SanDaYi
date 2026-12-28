import { it, expect } from 'vitest'
import {
  pack,
  check,
  copies,
  count,
  discard,
  type Id,
  type Cards,
  type Face,
} from '../../packages/cards/index.ts'
import { inspect, resolve, reply } from '../../packages/rules/index.ts'
import { classify } from '../../packages/patterns/index.ts'
import { Ledger } from '../../packages/scoring/index.ts'

it('五人未看底，完整 17 张逐墩打完，末墩自动拉闸', () => {
  const kitty: Id[] = [...copies('BJ'), ...copies('RJ'), 'H2:1', 'C2:1', 'D2:1']
  const opening: Id[] = ['H2:0', 'S2:0', 'S2:1', 'C2:0', 'D2:0']
  const rows: Cards[][] = [opening.map((id) => [id])]
  for (const s of ['H', 'S', 'D', 'C'] as const) {
    rows.push([
      copies(`${s}9`),
      copies(`${s}5`),
      copies(`${s}6`),
      copies(`${s}7`),
      copies(`${s}8`),
    ])
    rows.push([
      copies(`${s}A`),
      copies(`${s}10`),
      copies(`${s}J`),
      copies(`${s}Q`),
      copies(`${s}K`),
    ])
  }
  const hands = opening.map((_, i) => rows.flatMap((r) => r[i]))
  expect([...hands.flat(), ...kitty].sort()).toEqual(pack.slice().sort())
  const ledger = new Ledger(200, 0, 5, 1, false)
  for (const [i, row] of rows.entries()) {
    const plays = row.map((chosen, seat) => ({
      seat,
      chosen,
      hand: hands[seat],
    }))
    expect(inspect('H', plays[0], hands.slice(1))).toBeNull()
    const win = resolve('H', plays)
    expect(win).toBe(0)
    ledger.trick(win, row.flat(), i === rows.length - 1)
    row.forEach((chosen, s) => (hands[s] = discard(hands[s], chosen)))
  }
  expect(hands.flat()).toEqual([])
  expect(ledger.final(kitty)).toMatchObject({
    total: 200,
    phase: 'sweep',
    changes: [32, -8, -8, -8, -8],
  })
})
it('135 分叫分的两侧', () => {
  for (const [goal, phase] of [
    [65, 'below'],
    [70, 'lost'],
  ] as const) {
    const ten = pack.filter((id) => count([id]) === 10)
    const zero = pack.filter((id) => !count([id]))
    const table =
      goal === 65
        ? [...ten.slice(0, 6), 'D5:0' as Id, zero[0]]
        : [...ten.slice(0, 7), zero[0]]
    check(table)
    const l = new Ledger(135, 1, 4, 1, true)
    l.trick(1, table, false)
    l.trick(2, zero.slice(1, 5), true)
    expect(l.status).toMatchObject({ phase, eaten: goal })
  }
})
it('庄家挑战并赢到末墩，底牌分单列', () => {
  const book = new Ledger(60, 2, 5, 1, true)
  const tens = pack.filter((id) => count([id]) === 10),
    rest = pack.filter((id) => !count([id]))
  book.trick(2, tens.slice(0, 10), false)
  book.challenge(true)
  book.trick(2, rest.slice(0, 5), true)
  expect(book.final([...tens.slice(10), rest[5]])).toMatchObject({
    captured: 100,
    reserve: 60,
    total: 160,
    phase: 'sweep',
  })
})
it('特殊序列不误认连续级数，散对不能毙三级', () => {
  const sets = (...fs: Face[]) => fs.flatMap(copies)
  const h = sets('H5', 'H7', 'H9')
  expect(reply(classify(sets('C5', 'C6', 'C7'), 'H'), h, h)).toBeNull()
  expect(classify(sets('HK', 'HA', 'H2'), 'H').trains[0].members).toEqual([
    'HK',
    'HA',
  ])
})
