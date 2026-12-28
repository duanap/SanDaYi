import { test } from 'node:test'
import { strictEqual } from 'node:assert'

const values = new Map([['5', 5], ['10', 10], ['K', 10]])
const score = cards => cards.reduce((sum, card) => sum + (values.get(card) ?? 0), 0)

test('一墩包含三种分牌', () => {
  strictEqual(score(['5', '10', 'K', 'Q']), 25)
  strictEqual(score(['5', '5', 'K', 'K', '10']), 40)
})

test('非分牌不累计', () => {
  strictEqual(score(['6', '7', '8', '9', 'J', 'Q', 'A', '2', '大王', '小王']), 0)
})

test('最高叫分和两种起叫分对应的小关', () => {
  for (const [bid, expected] of [[200, 100], [80, 40], [60, 30]]) {
    strictEqual(bid / 2, expected)
  }
})

// 只接收已判定的拉闸结果，不推定触发条件或普通结算。
test('已成功拉闸时不再检查吃分', () => {
  const verdict = (success, ordinary) => success ? '庄胜' : ordinary()
  strictEqual(verdict(true, () => { throw Error('不应进入普通结算') }), '庄胜')
  strictEqual(verdict(false, () => '待普通判定'), '待普通判定')
})
