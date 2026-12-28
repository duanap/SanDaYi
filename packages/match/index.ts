import {
  distribute,
  replayRandom,
  check,
  discard,
  count,
  type Cards,
  type Major,
} from '../cards/index.ts'
import {
  Bidding,
  Reserve,
  inspect,
  reply,
  order,
  contender,
} from '../rules/index.ts'
import { classify, index, type Shape } from '../patterns/index.ts'
import { Ledger } from '../scoring/index.ts'

export type Move =
  | { kind: 'ready' }
  | { kind: 'bid'; amount: number | 'pass' }
  | { kind: 'declare'; major: Major }
  | { kind: 'take' | 'offer'; yes: boolean }
  | { kind: 'put' | 'play'; cards: Cards }
type Action = { actor: number; seq: number; move: Move }
type OnTable = { actor: number; cards: Cards; power: number[] | null }
type Setup = {
  size: 4 | 5
  seed: number
  draws?: number[]
  previous?: number
  base?: number
}
export class Match {
  #config: Setup
  #bids: Bidding
  #reserve?: Reserve
  #ledger?: Ledger
  #hands: Cards[]
  #kitty: Cards
  #major: Major = 'NT'
  #price = 0
  #turn = 0
  #stage: Move['kind'] | 'done' = 'ready'
  #actions: Action[] = []
  #seen: Cards = []
  #table: OnTable[] = []
  #lead?: Shape
  #history: {
    table: OnTable[]
    winner: number
    points: number
    eaten: number
  }[] = []
  #result?: ReturnType<Ledger['final']>
  constructor(config: Setup) {
    const { seed, size, previous, base = 1 } = config
    if (
      !Number.isSafeInteger(seed) ||
      base <= 0 ||
      !Number.isSafeInteger(base * 32)
    )
      throw Error('配置错误')
    this.#config = { ...config }
    let pos = 0
    const random = config.draws
      ? (_limit: number) => config.draws![pos++]
      : replayRandom(seed)
    this.#bids = new Bidding(size, random, previous)
    const { hands, kitty } = distribute(size, random)
    this.#hands = hands
    this.#kitty = kitty
  }
  get finished() {
    return this.#stage === 'done'
  }
  get result() {
    return structuredClone(this.#result)
  }
  get history() {
    return structuredClone(this.#history)
  }
  // 私有存档不进入座位投影
  archive() {
    return structuredClone({
      version: 's10.1',
      config: this.#config,
      actions: this.#actions,
    })
  }
  restart(seed: number) {
    if (!this.finished) throw Error('尚未结束')
    return new Match({
      ...this.#config,
      draws: undefined,
      seed,
      previous: this.#bids.result!.dealer,
    })
  }
  view(actor = this.#turn) {
    if (!this.#hands[actor]) throw Error('座位错误')
    return {
      actor,
      seq: this.#actions.length,
      size: this.#config.size,
      turn: this.#turn,
      stage: this.#stage,
      price: this.#price,
      dealer: this.#bids.result?.dealer,
      major: this.#major,
      hand: this.#stage === 'ready' ? [] : this.#hands[actor].slice(),
      played: this.#seen.slice(),
      table: structuredClone(this.#table),
      score: this.#ledger?.status,
    }
  }
  submit({ actor, seq, move }: Action) {
    if (
      seq !== this.#actions.length ||
      actor !== this.#turn ||
      move.kind !== this.#stage
    )
      throw Error('轮次错误')
    const n = this.#config.size
    switch (move.kind) {
      case 'ready':
        if (++this.#turn === n) {
          this.#turn = this.#bids.first
          this.#stage = 'bid'
        }
        break
      case 'bid': {
        this.#bids.call(actor, move.amount)
        if (move.amount !== 'pass') this.#price = move.amount
        const c = this.#bids.result
        if (c) {
          this.#price = c.bid
          this.#turn = c.dealer
          this.#reserve = new Reserve(
            this.#bids,
            this.#hands[c.dealer],
            this.#kitty,
          )
          this.#stage = 'declare'
        } else this.#turn = this.#bids.next!
        break
      }
      case 'declare':
        this.#reserve!.trump(actor, move.major)
        this.#major = move.major
        this.#stage = 'take'
        break
      case 'take':
        if (typeof move.yes !== 'boolean') throw Error('扣底参数错误')
        this.#reserve!.take(actor, move.yes)
        if (move.yes) {
          this.#hands[actor] = this.#reserve!.view(actor).hand!
          this.#stage = 'put'
        } else this.#start()
        break
      case 'put':
        this.#reserve!.put(actor, move.cards)
        this.#start()
        break
      case 'offer':
        if (typeof move.yes !== 'boolean') throw Error('挑战参数错误')
        this.#ledger!.challenge(move.yes)
        this.#advance()
        break
      case 'play':
        this.#play(actor, move.cards.slice())
        break
      default:
        throw Error('操作无效')
    }
    this.#actions.push({ actor, seq, move: structuredClone(move) })
  }
  #start() {
    const state = this.#reserve!.finish()
    this.#hands[this.#turn] = state.hand
    this.#kitty = state.kitty
    this.#ledger = new Ledger(
      this.#price,
      this.#turn,
      this.#config.size,
      this.#config.base ?? 1,
      state.picked,
    )
    this.#stage = 'play'
  }
  #advance() {
    const ledger = this.#ledger!,
      phase = ledger.status.phase
    if (phase === 'offer') this.#stage = 'offer'
    else if (phase === 'play' || phase === 'challenge') this.#stage = 'play'
    else {
      const all = [...this.#hands.flat(), ...this.#seen, ...this.#kitty]
      check(all)
      if (all.length !== 92 || count(all) !== 200) throw Error('牌组不守恒')
      this.#result = ledger.final(this.#kitty)
      this.#stage = 'done'
    }
  }
  #play(actor: number, cards: Cards) {
    const hand = this.#hands[actor],
      m = this.#major,
      ledger = this.#ledger!
    let power: number[] | null
    if (!this.#table.length) {
      const forced = inspect(
        m,
        { seat: actor, hand, chosen: cards },
        this.#hands.filter((_, i) => i !== actor),
      )
      if (forced) {
        ledger.penalize(actor)
        this.#advance()
        if (this.finished) return
        cards = forced
      }
      const shape = classify(cards, m)
      this.#lead = shape
      power = contender(
        shape,
        shape.key,
        index(cards, m).buckets.get(shape.key)!,
      )
    } else power = reply(this.#lead!, hand, cards)
    this.#hands[actor] = discard(hand, cards)
    this.#table.push({ actor, cards, power })
    this.#turn = (actor + 1) % this.#config.size
    if (this.#table.length === this.#config.size) {
      const winner = this.#table.reduce((a, b) =>
        b.power && order(b.power, a.power!) > 0 ? b : a,
      ).actor
      const pile = this.#table.flatMap((p) => p.cards)
      ledger.trick(winner, pile, !this.#hands[actor].length)
      this.#seen = this.#seen.concat(pile)
      this.#history.push({
        table: this.#table,
        winner,
        points: count(pile),
        eaten: ledger.status.eaten,
      })
      this.#turn = winner
      this.#table = []
      this.#advance()
    }
  }
}
export type Seat = ReturnType<Match['view']>
