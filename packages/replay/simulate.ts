import { Match, type Move } from '../match/index.ts'
import { restore } from './index.ts'
import { decide } from '../ai/index.ts'
import { openSync, writeSync, closeSync } from 'node:fs'
import { deepStrictEqual, ok } from 'node:assert/strict'
const rounds = Number(process.argv[2] ?? 5000)
const skip = Number(process.argv[4] ?? 0)
if (!Number.isSafeInteger(skip) || skip < 0) throw Error('起始序号无效')
if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error('模拟局数无效')
const file = openSync(process.argv[3] ?? 'sandayi.jsonl', 'wx', 0o600)
for (const size of [4, 5] as const) {
  const times: number[] = [],
    profits = Array(size).fill(0)
  let games = 0,
    won = 0
  for (let seed = 1; seed <= Math.ceil(rounds / size); seed++)
    for (let seat = 0; seat < size; seat++) {
      const match = new Match({
        size,
        seed: Math.imul(skip + seed, 0x9e3779b1) >>> 0,
      })
      let move: Move | undefined
      try {
        while (!match.finished) {
          const v = match.view()
          ok(v.seq < 160)
          const t = performance.now()
          move = decide(v, v.actor === seat)
          if (v.actor === seat) times.push(performance.now() - t)
          match.submit({ actor: v.actor, seq: v.seq, move })
        }
        const log = match.archive(),
          copy = restore(log),
          result = match.result!
        deepStrictEqual(copy.history, match.history)
        deepStrictEqual(copy.result, result)
        ok(result.changes.reduce((a, b) => a + b, 0) === 0)
        profits[seat] += result.changes[seat]
        won += Number(result.changes[seat] > 0)
        games++
        writeSync(file, JSON.stringify({ seat, log }) + '\n')
      } catch (e) {
        writeSync(
          file,
          JSON.stringify({ seat, failed: match.archive(), move }) + '\n',
        )
        throw e
      }
    }
  times.sort((a, b) => a - b)
  console.log({
    size,
    games,
    won,
    profits,
    decisions: times.length,
    p95: times[Math.ceil(0.95 * times.length) - 1],
    max: times.at(-1),
  })
}
closeSync(file)
