import { online } from './network.ts'
import { chromium, type Page } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { strict as check } from 'node:assert'
import { once } from 'node:events'
const dir = mkdtempSync(tmpdir() + '/sd-browser-')
async function start() {
  const child = spawn(process.execPath, ['apps/server/main.ts'], {
    env: {
      ...process.env,
      STORAGE: dir + '/league.db',
      PORT: '43814',
      CLOCK: '180000',
      PACE: '95',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await once(child.stdout, 'data')
  return child
}
const app = 'http://127.0.0.1:43814'
let service = await start()
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const feedback: number[] = []
const faults: string[] = []
const press = (p: Page, text: string) =>
  p.getByRole('button', { name: text, exact: true }).click()
async function rack(p: Page, length: number) {
  await p.waitForFunction(
    (n) => document.querySelectorAll('.row button').length === n,
    length,
  )
  const active = p.locator('[aria-pressed=true]')
  const ids = () =>
    active.evaluateAll((nodes) =>
      nodes.map((x) => x.getAttribute('data-id')).sort(),
    )
  const double = length >= 24
  check.equal(await p.locator('.row').count(), double ? 2 : 1)
  for (const resolution of [
    '568x320',
    '667x375',
    '740x360',
    '844x390',
    '920x419',
    '1280x720',
    '1366x768',
    '1920x1080',
  ]) {
    const [width, height] = resolution.split('x').map(Number)
    await p.setViewportSize({ width, height })
    for (let mode = 0; mode < 2; mode++) {
      const points = await p.locator('.row button').evaluateAll((nodes) =>
        nodes.map((el) => {
          const r = el.getBoundingClientRect(),
            x = r.left + 5,
            y = r.top + 21
          return {
            x,
            y,
            visible:
              r.bottom <= innerHeight + 1 &&
              el.contains(document.elementFromPoint(x, y)),
          }
        }),
      )
      check(
        points.every((t) => t.visible),
        resolution + JSON.stringify(points.filter((x) => !x.visible)),
      )
      const first = points[0],
        last = points[length - 1]
      await p.mouse.move(first.x, first.y)
      await p.mouse.down()
      await p.mouse.move(last.x, last.y, { steps: 8 })
      await p.mouse.up()
      check.equal(await active.count(), length)
      await press(p, '反选')
      check.equal(await active.count(), 0)
      const t0 = performance.now()
      await p.touchscreen.tap(first.x, first.y)
      const selection = await ids()
      check.equal(selection.length, 1)
      feedback.push(performance.now() - t0)
      if (feedback.at(-1)! >= 90)
        console.log('触控耗时', resolution, length, mode, feedback.at(-1))
      await press(p, '原序')
      check.deepEqual(await ids(), selection)
      await press(p, '整理')
      check.deepEqual(await ids(), selection)
      await press(p, (await p.locator('.row').count()) === 2 ? '单排' : '双排')
      check.deepEqual(await ids(), selection)
      await press(p, '清除')
    }
  }
  console.log('单排和双排验证', length)
}
try {
  await online(app, 5)
  await online(app, 4)
  for (const count of [5, 4]) {
    const ctx = await browser.newContext({
      hasTouch: true,
      viewport: { width: 844, height: 390 },
    })
    const host = await ctx.newPage(),
      guest = await browser.newPage()
    host.setDefaultTimeout(12000)
    guest.setDefaultTimeout(12000)
    for (const p of [host, guest])
      p.on('pageerror', (e) => faults.push(e.message))
    await host.goto(app)
    await press(host, count + ' 人局')
    await press(host, '开新桌')
    await host.getByText('复制链接').waitFor()
    const invite = host.url()
    await guest.goto(invite)
    await press(guest, '准备')
    await host.getByText('在线 · 就绪').waitFor()
    await press(host, '补齐 AI')
    await host.getByText('AI · 就绪').first().waitFor()
    await press(host, '准备')
    await host.getByText('取消准备').waitFor()
    await press(host, '开局')
    await press(guest, '托管')
    await host.getByLabel('叫分').selectOption('200')
    await press(host, '叫分')
    check.ok(await host.getByRole('button', { name: '确认选主' }).isDisabled())
    check.deepEqual(
      (
        await host.locator('.arena.declare + .bar button').allTextContents()
      ).map((t) => t.trim()),
      ['♠', '♥', '♣', '♦', '无主', '确认选主'],
    )
    await press(host, '♥')
    await press(host, '确认选主')
    await press(host, '取底')
    await rack(host, count === 4 ? 29 : 24)
    for (let k = 0; k < (count === 4 ? 8 : 7); k++)
      await host
        .locator('[data-id]')
        .nth(k)
        .click({ position: { x: 5, y: 25 } })
    await press(host, '埋牌')
    await rack(host, count === 4 ? 21 : 17)
    await host.setViewportSize({ width: 568, height: 320 })
    check.equal(
      await host
        .locator('.south .tag[aria-current="step"] small b')
        .textContent(),
      '庄',
    )
    check.match(await host.locator('.summary').innerText(), /本墩\s*0/)
    await press(host, '双排')
    await host
      .locator('[data-id]')
      .first()
      .click({ position: { x: 5, y: 24 } })
    await press(host, '出牌')
    await host.locator('.south .laid').waitFor()
    check.equal(await host.locator('.row').count(), 2)
    check.ok(
      await host
        .locator('.participant.south')
        .evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <=
            el.parentElement!.getBoundingClientRect().bottom,
        ),
    )
    await host.setViewportSize({ width: 920, height: 419 })
    // 等待本家行动，避免托管玩家跟牌时房间版本变化。
    await host.locator('.participant.south.lit').waitFor()
    await press(host, '暂停')
    await host.getByRole('button', { name: '恢复' }).waitFor()
    if (count === 5) {
      service.kill()
      await once(service, 'exit')
      service = await start()
      const startAt = performance.now()
      await host.reload()
      await host.getByText('恢复', { exact: true }).waitFor()
      const loadTime = performance.now() - startAt
      console.log('恢复至可操作', loadTime)
      check(loadTime < 3000)
      const takeover = await ctx.newPage()
      await takeover.goto(invite)
      await takeover.getByText('恢复', { exact: true }).waitFor()
      await host.getByText('本座位由新标签控制').waitFor()
      await takeover.close()
      await host.goto(invite)
      await host.reload()
    }
    await press(host, '恢复')
    await host.getByRole('button', { name: '暂停' }).waitFor()
    await press(host, '托管')
    await host.getByText('再开一局').waitFor({ timeout: 40000 })
    const ledger = await host.locator('.result .chair strong').allTextContents()
    check.equal(ledger.length, count)
    check.equal(
      ledger.map(Number).reduce((a, b) => a + b, 0),
      0,
    )
    check.ok(
      (await host.locator('.gain').innerText()).endsWith(
        (await host.locator('.local strong').innerText()).trim(),
      ),
    )
    await host.getByRole('link', { name: '复盘' }).click()
    await host.locator('article button').first().click()
    await host.getByText(/第 1 墩/).waitFor()
    await host.getByText('返回对局').click()
    await press(host, '再开一局')
    await guest.getByText('准备', { exact: true }).waitFor()
    console.log(count, '人结算、复盘、回大厅完成')
    await ctx.close()
    await guest.close()
  }
  console.log('点击至选中毫秒', feedback.length, Math.max(...feedback))
  check(feedback.every((x) => x < 100))
  check.deepEqual(faults, [])
} finally {
  service.kill()
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
