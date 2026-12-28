import { expect, it, vi } from 'vitest'
import { League } from '../../apps/server/league.ts'
import type { Request } from '../../packages/protocol/index.ts'
import { decide } from '../../packages/ai/index.ts'
import { randomUUID } from 'node:crypto'

function desk(size: 4 | 5) {
  const l = new League(':memory:', 30000, 2)
  const invite = l.join('0', '东', size, 2)
  for (let j = 1; j < size; j++) l.join(String(j), '牌手' + j, size, 2, invite)
  const read = () => l.read(invite)
  const see = (i = 0) => l.expose(read(), String(i), new Set())!
  function make(body: Request['body']): Request {
    const { revision, game } = read()
    return { v: 's1', table: invite, key: randomUUID(), body, revision, game }
  }
  const send = (actor: number, body: Request['body']) =>
    l.dispatch(String(actor), make(body))
  function begin() {
    for (let j = size - 1; j >= 0; j--) send(j, { kind: 'prepare' })
    send(0, { kind: 'start' })
  }
  return { l, read, see, make, send, begin }
}
it.each([4, 5] as const)(
  '桌面投影私有，%i 人逐步操作和重复提交',
  (size) => {
    const { l, see, make, begin, send } = desk(size)
    try {
      expect(() => send(1, { kind: 'kick', index: 0 })).toThrow()
      begin()
      const players = Array.from({ length: size }, (_, j) => see(j))
      expect(new Set(players.flatMap((x) => x.position!.hand)).size).toBe(
        size === 4 ? 84 : 85,
      )
      expect(JSON.stringify(players[0])).not.toMatch(
        /draws|seed|kitty|actions|uid/,
      )
      let count = 0
      while (!see().report!.result) {
        expect(++count).toBeLessThan(160)
        const who = see().position!.turn
        const action = decide(see(who).position!, false)
        if (action.kind === 'ready') throw Error('重复准备')
        const req = make(
            'cards' in action
              ? { kind: action.kind, cards: [...action.cards] }
              : action,
          ),
          rev = l.dispatch(String(who), req)
        expect(l.dispatch(String(who), req)).toBe(rev)
        expect(() =>
          l.dispatch(String(who), { ...req, key: randomUUID() }),
        ).toThrow()
      }
      expect(
        l.db.prepare('select count(*) c,sum(gain) s from balance').get(),
      ).toEqual({ c: size, s: 0 })
      expect(l.db.prepare('select count(*) c from result').get()).toEqual({
        c: 1,
      })
      const before = see().position!.dealer
      send(0, { kind: 'back' })
      begin()
      expect(see().position!.turn).toBe(before)
    } finally {
      l.stop()
    }
  },
  15000,
)
it('工作线程晚到时不能越过暂停与取消托管，失败事务不推进', async () => {
  const { l, see, send, begin, read } = desk(5)
  try {
    send(0, { kind: 'host', index: 1 })
    expect(() => send(0, { kind: 'robots' })).toThrow()
    send(1, { kind: 'host', index: 0 })
    begin()
    const v = see().position!,
      who = v.turn
    let complete!: () => void
    const started = new Promise<void>((resolve) => {
      vi.spyOn(l.pool, 'request').mockImplementationOnce(
        () =>
          new Promise((done) => {
            complete = () =>
              done({
                seq: v.seq,
                source: 'worker',
                move: { kind: 'bid', amount: 200 },
              })
            resolve()
          }),
      )
    })
    send(who, { kind: 'trust' })
    await started
    send(0, { kind: 'suspend' })
    send(who, { kind: 'trust' })
    complete()
    await new Promise((resolve) => setImmediate(resolve))
    expect(see().position!.seq).toBe(v.seq)
    expect(read().clock).toBeGreaterThan(0)
    send(0, { kind: 'suspend' })
    const state = read()
    l.db.exec(
      "create trigger deny before insert on journal begin select raise(abort,'故障注入');end",
    )
    expect(() => send(who, { kind: 'bid', amount: 200 })).toThrow('故障注入')
    expect(read()).toEqual(state)
  } finally {
    l.stop()
  }
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
it('持久化恢复后计时不重置，已结算快照不会再次派发', () => {
  const root = mkdtempSync(tmpdir() + '/sd-persist-')
  const load = () => new League(root + '/state.sqlite')
  let l = load()
  try {
    const table = l.join('g', '北', 4, 1)
    for (let j = 1; j < 4; j++) l.join('g' + j, '玩家' + j, 4, 1, table)
    const room = () => l.read(table)
    const send = (uid: string, body: Request['body']) => {
      const { revision, game } = room()
      const req: Request = {
        table,
        v: 's1',
        key: randomUUID(),
        game,
        revision,
        body,
      }
      l.dispatch(uid, req)
      return req
    }
    for (const m of room().chairs) send(m!.uid, { kind: 'prepare' })
    send('g', { kind: 'start' })
    const start = room()
    l.stop()
    l = load()
    expect(room().clock).toBe(start.clock)
    expect(room().round).toEqual(start.round)
    let end: Request | undefined,
      uid = ''
    for (let k = 0; k < 155 && room().clock; k++) {
      const d = room()
      uid = d.chairs[l.expose(d, 'g', new Set())!.position!.turn]!.uid
      const a = decide(l.expose(d, uid, new Set())!.position!)
      if (a.kind === 'ready') throw Error()
      end = send(
        uid,
        'cards' in a ? { kind: a.kind, cards: a.cards.slice() } : a,
      )
    }
    expect(room().clock).toBe(0)
    l.stop()
    l = load()
    expect(l.dispatch(uid, end!)).toEqual(room().revision)
    expect(l.db.prepare('select count(*) c from balance').get()).toEqual({
      c: 4,
    })
  } finally {
    l.stop()
    rmSync(root, { recursive: true })
  }
}, 12000)
