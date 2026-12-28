import SQL from 'better-sqlite3'
import { randomInt, randomUUID } from 'node:crypto'
import { Match, type Move } from '../../packages/match/index.ts'
import { restore } from '../../packages/replay/index.ts'
import type { Request } from '../../packages/protocol/index.ts'
import { Pool } from '../../packages/ai/pool.ts'
type Chair = {
  uid: string
  alias: string
  machine: boolean
  prepared: boolean
  trust: boolean
}
type Desk = {
  invite: string
  chairs: (Chair | null)[]
  owner: number
  size: 4 | 5
  stake: number
  game: number
  revision: number
  previous?: number
  clock: number
  paused: boolean
  removed: boolean
  round?: ReturnType<Match['archive']>
}
const chair = (uid: string, alias: string, machine = false): Chair => ({
  uid,
  alias,
  machine,
  prepared: machine,
  trust: machine,
})
export class Fault extends Error {}
function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Fault(message)
}
export function summary(m: Match) {
  const view = m.view()
  return {
    history: m.history,
    result: m.result,
    major: view.major,
    dealer: view.dealer,
    price: view.price,
    bids: m
      .archive()
      .actions.flatMap(({ actor, move }) =>
        move.kind === 'bid' ? [{ actor, amount: move.amount }] : [],
      ),
  }
}
export type Past = ReturnType<typeof summary> & {
  aliases: string[]
  gain: number
  game: number
  invite: string
}
export class League {
  db: SQL.Database
  pool = new Pool(2)
  #timers = new Map<string, NodeJS.Timeout>()
  // 只复用与已提交序号一致的裁判。执行动作前摘除，回滚时从库重建。
  #current = new Map<string, { game: number; revision: number; match: Match }>()
  #state(d: Desk) {
    const saved = this.#current.get(d.invite)
    if (saved && saved.game === d.game && saved.revision === d.revision)
      return saved.match
    const match = restore(d.round!)
    if (!match.finished)
      this.#current.set(d.invite, { game: d.game, revision: d.revision, match })
    return match
  }
  #turn: number
  #pace: number
  #stopped = false
  notify: (code: string) => void = () => {}
  constructor(filename: string, turn = 35000, pace = 580) {
    this.#turn = turn
    this.#pace = pace
    const db = (this.db = new SQL(filename))
    db.pragma('journal_mode=WAL')
    db.exec(`
 create table if not exists schema_history(v integer primary key);
 insert or ignore into schema_history values (1);
 create table if not exists guest(uid text primary key, alias text);
 create table if not exists login(cookie text primary key,uid text);
 create table if not exists lobby(invite text primary key,revision integer,state text);
 create table if not exists occupation(invite text,uid text,position integer,primary key(invite,uid));
 create table if not exists snapshot(invite text,game integer,data text,primary key(invite,game));
 create table if not exists journal(invite text,game integer,seq integer,action text,primary key(invite,game,seq));
 create table if not exists response(key text primary key,uid text,request text,revision integer);
 create table if not exists result(invite text,game integer,detail text,primary key(invite,game));
 create table if not exists balance(invite text,game integer,position integer,uid text,gain integer,primary key(invite,game,position));`)
    db.transaction(() => {
      db.exec(
        'create index if not exists balance_by_uid on balance(uid); insert or ignore into schema_history values (2)',
      )
    })()
    for (const row of db.prepare('select invite from lobby').all() as {
      invite: string
    }[])
      this.#schedule(row.invite)
  }
  stop() {
    this.#stopped = true
    for (const t of this.#timers.values()) clearTimeout(t)
    this.pool.close()
    this.db.close()
  }
  read(code: string) {
    const row = this.db
      .prepare('select state from lobby where invite=?')
      .get(code) as { state: string } | undefined
    requireThat(row, '无此房号')
    const d: Desk = JSON.parse(row.state)
    if (d.game) {
      const snapshot = this.db
        .prepare('select data from snapshot where invite=? and game=?')
        .get(code, d.game) as { data: string } | undefined
      if (snapshot) d.round = JSON.parse(snapshot.data)
    }
    return d
  }
  #write(d: Desk, m?: Match, receipt?: { uid: string; packet: Request }) {
    const { round, ...info } = d
    const db = this.db
    db.transaction(() => {
      info.revision++
      if (info.removed)
        db.prepare('delete from lobby where invite=?').run(info.invite)
      else
        db.prepare('insert or replace into lobby values(?,?,?)').run(
          info.invite,
          info.revision,
          JSON.stringify(info),
        )
      db.prepare('delete from occupation where invite=?').run(d.invite)
      if (!d.removed)
        d.chairs.forEach((p, i) => {
          if (p)
            db.prepare('insert into occupation values(?,?,?)').run(
              d.invite,
              p.uid,
              i,
            )
        })
      if (receipt)
        db.prepare('insert into response values(?,?,?,?)').run(
          receipt.packet.key,
          receipt.uid,
          JSON.stringify(receipt.packet),
          info.revision,
        )
      if (!m) return
      const rec = m.archive()
      db.prepare('insert or replace into snapshot values(?,?,?)').run(
        d.invite,
        d.game,
        JSON.stringify(rec),
      )
      for (const event of rec.actions.slice(round?.actions.length ?? 0))
        db.prepare('insert into journal values(?,?,?,?)').run(
          d.invite,
          d.game,
          event.seq,
          JSON.stringify(event),
        )
      if (m.finished) {
        db.prepare('insert into result values(?,?,?)').run(
          d.invite,
          d.game,
          JSON.stringify({
            ...summary(m),
            aliases: d.chairs.map((c) => c!.alias),
            invite: d.invite,
            game: d.game,
          }),
        )
        m.result!.changes.forEach((gain, i) =>
          db
            .prepare('insert into balance values(?,?,?,?,?)')
            .run(d.invite, d.game, i, d.chairs[i]!.uid, gain),
        )
      }
    })()
    if (m && !m.finished && !d.removed)
      this.#current.set(d.invite, {
        game: d.game,
        revision: info.revision,
        match: m,
      })
    else this.#current.delete(d.invite)
    this.#schedule(d.invite, d.removed)
    this.notify(d.invite)
    return info.revision
  }
  join(uid: string, alias: string, size: 4 | 5, stake: number, code?: string) {
    if (code) {
      const d = this.read(code)
      if (d.chairs.some((c) => c?.uid === uid)) return code
      const free = d.chairs.indexOf(null)
      requireThat(!d.round && free >= 0, '此桌已满或正在对局')
      d.chairs[free] = chair(uid, alias)
      this.#write(d)
      return code
    }
    let invite: string
    do {
      invite = Array.from(
        { length: 6 },
        () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)],
      ).join('')
    } while (
      this.db
        .prepare(
          'select 1 from lobby where invite=? union select 1 from result where invite=?',
        )
        .get(invite, invite)
    )
    const chairs = Array<Chair | null>(size).fill(null)
    chairs[0] = chair(uid, alias)
    this.#write({
      invite,
      chairs,
      size,
      owner: 0,
      stake,
      revision: 0,
      game: 1,
      clock: 0,
      paused: false,
      removed: false,
    })
    return invite
  }
  #play(d: Desk, m: Match, actor: number, move: Move, auto = false) {
    const v = m.view()
    requireThat(
      !m.finished && !d.paused && actor === v.turn,
      '不在你的操作阶段',
    )
    if (!auto)
      requireThat(
        !d.chairs[actor]!.trust && d.clock > Date.now(),
        '已超时或托管中',
      )
    try {
      this.#current.delete(d.invite)
      m.submit({ actor, seq: v.seq, move })
    } catch (e) {
      throw new Fault(e instanceof Error ? e.message : '不可出牌')
    }
    d.clock = m.finished ? 0 : Date.now() + this.#turn
  }
  dispatch(uid: string, packet: Request) {
    const cached = this.db
      .prepare('select * from response where key=?')
      .get(packet.key) as
      | { request: string; uid: string; revision: number }
      | undefined
    if (cached) {
      requireThat(
        cached.uid === uid && cached.request === JSON.stringify(packet),
        '指令编号重复',
      )
      return cached.revision
    }
    const d = this.read(packet.table),
      i = d.chairs.findIndex((p) => p?.uid === uid),
      p = d.chairs[i],
      b = packet.body
    requireThat(
      p && d.revision === packet.revision && packet.game === d.game,
      '座位或版本已变化',
    )
    const host = () => requireThat(d.owner === i, '需要房主权限')
    const m = d.round ? this.#state(d) : undefined
    let changed: Match | undefined
    switch (b.kind) {
      case 'prepare':
        requireThat(!m, '已开局')
        p.prepared = !p.prepared
        break
      case 'robots':
        host()
        requireThat(!m, '对局中不能补位')
        d.chairs = d.chairs.map(
          (c, k) => c ?? chair(randomUUID(), '云雀' + (k + 1), true),
        )
        break
      case 'kick':
      case 'exit': {
        if (b.kind === 'kick') host()
        const x = b.kind === 'kick' ? b.index : i
        requireThat(
          !m && d.chairs[x] && x !== d.owner,
          '不能移除该座位，请先结束对局或移交房主',
        )
        d.chairs[x] = null
        break
      }
      case 'host':
        host()
        requireThat(
          d.chairs[b.index] && !d.chairs[b.index]!.machine,
          '请选择真人',
        )
        d.owner = b.index
        break
      case 'dismiss':
        host()
        requireThat(!m || m.finished, '请完成本局')
        d.removed = true
        break
      case 'start': {
        host()
        requireThat(!m && d.chairs.every((c) => c?.prepared), '需全员准备')
        const draws = d.previous === undefined ? [randomInt(d.size)] : []
        for (let k = 92; k > (d.size === 4 ? 8 : 7); k--)
          draws.push(randomInt(k))
        changed = new Match({
          size: d.size,
          seed: 0,
          draws,
          previous: d.previous,
          base: d.stake,
        })
        for (let j = 0; j < d.size; j++)
          changed.submit({ actor: j, seq: j, move: { kind: 'ready' } })
        d.clock = Date.now() + this.#turn
        break
      }
      case 'back':
        host()
        requireThat(m?.finished, '还未结算')
        d.previous = m.view().dealer
        d.game++
        for (const c of d.chairs)
          if (c && !c.machine) {
            c.prepared = false
            c.trust = false
          }
        break
      case 'suspend':
        host()
        requireThat(m && !m.finished, '当前不可暂停')
        d.clock = d.paused
          ? Date.now() + d.clock
          : Math.max(0, d.clock - Date.now())
        d.paused = !d.paused
        break
      case 'trust':
        requireThat(m && !m.finished, '不可托管')
        p.trust = !p.trust
        break
      default:
        requireThat(m, '尚未开局')
        this.#play(d, m, i, b)
        changed = m
    }
    return this.#write(d, changed, { uid, packet })
  }
  #schedule(code: string, removed = false) {
    clearTimeout(this.#timers.get(code))
    this.#timers.delete(code)
    this.pool.cancel(code)
    if (removed) return
    const d = this.read(code)
    if (!d.round || d.paused || !d.clock) return
    const match = this.#state(d),
      view = match.view(),
      actor = view.actor
    const wait = d.chairs[actor]!.trust
      ? this.#pace
      : Math.max(0, d.clock - Date.now())
    this.#timers.set(
      code,
      setTimeout(async () => {
        try {
          const response = await this.pool.request(code, view)
          if (!response || this.#stopped) return
          const fresh = this.read(code)
          if (
            fresh.revision !== d.revision ||
            fresh.game !== d.game ||
            response.seq !== view.seq
          )
            return
          fresh.chairs[actor]!.trust = true
          this.#play(fresh, match, actor, response.move, true)
          this.#write(fresh, match)
        } catch {
          if (!this.#stopped) console.error('本回合自动行动未提交')
        }
      }, wait),
    )
  }
  expose(d: Desk, uid: string, connected: Set<string>) {
    const mine = d.chairs.findIndex((c) => c?.uid === uid)
    if (mine < 0) return null
    const m = d.round ? this.#state(d) : undefined
    return {
      mine,
      owner: d.owner,
      invite: d.invite,
      stake: d.stake,
      revision: d.revision,
      game: d.game,
      paused: d.paused,
      clock: d.clock,
      serverTime: Date.now(),
      seats: d.chairs.map(
        (c) =>
          c && {
            alias: c.alias,
            prepared: c.prepared,
            trust: c.trust,
            machine: c.machine,
            online: c.machine || connected.has(c.uid),
          },
      ),
      position: m?.view(mine),
      report: m ? summary(m) : undefined,
    }
  }
}
export type Board = NonNullable<ReturnType<League['expose']>>
