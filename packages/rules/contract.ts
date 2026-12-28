import {
  randomIndex,
  suits,
  check,
  discard,
  type Cards,
  type Major,
} from '../cards/index.ts'
export type Contract = { dealer: number; bid: number; size: 4 | 5 }
// 座号按逆时针递增，队列中只保留仍有资格的玩家。
export class Bidding {
  readonly size: 4 | 5
  readonly first: number
  #queue: number[]
  #best?: Contract
  #closed = false
  constructor(
    size: 4 | 5,
    random: (limit: number) => number,
    previous?: number,
  ) {
    if (size !== 4 && size !== 5) throw Error('人数错误')
    this.size = size
    this.first = previous ?? randomIndex(random, size)
    if (!Number.isInteger(this.first) || this.first < 0 || this.first >= size)
      throw Error('首叫座位错误')
    this.#queue = Array.from(
      { length: size },
      (_, i) => (this.first + i) % size,
    )
  }
  get next() {
    return this.#closed ? null : this.#queue[0]
  }
  get result() {
    return this.#closed && this.#best ? { ...this.#best } : null
  }
  call(seat: number, offer: number | 'pass') {
    if (this.#closed || seat !== this.next) throw Error('不允许叫分')
    const min = this.size === 4 ? 80 : 60
    if (offer !== 'pass') {
      if (
        offer % 5 !== 0 ||
        offer > 200 ||
        offer < min ||
        offer <= (this.#best?.bid ?? 0)
      )
        throw Error('不合法档位')
      this.#best = { dealer: seat, bid: offer, size: this.size }
      this.#queue.push(seat)
    }
    this.#queue.shift()
    if (!this.#queue.length)
      this.#best = { dealer: this.first, bid: min, size: this.size }
    this.#closed =
      offer === 200 || Boolean(this.#best && this.#queue.length <= 1)
  }
}

export class Reserve {
  readonly contract: Contract
  #trump?: Major
  #mode: 'declare' | 'decision' | 'return' | 'complete' = 'declare'
  #picked = false
  #cards: Cards
  #kitty: Cards
  constructor(bidding: Bidding, hand: Cards, kitty: Cards) {
    const result = bidding.result
    if (
      !result ||
      hand.length !== (result.size === 4 ? 21 : 17) ||
      kitty.length !== (result.size === 4 ? 8 : 7)
    )
      throw Error('不能取底')
    check([...hand, ...kitty])
    this.contract = Object.freeze(result)
    this.#cards = hand.slice()
    this.#kitty = kitty.slice()
  }
  #require(actor: number, stage: string) {
    if (actor !== this.contract.dealer || this.#mode !== stage)
      throw Error('操作阶段或身份不符')
  }
  trump(actor: number, m: Major) {
    this.#require(actor, 'declare')
    if (m !== 'NT' && !suits.includes(m)) throw Error('主花色无效')
    this.#trump = m
    this.#mode = 'decision'
  }
  take(actor: number, pick: boolean) {
    this.#require(actor, 'decision')
    this.#picked = pick
    if (pick) this.#cards = [...this.#cards, ...this.#kitty]
    this.#mode = pick ? 'return' : 'complete'
  }
  put(actor: number, ids: Cards) {
    this.#require(actor, 'return')
    if (ids.length !== this.#kitty.length) throw Error('埋牌数量错误')
    this.#cards = discard(this.#cards, ids)
    this.#kitty = ids.slice()
    this.#mode = 'complete'
  }
  view(actor: number) {
    const owner = actor === this.contract.dealer
    return {
      stage: this.#mode,
      major: this.#trump,
      hand: owner ? this.#cards.slice() : undefined,
      kitty: owner && this.#picked ? this.#kitty.slice() : undefined,
    }
  }
  // 仅供离线裁判读取。玩家投影必须使用 view。
  finish() {
    if (this.#mode !== 'complete' || !this.#trump) throw Error('尚未定底')
    return {
      major: this.#trump,
      hand: this.#cards.slice(),
      kitty: this.#kitty.slice(),
      picked: this.#picked,
    }
  }
}
