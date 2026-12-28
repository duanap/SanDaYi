import { WebSocket } from 'ws'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import type { Board, Past } from '../../apps/server/league.ts'
import { decide } from '../../packages/ai/index.ts'

async function player(
  origin: string,
  size: number,
  alias: string,
  invite?: string,
) {
  const response = await fetch(origin + '/api/seat', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ size, alias, invite, stake: 5 }),
  })
  const { invite: table } = await response.json()
  assert(table)
  const cookie = response.headers.get('set-cookie')!.split(';')[0]
  const wire = new WebSocket(origin.replace(/^http/, 'ws') + '/live/' + table, {
    origin,
    headers: { cookie },
  })
  let board: Board
  const accepted: string[] = []
  const waiters = new Set<() => void>()
  function wait(test: () => boolean) {
    return new Promise<void>((resolve, reject) => {
      if (test()) return resolve()
      const timer = setTimeout(() => reject(Error('未同步 ' + alias)), 5000)
      const notify = () => {
        if (test()) {
          clearTimeout(timer)
          waiters.delete(notify)
          resolve()
        }
      }
      waiters.add(notify)
    })
  }
  wire.on('message', (buffer) => {
    const raw = buffer.toString()
    const data = JSON.parse(raw)
    assert(!data.message, data.message)
    if (data.board) {
      assert(!/draws|kitty|seed|uid|actions/.test(raw))
      board = data.board
    }
    if (data.accepted) accepted.push(data.accepted)
    waiters.forEach((fn) => fn())
  })
  await wait(() => !!board)
  return {
    table,
    wire,
    read: () => board,
    sync: (revision: number) => wait(() => board.revision === revision),
    async send(body: unknown) {
      const key = randomUUID(),
        { game, revision } = board
      const text = JSON.stringify({ v: 's1', key, table, game, revision, body })
      wire.send(text)
      wire.send(text)
      await wait(() => accepted.filter((k) => k === key).length === 2)
      return revision + 1
    },
    async results(): Promise<Past[]> {
      return (await fetch(origin + '/api/past', { headers: { cookie } })).json()
    },
  }
}
export async function online(
  origin: string,
  size: 4 | 5,
  during?: () => Promise<void>,
) {
  const group: Awaited<ReturnType<typeof player>>[] = []
  try {
    for (let i = 0; i < size; i++)
      group.push(await player(origin, size, '玩家' + i, group[0]?.table))
    const sync = async (r: number) =>
      Promise.all(group.map((client) => client.sync(r)))
    await sync(group.at(-1)!.read().revision)
    for (const peer of group) await sync(await peer.send({ kind: 'prepare' }))
    await sync(await group[0].send({ kind: 'start' }))
    await during?.()
    assert.equal(
      new Set(group.flatMap((x) => x.read().position!.hand)).size,
      size === 4 ? 84 : 85,
    )
    let count = 0
    while (!group[0].read().report!.result) {
      assert(++count <= 160)
      const actor = group[0].read().position!.turn,
        client = group[actor],
        v = client.read().position!
      assert.equal(v.actor, actor)
      await sync(await client.send(decide(v, true)))
    }
    const past = await Promise.all(group.map((p) => p.results()))
    assert(past.every((x) => x.length === 1 && x[0].history.length))
    assert.equal(
      past.reduce((sum, x) => sum + x[0].gain, 0),
      0,
    )
    console.log(size, '人独立 WebSocket 完整结算，已验证重发与积分')
  } finally {
    for (const peer of group) peer.wire.close()
  }
}
