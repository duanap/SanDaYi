import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { strict as check } from 'node:assert'
import { WebSocket } from 'ws'
import DB from 'better-sqlite3'
import { online } from '../tests/browser/network.ts'

mkdirSync('runtime', { recursive: true })
const stage = mkdtempSync(resolve('runtime/s18-')),
  blue = join(stage, 'blue'),
  green = join(stage, 'green')
const old = 'ec70ddee03ba0e674abe08207dc61c06bf4529a8'
const files = ['apps', 'packages', 'package.json', 'pnpm-lock.yaml', 'docs']
mkdirSync(blue)
mkdirSync(green)
execFileSync('git', [
  'archive',
  '--output=' + stage + '/previous.tar',
  old,
  ...files,
])
execFileSync('tar', ['-C', blue, '-xf', stage + '/previous.tar'])
files.forEach((f) => cpSync(f, join(green, f), { recursive: true }))
function hash(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
for (const dir of [green, blue]) {
  symlinkSync(resolve('node_modules'), dir + '/node_modules')
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', 'apps/web'], {
    cwd: dir,
  })
}
const assets = [
  'index.html',
  ...readdirSync(green + '/apps/web/dist/assets').map((f) => 'assets/' + f),
]
const hashes = assets.map((f) => {
  const file = 'apps/web/dist/' + f
  check.equal(hash(file), hash(join(green, file)))
  return [f, hash(file)]
})
writeFileSync(stage + '/web.json', JSON.stringify(hashes))
const live = stage + '/live.db',
  saved = stage + '/saved.db',
  test = stage + '/test.db',
  updated = stage + '/updated.db'
let running: ChildProcess | undefined
async function up(folder: string, storage: string) {
  const port = folder === blue ? 47181 : 47182
  running = fork('apps/server/main.ts', {
    silent: true,
    cwd: folder,
    env: { ...process.env, PORT: String(port), STORAGE: storage },
  })
  running.stderr!.pipe(process.stderr)
  await once(running.stdout!, 'data', { signal: AbortSignal.timeout(10000) })
  return 'http://127.0.0.1:' + port
}
async function down() {
  if (!running || running.exitCode !== null || running.signalCode) return
  const closed = once(running, 'exit')
  running.kill('SIGTERM')
  await closed
}
function audit(file: string, version: number, n: number) {
  const sql = new DB(file, { readonly: true })
  try {
    check.equal(sql.pragma('integrity_check', { simple: true }), 'ok')
    check.deepEqual(sql.prepare('select max(v) v from schema_history').get(), {
      v: version,
    })
    check.deepEqual(sql.prepare('select count(*) n from result').get(), { n })
    check.equal(
      sql
        .prepare(
          'select invite,game from balance group by invite,game having sum(gain)=0 and count(*) in (4,5)',
        )
        .all().length,
      n,
    )
  } finally {
    sql.close()
  }
}
async function save(to: string) {
  const db = new DB(live)
  try {
    await db.backup(to)
  } finally {
    db.close()
  }
}
try {
  const original = await up(blue, live)
  await online(original, 5)
  await down()
  await save(saved)
  audit(saved, 1, 1)
  cpSync(saved, test)
  const restore = await up(blue, test)
  await online(restore, 4)
  await down()
  audit(test, 1, 2)
  const base = await up(green, live)
  check((await fetch(base + '/status')).ok)
  audit(live, 2, 1)
  for (const endpoint of ['/', '/api/past', ...assets.map((x) => '/' + x)]) {
    const response = await fetch(base + endpoint)
    check(response.ok)
    const control = response.headers.get('cache-control')
    if (endpoint.startsWith('/assets/')) check(control?.includes('immutable'))
    else check.equal(control, 'no-store')
  }
  const seat = () =>
    fetch(base + '/api/seat', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ alias: '版本验证', size: 5, stake: 2 }),
    })
  const page = await seat(),
    { invite } = await page.json()
  const wire = new WebSocket(base.replace('http', 'ws') + '/live/' + invite, {
    origin: base,
    headers: { cookie: page.headers.getSetCookie()[0].split(';')[0] },
  })
  await once(wire, 'message')
  wire.send('{"v":"s0"}')
  check.match(
    JSON.parse(String((await once(wire, 'message'))[0])).message,
    /刷新/,
  )
  wire.close()
  await online(base, 4, async () => {
    running!.kill('SIGUSR2')
    await sleep(100)
    const status = await fetch(base + '/status')
    check.equal(status.status, 503)
    check.equal((await status.json()).playing, 1)
    check.equal((await seat()).status, 503)
  })
  check.equal((await (await fetch(base + '/status')).json()).playing, 0)
  await down()
  await save(updated)
  audit(updated, 2, 2)
  // 用新快照的隔离副本切回上一版本，确认迁移后写入的数据没有丢失。
  const reverted = stage + '/rollback.db'
  cpSync(updated, reverted)
  const previous = await up(blue, reverted)
  audit(reverted, 2, 2)
  await online(previous, 5)
  await down()
  audit(reverted, 2, 3)
  console.log(
    '迁移、恢复、排空、切换与回退通过',
    stage,
    hashes,
    hash(saved),
    hash(updated),
  )
} finally {
  await down()
}
