import {
  copies,
  ranks,
  discard,
  type Face,
  type Cards,
} from '../cards/index.ts'
import { index, classify } from '../patterns/index.ts'
import { reply, completion } from '../rules/index.ts'
import { burial, options } from './index.ts'
import { Match } from '../match/index.ts'
import { strictEqual } from 'node:assert'
const dense = ranks.slice(0, 10).flatMap((r) => copies(('H' + r) as Face))
const long = [
  ...dense,
  ...copies('H2'),
  ...copies('S2'),
  ...copies('RJ'),
  ...copies('BJ'),
  'C2:0',
] as const
const mixed = ['H5', 'H6', 'H7', 'H8', 'H10', 'HJ'].flatMap((f) =>
  copies(f as Face),
)
const response = (
  ['HQ', 'HK', 'HA', 'H2', 'S2', 'D2', 'C2', 'RJ', 'BJ'] as Face[]
).flatMap(copies)
const shape = classify(mixed, 'H')
const view = {
  ...new Match({ size: 4, seed: 1 }).view(),
  hand: dense,
  major: 'H' as const,
  stage: 'play' as const,
}
function bench(name: string, run: () => number) {
  const times: number[] = []
  let candidates = 0
  const start = process.memoryUsage().rss
  let peak = start
  for (let i = 0; i < 500; i++) {
    const t = performance.now()
    candidates = run()
    times.push(performance.now() - t)
    peak = Math.max(peak, process.memoryUsage().rss)
  }
  times.sort((a, b) => a - b)
  console.log({
    name,
    candidates,
    p95: times[474],
    peakMiB: peak / 1048576,
    deltaMiB: (peak - start) / 1048576,
  })
}
bench('29 选 8', () => {
  const b = burial(long, 'H', 8)
  strictEqual(discard(long, b.cards).length, 21)
  return b.visited
})
bench('十连对区间', () => index(dense, 'H').buckets.get('M')!.sequences.length)
bench('密集对子候选', () => options(view).length)
bench('多组跟牌', () => {
  const p: Cards = completion(shape, response)
  reply(shape, response, p)
  return index(response, 'H').buckets.get('M')!.sequences.length
})
