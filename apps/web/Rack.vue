<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { face, lane, weight, type Id } from '../../packages/cards/index.ts'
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
    double.value = props.seat.hand.length >= 24
  },
  { immediate: true },
)
const cards = computed(() => {
  const { hand, major } = props.seat
  const sorted = [...hand]
  const score = (id: Id) =>
    'DCSHM'.indexOf(lane(face(id), major)) * 20 + weight(face(id), major)
  if (tidy.value)
    sorted.sort((a, b) => score(b) - score(a) || a.localeCompare(b))
  return sorted
})
const groups = computed(() => {
  const h = cards.value,
    k = Math.ceil(h.length / 2)
  return double.value ? [h.slice(0, k), h.slice(k)] : [h]
})
const need = computed(() => (props.seat.size === 4 ? 8 : 7))
function quick() {
  const ix = index(cards.value, props.seat.major)
  const trains = [...ix.buckets.values()].flatMap((b) =>
    b.sequences.map((s) => s.members.flatMap((f) => ix.byFace.get(f)!)),
  )
  const pairs = [...ix.byFace.values()].filter((p) => p.length === 2)
  const choices = [...trains, ...pairs]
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
      <div class="row" v-for="(row, j) in groups" :key="j">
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
          @keydown.enter="down(id)"
        >
          {{ print(id) }}<span>{{ mark(id) }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
