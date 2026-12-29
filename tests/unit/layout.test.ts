import { it, expect } from 'vitest'
import { pack, face, lane, weight } from '../../packages/cards/index.ts'
import { sortedHand, divide, position } from '../../apps/web/layout.ts'
for (const major of ['NT', 'D', 'H', 'S', 'C'] as const)
  it('整理后保留全部实体，主牌靠右 ' + major, () => {
    const hand = sortedHand(pack, major)
    expect([...hand].sort()).toEqual([...pack].sort())
    const lanes = hand.map((id) => lane(face(id), major))
    expect(lanes.lastIndexOf('M') - lanes.indexOf('M') + 1).toBe(
      lanes.filter((x) => x === 'M').length,
    )
    expect(lanes).toEqual(
      ['S', 'H', 'C', 'D', 'M'].flatMap((l) => lanes.filter((x) => x === l)),
    )
    expect(
      hand
        .filter((id) => face(id).endsWith('2') && id[0] !== major)
        .map((id) => id[0]),
    ).toEqual(
      ['S', 'S', 'H', 'H', 'C', 'C', 'D', 'D'].filter((s) => s !== major),
    )
    expect(lanes.at(-1)).toBe('M')
    for (const l of new Set(lanes)) {
      const w = hand
        .filter((_, i) => lanes[i] === l)
        .map((id) => weight(face(id), major))
      expect(w).toEqual([...w].sort((a, b) => b - a))
    }
  })
it('双排分界避开对子', () => {
  expect(divide(['H5:0', 'H6:0', 'H6:1', 'H7:0'], true)).toEqual([
    ['H5:0'],
    ['H6:0', 'H6:1', 'H7:0'],
  ])
})
it('按本家旋转座次', () => {
  expect(position(0, 4, 5)).toBe('right')
  expect(position(0, 2, 4)).toBe('top')
})
