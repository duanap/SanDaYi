import { defineStore } from 'pinia'
import { shallowRef, ref } from 'vue'
import { face, type Cards, type Id } from '../../packages/cards/index.ts'
import type { Board } from '../server/league.ts'
import type { Request } from '../../packages/protocol/index.ts'

export const icons: Record<string, string> = {
  H: '♥',
  D: '♦',
  C: '♣',
  S: '♠',
  NT: '无主',
}
export const mark = (id: Id) => icons[id[0]] ?? '★'
export const print = (id: Id) =>
  face(id) === 'BJ' ? '小' : face(id) === 'RJ' ? '大' : face(id).slice(1)
export const line = (pile: Cards) =>
  pile.map((id) => mark(id) + print(id)).join(' ')
export const reason: Record<string, string> = {
  won: '普通胜利',
  lost: '普通失败',
  below: '小关不过',
  bald: '光头',
  sweep: '拉闸成功',
  failed: '挑战失败',
}
export const useLeague = defineStore('sessions', () => {
  const data = shallowRef<Board>(),
    message = ref(''),
    sync = ref(false),
    left = ref(0)
  let w: WebSocket | undefined,
    limit = 0
  function refresh() {
    const b = data.value
    left.value = b
      ? Math.ceil(Math.max(0, b.paused ? b.clock : limit - Date.now()) / 1000)
      : 0
  }
  setInterval(refresh, 200)
  document.addEventListener('visibilitychange', refresh)
  function open(code: string) {
    const channel = new WebSocket(
      new URL('/live/' + code, location.href).href.replace(/^http/, 'ws'),
    )
    w = channel
    channel.onmessage = (evt) => {
      if (w !== channel) return
      const { board, message: err } = JSON.parse(evt.data)
      if (board) {
        data.value = board
        limit = Date.now() + board.clock - board.serverTime
        sync.value = true
        message.value = ''
        refresh()
      }
      if (err) message.value = err
    }
    channel.onclose = (evt) => {
      if (channel !== w) return
      sync.value = false
      if (evt.code === 4100 || evt.code === 4101) {
        w = undefined
        data.value = undefined
        message.value = evt.reason
        location.hash = '/'
        return
      }
      message.value = '连接中断，正在同步座位'
      setTimeout(() => {
        if (channel === w) open(code)
      }, 900)
    }
  }
  function issue(body: Request['body']) {
    const b = data.value
    if (!b || !sync.value || w?.readyState !== 1) return
    w.send(
      JSON.stringify({
        body,
        v: 's1',
        table: b.invite,
        game: b.game,
        revision: b.revision,
        key: crypto.randomUUID(),
      }),
    )
  }
  return { data, message, left, sync, issue, open }
})
