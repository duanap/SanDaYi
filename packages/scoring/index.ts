import { count, check, type Cards } from '../cards/index.ts'

export function threshold(bid: number) {
  if (bid % 5 !== 0 || bid < 60 || bid > 200) throw Error('叫分无效')
  return Math.ceil(bid / 10) * 5
}
const multipliers = {
  won: 1,
  lost: -1,
  below: -2,
  bald: -4,
  sweep: 4,
  failed: -2,
}
type Result = keyof typeof multipliers
type Phase = 'play' | 'offer' | 'challenge' | Result
export class Ledger {
  #phase: Phase = 'play'
  #taken = 0
  #offset = 0
  #perfect = true
  #played: Cards = []
  readonly gate: number
  readonly bid: number
  readonly dealer: number
  readonly seats: 4 | 5
  readonly base: number
  readonly picked: boolean
  constructor(
    bid: number,
    dealer: number,
    seats: 4 | 5,
    base: number,
    picked: boolean,
  ) {
    this.bid = bid
    this.dealer = dealer
    this.seats = seats
    this.base = base
    this.picked = picked

    this.gate = threshold(bid)
    if (
      ![4, 5].includes(seats) ||
      !Number.isInteger(dealer) ||
      dealer < 0 ||
      dealer >= seats ||
      bid < (seats === 4 ? 80 : 60) ||
      base <= 0 ||
      !Number.isSafeInteger(base * 32)
    )
      throw Error('结算参数错误')
  }
  get status() {
    return {
      phase: this.#phase,
      captured: this.#taken,
      penalty: this.#offset,
      eaten: this.#taken + this.#offset,
    }
  }
  #active() {
    if (this.#phase !== 'play' && this.#phase !== 'challenge')
      throw Error('本阶段不能出牌')
  }
  penalize(offender: number) {
    this.#active()
    if (!Number.isInteger(offender) || offender < 0 || offender >= this.seats)
      throw Error('座位错误')
    this.#offset += offender === this.dealer ? -20 : 20
    if (offender !== this.dealer && this.status.eaten >= this.bid)
      this.#phase = 'won'
  }
  challenge(yes: boolean) {
    if (this.#phase !== 'offer') throw Error('不可挑战')
    this.#phase = yes ? 'challenge' : 'won'
  }
  trick(winner: number, table: Cards, last: boolean) {
    this.#active()
    if (
      !Number.isInteger(winner) ||
      winner < 0 ||
      winner >= this.seats ||
      !table.length ||
      table.length % this.seats
    )
      throw Error('墩数据无效')
    const seen = [...this.#played, ...table]
    check(seen)
    this.#played = seen
    if (winner === this.dealer) this.#taken += count(table)
    else this.#perfect = false
    const total = this.status.eaten
    if (this.#phase === 'challenge' && !this.#perfect) this.#phase = 'failed'
    else if (last && this.#perfect) this.#phase = 'sweep'
    else if (this.#phase !== 'challenge') {
      if (total >= this.bid) this.#phase = this.#perfect ? 'offer' : 'won'
      else if (last)
        this.#phase = total <= 0 ? 'bald' : total < this.gate ? 'below' : 'lost'
    }
  }
  final(kitty: Cards) {
    if (
      this.#phase === 'offer' ||
      this.#phase === 'play' ||
      this.#phase === 'challenge'
    )
      throw Error('尚未结束')
    check([...this.#played, ...kitty])
    if (kitty.length !== (this.seats === 4 ? 8 : 7)) throw Error('底牌数量错误')
    const rate = multipliers[this.#phase],
      factor = this.picked ? 1 : 2
    const amount = rate * this.base * factor
    const reserve = this.#phase === 'sweep' ? count(kitty) : 0
    return {
      ...this.status,
      bid: this.bid,
      gate: this.gate,
      base: this.base,
      reserve,
      total: this.status.eaten + reserve,
      factor,
      multiplier: Math.abs(rate),
      changes: Array.from({ length: this.seats }, (_, seat) =>
        seat === this.dealer ? amount * (this.seats - 1) : -amount,
      ),
    }
  }
}
