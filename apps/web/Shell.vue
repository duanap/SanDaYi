<script setup lang="ts">
import { threshold } from '../../packages/scoring/index.ts'
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useLeague, line, icons, reason } from './desk.ts'
import { position } from './layout.ts'
import { print, mark } from './desk.ts'
import Rack from './Rack.vue'
import type { Past } from '../server/league.ts'
import { count, suits, type Major } from '../../packages/cards/index.ts'
import book from '../../docs/game-rules/三打一.md?raw'
const topics = book
  .split(/\n(?=## )/)
  .slice(1)
  .map((section) => {
    const title = section.slice(3, section.indexOf('\n'))
    const lines = section
      .split('\n')
      .slice(1)
      .filter((t) => t && !t.includes('| ---'))
      .map((t) =>
        t.replaceAll('**', '').replace('### ', '').replaceAll('|', '　').trim(),
      )
    return { title, lines }
  })
const router = useRouter(),
  route = useRoute(),
  session = useLeague(),
  issue = session.issue
const b = computed(() => session.data),
  pos = computed(() => b.value?.position),
  admin = computed(() => b.value?.mine === b.value?.owner)
const myTurn = computed(
  () =>
    b.value &&
    pos.value &&
    session.sync &&
    !b.value.paused &&
    b.value.mine === pos.value.turn &&
    !b.value.seats[b.value.mine]!.trust,
)
const nickname = ref(localStorage.getItem('nickname') || '新牌友'),
  size = ref(4),
  stake = ref(1),
  invite = ref('')
const archive = ref<Past[]>([]),
  chosen = ref<Past>(),
  previous = ref(false)
const trump: Major[] = [...suits, 'NT']
const price = ref(80),
  floor = computed(() =>
    pos.value?.price ? pos.value.price + 5 : pos.value?.size === 5 ? 60 : 80,
  )
watch(floor, (value) => (price.value = value), { immediate: true })
const name = (i: number) => b.value?.seats[i]?.alias
async function sit(create: boolean) {
  localStorage.setItem('nickname', nickname.value)
  try {
    const res = await fetch('/api/seat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        alias: nickname.value,
        size: size.value,
        stake: stake.value,
        invite: create ? undefined : invite.value.toUpperCase(),
      }),
    })
    const r = await res.json()
    if (!res.ok) {
      session.message = r.message
      return
    }
    session.open(r.invite)
    await router.replace('/desk/' + r.invite)
  } catch {
    session.message = '连接服务失败'
  }
}
onMounted(async () => {
  await router.isReady()
  if (route.params.table) {
    invite.value = String(route.params.table)
    sit(false)
  }
})
watch(
  () => route.path,
  async () => {
    chosen.value = undefined
    previous.value = false
    if (route.params.page === 'past')
      archive.value = await (await fetch('/api/past')).json()
  },
  { immediate: true },
)
watch(
  () => pos.value?.seq,
  async () => {
    await nextTick()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    document.querySelector('.pot')?.animate(
      [
        { opacity: 0.4, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 190 },
    )
  },
)
async function copy() {
  try {
    await navigator.clipboard.writeText(location.href)
    session.message = '已复制邀请链接'
  } catch {
    session.message = location.href
  }
}
const phase = {
  ready: '准备',
  bid: '叫分',
  declare: '选主',
  take: '扣底',
  put: '埋牌',
  offer: '拉闸',
  play: '出牌',
  done: '结算',
}
const recent = computed(() => b.value?.report?.history.at(-1))
const proposed = ref<Major>()
watch(
  () => pos.value?.stage,
  () => {
    proposed.value = undefined
  },
)
const around = computed(() => {
  const state = b.value,
    game = pos.value
  if (!state || !game) return []
  return state.seats.map((member, i) => {
    const stack = game.table.find((t) => t.actor === i)?.cards ?? []
    const previousCount =
      state.report?.history.reduce(
        (total, h) =>
          total + (h.table.find((t) => t.actor === i)?.cards.length ?? 0),
        0,
      ) ?? 0
    const lastBid = state.report?.bids.findLast((x) => x.actor === i)?.amount
    const remaining =
      (game.size === 4 ? 21 : 17) -
      previousCount -
      stack.length +
      (game.stage === 'put' && i === game.dealer
        ? game.size === 4
          ? 8
          : 7
        : 0)
    return {
      member,
      i,
      stack,
      remaining,
      side: position(i, state.mine, game.size),
      lastBid: lastBid === 'pass' ? '不叫' : lastBid,
    }
  })
})
</script>
<template>
  <div class="layout">
    <header>
      <b>◆ 三打一</b
      ><span v-if="b"
        >{{ b.invite }} · 第 {{ b.game }} 局 · 底分 {{ b.stake }}</span
      >
      <nav>
        <RouterLink
          v-if="route.params.page !== 'desk'"
          :to="b ? '/desk/' + b.invite : '/'"
          >{{ b ? '返回对局' : '首页' }}</RouterLink
        >
        <RouterLink to="/book">规则</RouterLink
        ><RouterLink to="/past">战绩</RouterLink>
      </nav>
    </header>
    <div class="alert" v-if="session.message" @click="session.message = ''">
      {{ session.message }}
    </div>
    <article v-if="route.params.page === 'book'">
      <h2>三打一玩法</h2>
      <section v-for="topic in topics">
        <h3>{{ topic.title }}</h3>
        <p v-for="line in topic.lines">{{ line }}</p>
      </section>
    </article>
    <article v-else-if="route.params.page === 'past'">
      <h2>战绩与复盘</h2>
      <p v-if="!archive.length">还没有已结算牌局</p>
      <button v-for="item in archive" @click="chosen = item">
        {{ item.invite }} / {{ item.game }} 局　{{ item.gain > 0 ? '+' : ''
        }}{{ item.gain }}
      </button>
      <section class="replay" v-if="chosen">
        <h3>
          叫分 {{ chosen.price }} · 主 {{ icons[chosen.major] }} ·
          {{ reason[chosen.result!.phase] }}
        </h3>
        <p v-for="(h, j) in chosen.history">
          <strong>第 {{ j + 1 }} 墩</strong> ·
          {{ chosen.aliases[h.winner] }} 赢墩 · {{ h.points }} 分 · 庄家累计
          {{ h.eaten }}<br />
          <span
            :class="{ won: play.actor === h.winner }"
            v-for="play in h.table"
            >{{ chosen.aliases[play.actor] }} {{ line(play.cards) }}　</span
          >
        </p>
      </section>
    </article>
    <div class="welcome" v-else-if="!b || route.params.page !== 'desk'">
      <section>
        <svg viewBox="0 0 240 98" width="190" aria-hidden="true">
          <circle cx="118" cy="44" r="39" fill="#f3b765" />
          <path fill="#41707c" d="M0 96L68 36 122 75 184 24 240 96" />
          <path fill="#163747" d="M0 98L82 65 122 82 163 53 240 98" />
        </svg>
        <h1>三打一</h1>
        <div>楚雄牌局　·　92 张牌　·　200 分</div>
      </section>
      <article v-if="!b">
        <strong class="intro">牌桌设置</strong>
        <label>昵称 <input maxlength="10" v-model.trim="nickname" /></label>
        <div>
          <button
            v-for="num in [4, 5]"
            :class="{ go: size === num }"
            @click="size = num"
          >
            {{ num }} 人局
          </button>
          底分 <input type="number" v-model.number="stake" min="1" max="100" />
        </div>
        <button class="go" @click="sit(true)">开新桌</button>
        <div>
          <input
            v-model.trim="invite"
            placeholder="邀请桌号"
            maxlength="6"
          /><button @click="sit(false)">入座</button>
        </div>
      </article>
      <RouterLink v-else :to="'/desk/' + b.invite">回到牌桌</RouterLink>
    </div>
    <section v-else-if="!pos" class="lounge">
      <h2>牌友大厅　<button @click="copy">复制链接</button></h2>
      <div class="seating">
        <b class="readyCount"
          >{{ b.seats.length }} 人局 · 已就绪
          {{ b.seats.filter((c) => c?.prepared).length }} /
          {{ b.seats.length }}</b
        >
        <div
          class="chair"
          :class="[
            position(i, b.mine, b.seats.length),
            { open: !c, prepared: c?.prepared },
          ]"
          v-for="(c, i) in b.seats"
          :key="i"
        >
          <i>{{ c?.alias.slice(0, 1) || '＋' }}</i>
          <strong
            >{{ i + 1 }}　{{ c?.alias || '等待入座' }}
            {{ b.owner === i ? '· 房主' : '' }}
            {{ b.mine === i ? '· 我' : '' }}</strong
          >
          <span v-if="c"
            >{{ c.machine ? 'AI' : c.online ? '在线' : '离线' }} ·
            {{ c.prepared ? '就绪' : '等待' }}</span
          >
          <span v-if="admin && c && i !== b.mine"
            ><button
              v-if="!c.machine"
              @click="issue({ kind: 'host', index: i })"
            >
              移交</button
            ><button @click="issue({ kind: 'kick', index: i })">
              踢出
            </button></span
          >
        </div>
      </div>
      <footer>
        <button class="go" @click="issue({ kind: 'prepare' })">
          {{ b.seats[b.mine]?.prepared ? '取消准备' : '准备' }}
        </button>
        <template v-if="admin"
          ><button @click="issue({ kind: 'robots' })">补齐 AI</button
          ><button
            :class="{ go: b.seats.every((c) => c?.prepared) }"
            @click="issue({ kind: 'start' })"
          >
            开局</button
          ><button @click="issue({ kind: 'dismiss' })">解散</button></template
        ><button v-else @click="issue({ kind: 'exit' })">离桌</button>
      </footer>
    </section>
    <article class="result" v-else-if="b.report?.result">
      <section>
        <b class="gain"
          >本局积分 {{ b.report.result.changes[b.mine] > 0 ? '+' : ''
          }}{{ b.report.result.changes[b.mine] }}</b
        >
        <h2>
          {{ reason[b.report.result.phase] }} · {{ b.report.result.total }} 分
        </h2>
        <p>
          叫分 {{ pos.price }}　小关 {{ b.report.result.gate }}　罚小调整
          {{ b.report.result.penalty }}　倍率 ×{{
            b.report.result.multiplier * b.report.result.factor
          }}
        </p>
      </section>
      <section>
        <div
          class="chair"
          :class="{ local: i === b.mine }"
          v-for="(c, i) in b.seats"
        >
          <span>{{ c?.alias }} {{ pos.dealer === i ? '庄家' : '' }}</span>
          <strong :class="{ debit: b.report.result.changes[i] < 0 }"
            >{{ b.report.result.changes[i] > 0 ? '+' : ''
            }}{{ b.report.result.changes[i] }}</strong
          >
        </div>
      </section>
      <footer>
        <button v-if="admin" class="go" @click="issue({ kind: 'back' })">
          再开一局</button
        ><RouterLink to="/past">复盘</RouterLink>
      </footer>
    </article>
    <main v-else>
      <div class="bar summary">
        <span
          >叫分 <b>{{ pos.price || '—' }}</b></span
        >
        <span
          >主
          <b
            :class="{
              heart:
                !['bid', 'declare'].includes(pos.stage) &&
                ['H', 'D'].includes(pos.major),
            }"
            >{{
              ['bid', 'declare'].includes(pos.stage) ? '待定' : icons[pos.major]
            }}</b
          ></span
        >
        <span
          >已吃 <b>{{ pos.score?.eaten ?? 0 }}</b></span
        >
        <span
          >本墩 <b>{{ count(pos.table.flatMap((t) => t.cards)) }}</b></span
        >
        <time :class="{ urgent: session.left <= 10 && !b.paused }">{{
          b.paused ? '暂停' : session.left + 's'
        }}</time>
        <button @click="previous = true">上一墩</button
        ><button @click="issue({ kind: 'trust' })">
          {{ b.seats[b.mine]?.trust ? '取消托管' : '托管' }}</button
        ><button v-if="admin" @click="issue({ kind: 'suspend' })">
          {{ b.paused ? '恢复' : '暂停' }}
        </button>
      </div>
      <section class="arena" :class="pos.stage">
        <div
          v-for="{ member, i, stack, remaining, side, lastBid } in around"
          :key="i"
          class="participant"
          :class="[side, { lit: i === pos.turn }]"
        >
          <div class="tag" :aria-current="i === pos.turn ? 'step' : undefined">
            <i>{{ member?.alias.slice(0, 1) }}</i
            ><strong>{{ i === b.mine ? '我' : member?.alias }}</strong>
            <small
              ><b v-if="pos.dealer === i && pos.stage !== 'bid'">庄</b>
              {{ i === b.mine ? pos.hand.length : remaining }}张
              {{
                member?.trust
                  ? '托管'
                  : member?.machine
                    ? 'AI'
                    : member?.online
                      ? ''
                      : '离线'
              }}</small
            >
          </div>
          <span v-if="pos.stage === 'bid' && lastBid" class="call">{{
            lastBid
          }}</span>
          <div class="laid" v-if="stack.length">
            <span
              v-for="id in stack"
              :key="id"
              :class="{ heart: 'HD'.includes(id[0]) || id.startsWith('RJ') }"
              >{{ print(id) }}<br />{{ mark(id) }}</span
            >
          </div>
        </div>
        <div class="pot">
          <small v-if="pos.score?.penalty"
            >罚小累计 {{ pos.score.penalty }}</small
          >
          <span v-if="!pos.table.length && !(myTurn && pos.stage === 'put')">{{
            b.paused ? '已暂停' : name(pos.turn) + ' · ' + phase[pos.stage]
          }}</span>
        </div>
      </section>
      <div class="bar" v-if="myTurn">
        <template v-if="pos.stage === 'bid'">
          <button :disabled="price <= floor" @click="price -= 5">−5</button
          ><select v-model="price" aria-label="叫分">
            <option
              v-for="(_, i) in Math.floor((200 - floor) / 5) + 1"
              :value="floor + i * 5"
            >
              {{ floor + i * 5 }}
            </option></select
          ><button :disabled="price >= 200" @click="price += 5">+5</button
          ><button :disabled="price > 190" @click="price += 10">+10</button
          ><small>小关 {{ threshold(price) }}</small
          ><button class="go" @click="issue({ kind: 'bid', amount: price })">
            叫分</button
          ><button @click="issue({ kind: 'bid', amount: 'pass' })">
            不叫
          </button></template
        >
        <button
          v-if="pos.stage === 'declare'"
          v-for="major in trump"
          :class="{ go: proposed === major }"
          @click="proposed = major"
        >
          {{ icons[major] }}
        </button>
        <button
          v-if="pos.stage === 'declare'"
          :disabled="!proposed"
          @click="proposed && issue({ kind: 'declare', major: proposed })"
        >
          确认选主
        </button>
        <template v-if="pos.stage === 'take' || pos.stage === 'offer'"
          ><button
            v-for="yes in [true, false]"
            @click="
              issue({ kind: pos.stage === 'take' ? 'take' : 'offer', yes })
            "
          >
            {{
              pos.stage === 'take'
                ? yes
                  ? '取底'
                  : '不扣底'
                : yes
                  ? '挑战拉闸'
                  : '放弃'
            }}
          </button></template
        >
      </div>
      <Rack
        :seat="pos"
        :enabled="!!myTurn"
        @confirm="
          (cards) =>
            issue({ kind: pos!.stage === 'put' ? 'put' : 'play', cards })
        "
      />
      <article class="popup" v-if="previous">
        <button @click="previous = false">关闭</button>
        <h3>上一墩</h3>
        <template v-if="recent"
          ><p v-for="x in recent.table">
            {{ name(x.actor) }}　{{ line(x.cards) }}
          </p>
          赢家 {{ name(recent.winner) }} · {{ recent.points }} 分</template
        >
        <p v-else>首墩还未结束</p>
      </article>
    </main>
  </div>
</template>
