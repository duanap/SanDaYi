<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { face, lane, type Id } from '../../packages/cards/index.ts'
import { sortedHand, divide } from './layout.ts'
import { index } from '../../packages/patterns/index.ts'
import type { Seat } from '../../packages/match/index.ts'
import { mark, print } from './desk.ts'
const props = defineProps<{ seat: Seat; enabled: boolean }>()
const emit = defineEmits<{ confirm: [cards: Id[]] }>()
const chosen = ref<Id[]>([]),
  double = ref(false),
  tidy = ref(true)
watch(
  () => props.seat.hand.join('|'),
  () => {
    chosen.value = []
    if (props.seat.hand.length < 2) double.value = false
  },
)
watch(
  () => props.seat.stage,
  (stage) => {
    if (stage === 'put' || stage === 'play')
      double.value = props.seat.hand.length >= 24
  },
  { immediate: true },
)
const cards = computed(() =>
  tidy.value
    ? sortedHand(props.seat.hand, props.seat.major)
    : [...props.seat.hand].sort(
        (a, b) =>
          Number(lane(face(a), props.seat.major) === 'M') -
          Number(lane(face(b), props.seat.major) === 'M'),
      ),
)
const groups = computed(() => divide(cards.value, double.value))
const need = computed(() => (props.seat.size === 4 ? 8 : 7))
function quick() {
  const ix = index(cards.value, props.seat.major)
  const trains = [...ix.buckets.values()].flatMap((b) =>
    b.sequences.map((s) => s.members.flatMap((f) => ix.byFace.get(f)!)),
  )
  const pairs = [...ix.byFace.values()].filter((p) => p.length === 2)
  const choices = [...trains.sort((a, b) => b.length - a.length), ...pairs]
  if (choices.length) {
    const found = choices.findIndex(
      (p) =>
        p.length === chosen.value.length &&
        p.every((id) => chosen.value.includes(id)),
    )
    chosen.value = choices[(found + 1) % choices.length]
  }
}
let anchor = -1,
  base: Id[] = []
function update(i: number) {
  const from = cards.value[anchor]
  if (!from) return
  const run = cards.value.slice(Math.min(anchor, i), Math.max(anchor, i) + 1)
  chosen.value = base.includes(from)
    ? base.filter((id) => !run.includes(id))
    : [...new Set([...base, ...run])]
}
function down(id: Id) {
  anchor = cards.value.indexOf(id)
  base = chosen.value.slice()
  update(anchor)
}
function move(e: PointerEvent) {
  if (!e.buttons || anchor < 0) return
  const id = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>('[data-id]')?.dataset.id as Id | undefined
  if (id) update(cards.value.indexOf(id))
}
</script>
<template>
  <div class="rack">
    <div class="tray" v-if="enabled && seat.stage === 'put'">
      <button
        v-for="n in need"
        :key="n"
        :disabled="!chosen[n - 1]"
        @click="chosen.splice(n - 1, 1)"
      >
        {{ chosen[n - 1] ? print(chosen[n - 1]) + mark(chosen[n - 1]) : '·' }}
      </button>
    </div>
    <div class="bar">
      <button @click="double = !double">{{ double ? '单排' : '双排' }}</button
      ><button @click="tidy = !tidy">{{ tidy ? '原序' : '整理' }}</button>
      <button @click="quick">选组</button
      ><button @click="chosen = cards.filter((c) => !chosen.includes(c))">
        反选</button
      ><button @click="chosen = []">清除</button>
      <strong
        >已选 {{ chosen.length
        }}<span v-if="seat.stage === 'put'">
          · 还需 {{ Math.max(0, need - chosen.length) }}</span
        ></strong
      >
      <button
        v-if="enabled && ['play', 'put'].includes(seat.stage)"
        class="go"
        :disabled="
          seat.stage === 'put' ? need !== chosen.length : !chosen.length
        "
        @click="emit('confirm', chosen)"
      >
        {{ seat.stage === 'put' ? '埋牌' : '出牌' }}
      </button>
    </div>
    <div
      :class="['rows', { two: double }]"
      @pointermove="move"
      @pointerup="anchor = -1"
      @pointercancel="anchor = -1"
    >
      <div
        :style="{ '--length': row.length }"
        class="row"
        v-for="(row, j) in groups"
        :key="j"
      >
        <button
          v-for="(id, i) in row"
          :key="id"
          :data-id="id"
          :data-major="lane(face(id), seat.major) === 'M'"
          :aria-pressed="chosen.includes(id)"
          :class="{ heart: 'HD'.includes(id[0]) || id.startsWith('RJ') }"
          :style="{
            left:
              'calc((100% - var(--card)) * ' +
              i / Math.max(1, row.length - 1) +
              ')',
            '--step': 88 / row.length + 'vw',
          }"
          @pointerdown.prevent="down(id)"
          @keydown.enter.prevent="down(id)"
          @keydown.space.prevent="down(id)"
        >
          <b>{{ print(id) }}</b
          ><span>{{ mark(id) }}</span
          ><i aria-hidden="true" v-if="row.length <= 10">{{
            mark(id) === '★' ? '王' : mark(id)
          }}</i>
        </button>
      </div>
    </div>
  </div>
</template>
