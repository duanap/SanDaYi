import { Worker } from 'node:worker_threads'
import { decide } from './index.ts'
import { classify } from '../patterns/index.ts'
import { reply } from '../rules/index.ts'
import { discard } from '../cards/index.ts'
import type { Seat, Move } from '../match/index.ts'

function fallback(view: Seat) {
  const move = decide(view)
  if (move.kind === 'play') {
    discard(view.hand, move.cards)
    if (view.table.length)
      reply(classify(view.table[0].cards, view.major), view.hand, move.cards)
    else classify(move.cards, view.major)
  }
  if (move.kind === 'put') {
    discard(view.hand, move.cards)
    if (move.cards.length !== (view.size === 4 ? 8 : 7))
      throw Error('底牌数量错误')
  }
  return move
}
type Answer = { seq: number; move: Move; source: 'worker' | 'fallback' }
type Job = {
  key: string
  view: Seat
  backup: Move
  resolve: (answer: Answer | null) => void
  timer: NodeJS.Timeout
  worker?: Worker
  deadline: number
}
// 每个控制通道只保留最新任务。取消返回 null，调用端仍须以 seq 提交。
export class Pool {
  #limit: number
  #jobs = new Map<string, Job>()
  #idle: Worker[] = []
  #closed = false
  constructor(limit = 2) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 32)
      throw Error('线程数错误')
    this.#limit = limit
  }
  request(key: string, seat: Seat, ms = 300): Promise<Answer | null> {
    if (
      this.#closed ||
      seat.turn !== seat.actor ||
      !Number.isFinite(ms) ||
      ms < 0
    )
      throw Error('不可调度')
    const view = structuredClone(seat),
      backup = fallback(view)
    const old = this.#jobs.get(key)
    if (old && old.view.seq > view.seq) return Promise.resolve(null)
    this.cancel(key)
    if (!ms || this.#jobs.size >= 4 * this.#limit)
      return Promise.resolve({
        seq: view.seq,
        move: backup,
        source: 'fallback',
      })
    return new Promise((resolve) => {
      const job: Job = {
        key,
        view,
        backup,
        resolve,
        deadline: performance.now() + ms,
        timer: setTimeout(() => this.#finish(job, 'fallback'), ms),
      }
      this.#jobs.set(key, job)
      this.#dispatch()
    })
  }
  #dispatch() {
    if (this.#closed) return
    let busy = [...this.#jobs.values()].filter((j) => j.worker).length
    for (const job of this.#jobs.values()) {
      if (busy >= this.#limit) return
      if (job.worker) continue
      const worker =
        this.#idle.pop() ?? new Worker(new URL('./worker.ts', import.meta.url))
      job.worker = worker
      busy++
      worker.once('message', (move: Move) => {
        if (performance.now() > job.deadline) this.#finish(job, 'fallback')
        else this.#finish(job, 'worker', move)
      })
      worker.once('error', () => this.#finish(job, 'fallback'))
      worker.postMessage(job.view)
    }
  }
  #finish(job: Job, source: Answer['source'] | null, move = job.backup) {
    if (this.#jobs.get(job.key) !== job) return
    clearTimeout(job.timer)
    this.#jobs.delete(job.key)
    const w = job.worker
    if (w) {
      w.removeAllListeners('message')
      if (source === 'worker') {
        w.removeAllListeners('error')
        this.#idle.push(w)
      } else void w.terminate()
    }
    job.resolve(source ? { source, seq: job.view.seq, move } : null)
    this.#dispatch()
  }
  cancel(key: string) {
    const job = this.#jobs.get(key)
    if (job) this.#finish(job, null)
  }
  close() {
    this.#closed = true
    for (const key of this.#jobs.keys()) this.cancel(key)
    for (const w of this.#idle.splice(0)) void w.terminate()
  }
}
