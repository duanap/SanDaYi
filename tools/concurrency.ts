import { WebSocket } from 'ws'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { strict as check } from 'node:assert'
import type { Board } from '../apps/server/league.ts'
import { decide } from '../packages/ai/index.ts'

const origin = 'http://127.0.0.1:45118'
async function round(desks: number) {
  const path = mkdtempSync(tmpdir() + '/sd-load-')
  const proc = spawn(
    process.execPath,
    ['--import', './tools/profile.ts', 'apps/server/main.ts'],
    {
      env: {
        ...process.env,
        PORT: '45118',
        STORAGE: path + '/league.db',
        PACE: '180',
      },
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    },
  )
  const clients: WebSocket[] = [],
    durations: number[] = []
  let inbound = 0,
    outbound = 0,
    boards = 0
  async function table(size: number) {
    const connections: WebSocket[] = []
    let invite: string | undefined
    for (const alias of ['甲', '乙']) {
      const response = await fetch(origin + '/api/seat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin },
        body: JSON.stringify({ alias, size, stake: 2, invite }),
      })
      check(response.ok)
      invite = (await response.json()).invite
      const conn = new WebSocket('ws://127.0.0.1:45118/live/' + invite, {
        origin,
        headers: { cookie: response.headers.get('set-cookie')!.split(';')[0] },
      })
      clients.push(conn)
      connections.push(conn)
    }
    return new Promise<void>((done, fail) => {
      const expire = setTimeout(() => fail(Error('未完成结算')), 110000)
      const pending = new Map<string, number>(),
        views: Board[] = []
      const commands = ['robots', 'prepare', 'prepare', 'start']
      const finished = new Set<number>()
      let next = 0,
        last = -1
      connections.forEach((conn, seat) => {
        conn.on('error', fail)
        conn.on('message', (raw) => {
          const text = raw.toString()
          inbound += Buffer.byteLength(text)
          const { board, message, accepted } = JSON.parse(text) as {
            board?: Board
            message?: string
            accepted?: string
          }
          if (message) return fail(Error(message))
          if (accepted) {
            durations.push(performance.now() - pending.get(accepted)!)
            pending.delete(accepted)
          }
          if (!board) return
          boards++
          views[seat] = board
          if (board.report?.result) {
            finished.add(seat)
            check.equal(
              board.report.result.changes.reduce((x, y) => x + y, 0),
              0,
            )
            if (finished.size === 2) {
              clearTimeout(expire)
              done()
            }
            return
          }
          if (
            !views[0] ||
            !views[1] ||
            views[0].revision !== views[1].revision ||
            last === board.revision
          )
            return
          last = board.revision
          const actor = board.position?.turn ?? (next === 2 ? 1 : 0)
          if (actor >= 2) return
          const body = board.position
            ? decide(views[actor].position!, true)
            : { kind: commands[next++] }
          const key = crypto.randomUUID()
          const frame = JSON.stringify({
            body,
            key,
            table: invite,
            v: 's1',
            game: board.game,
            revision: last,
          })
          outbound += Buffer.byteLength(frame)
          pending.set(key, performance.now())
          connections[actor].send(frame)
        })
      })
    })
  }
  try {
    await once(proc.stdout!, 'data')
    await Promise.all(
      Array.from({ length: desks }, (_, j) => table(j % 2 ? 5 : 4)),
    )
    const info = once(proc, 'message')
    proc.send('report')
    const [metrics] = await info
    const sql = new Database(path + '/league.db', { readonly: true })
    check.deepEqual(sql.prepare('select count(*) as games from result').get(), {
      games: desks,
    })
    check.deepEqual(
      sql.prepare('select count(*) n,sum(gain) total from balance').get(),
      { n: desks * 4.5, total: 0 },
    )
    sql.close()
    durations.sort((a, b) => a - b)
    console.log(
      JSON.stringify({
        desks,
        boards,
        inbound,
        outbound,
        acks: durations.length,
        latency: [0.5, 0.95, 0.99].map(
          (p) => durations[Math.ceil(p * durations.length) - 1],
        ),
        ...metrics,
      }),
    )
    check(metrics.samples > 0 && metrics.event95 <= 50)
  } finally {
    clients.forEach((c) => c.terminate())
    proc.kill()
    await once(proc, 'exit')
    rmSync(path, { recursive: true })
  }
}
for (const desks of [10, 30, 50]) await round(desks)
