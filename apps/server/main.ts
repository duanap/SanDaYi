import Fastify from 'fastify'
import staticFiles from '@fastify/static'
import { randomUUID, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { entry, request } from '../../packages/protocol/index.ts'
import { League, Fault } from './league.ts'

mkdirSync('runtime', { recursive: true })
const league = new League(
  process.env.STORAGE || 'runtime/sandayi.sqlite',
  Number(process.env.CLOCK ?? 35000),
  Number(process.env.PACE ?? 580),
)
const api = Fastify({
  logger: true,
  bodyLimit: 1024,
  disableRequestLogging: true,
})
let accepting = true
process.on('SIGUSR2', () => {
  accepting = false
})
api.get('/status', (_, res) => {
  const pending = league.db
    .prepare(
      "select count(*) as playing from lobby where json_extract(state,'$.clock')<>0 or json_extract(state,'$.paused')=1",
    )
    .get()
  return res
    .status(accepting ? 200 : 503)
    .send({ accepting, ...(pending as { playing: number }) })
})
const sockets = new WebSocketServer({ noServer: true, maxPayload: 3072 })
const channels = new Map<string, Map<string, WebSocket>>()
function authorized(header?: string) {
  const key = header
    ?.split(/; */)
    .find((x) => x.startsWith('sd_session='))
    ?.slice(11)
  if (!key) return
  return (
    league.db.prepare('select uid from login where cookie=?').get(key) as
      | { uid: string }
      | undefined
  )?.uid
}
function local(headers: { origin?: string; host?: string }) {
  return (
    !!headers.host &&
    ['https://', 'http://'].some((s) => headers.origin === s + headers.host)
  )
}
api.addHook('onRequest', async (req, res) => {
  res.header('cache-control', 'no-store')
})
api.post('/api/seat', (req, res) => {
  if (!local(req.headers)) return res.code(403).send({ message: '来源不允许' })
  const input = entry.safeParse(req.body)
  if (!input.success)
    return res.code(400).send({ message: '请核对桌号、昵称和底分' })
  const { alias, size, stake, invite } = input.data
  if (!accepting && !invite)
    return res.code(503).send({ message: '正在维护，暂停开桌' })
  let uid = authorized(req.headers.cookie)
  if (!uid) {
    uid = randomUUID()
    const session = randomBytes(32).toString('base64url')
    league.db.prepare('insert into guest values(?,?)').run(uid, alias)
    league.db.prepare('insert into login values(?,?)').run(session, uid)
    res.header(
      'Set-Cookie',
      `sd_session=${session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${req.headers.origin?.startsWith('https:') ? '; Secure' : ''}`,
    )
  }
  try {
    return { invite: league.join(uid, alias, size, stake, invite) }
  } catch (e) {
    return res
      .code(409)
      .send({ message: e instanceof Fault ? e.message : '暂时无法入座' })
  }
})
api.get('/api/past', (req) => {
  const uid = authorized(req.headers.cookie)
  if (!uid) return []
  const rows = league.db
    .prepare(
      'select detail,gain from balance b join result using(invite,game) where uid=? order by b.rowid desc limit 20',
    )
    .all(uid) as { detail: string; gain: number }[]
  return rows.map((r) => ({ ...JSON.parse(r.detail), gain: r.gain }))
})
league.notify = (code) => {
  const map = channels.get(code)
  if (!map?.size) return
  let room
  try {
    room = league.read(code)
  } catch (e) {
    if (!(e instanceof Fault)) throw e
  }
  for (const [uid, w] of map) {
    const board = room && league.expose(room, uid, new Set(map.keys()))
    if (!board) {
      map.delete(uid)
      w.close(4100, '已离开牌桌')
    } else if (w.readyState === 1) w.send(JSON.stringify({ board }))
  }
}
api.server.on('upgrade', (req, sock, head) => {
  const code = /^\/live\/([A-Z0-9]{6})$/.exec(req.url ?? '')?.[1],
    uid = authorized(req.headers.cookie)
  if (
    !code ||
    !uid ||
    !local(req.headers) ||
    !league.db
      .prepare('select 1 from occupation where invite=? and uid=?')
      .get(code, uid)
  )
    return sock.destroy()
  sockets.handleUpgrade(req, sock, head, (w) => {
    const map = channels.get(code) ?? new Map<string, WebSocket>()
    channels.set(code, map)
    const old = map.get(uid)
    map.set(uid, w)
    old?.close(4101, '本座位由新标签控制')
    w.on('error', () => w.terminate())
    w.on('close', () => {
      if (map.get(uid) !== w) return
      map.delete(uid)
      if (!map.size) channels.delete(code)
      else league.notify(code)
    })
    w.on('message', (data) => {
      if (map.get(uid) !== w) return
      try {
        const envelope = JSON.parse(data.toString())
        if (envelope?.v !== 's1') throw new Fault('版本过期，请刷新网页')
        const input = request.safeParse(envelope)
        if (!input.success || input.data.table !== code)
          throw new Fault('消息未通过校验')
        if (!accepting && input.data.body.kind === 'start')
          throw new Fault('维护期间不能开始对局')
        const revision = league.dispatch(uid, input.data)
        w.send(JSON.stringify({ accepted: input.data.key, revision }))
      } catch (e) {
        w.send(
          JSON.stringify({
            message: e instanceof Fault ? e.message : '指令未执行',
          }),
        )
      }
    })
    league.notify(code)
  })
})
sockets.on('headers', (values) => values.push('Cache-Control: no-store'))
api.addHook('onSend', async (req, res, payload) => {
  const versioned =
    /^\/assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(css|js)$/.test(req.url)
  res.header(
    'cache-control',
    versioned && res.statusCode === 200
      ? 'public,max-age=31536000,immutable'
      : 'no-store',
  )
  return payload
})
await api.register(staticFiles, {
  root: resolve('apps/web/dist'),
  cacheControl: false,
})
await api.listen({ port: Number(process.env.PORT ?? 3814), host: '127.0.0.1' })
