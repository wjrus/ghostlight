<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import type { ActivityDay } from '../../../contract.ts'
import { errorText, get } from '../api.ts'
import { calendarDay, type Address } from '../chat.ts'
import { monthEdges } from '../history-tools.ts'
import Modal from './Modal.vue'

const props = defineProps<{ address: Address }>()
const emit = defineEmits<{ close: []; jump: [id: number] }>()
const now = new Date()
const current = new Date(now.getFullYear(), now.getMonth())
const month = ref(current)
const days = computed(() => monthEdges(month.value.getFullYear(), month.value.getMonth()))
const activity = shallowRef(new Map<number, ActivityDay>())
const maximum = computed(() => Math.max(1, ...[...activity.value.values()].map((d) => d.count)))
const status = ref('')
const failed = ref('')
const retry = ref(0)
const compact = new Intl.NumberFormat([], { notation: 'compact' })
const months = new Intl.DateTimeFormat([], { month: 'long' })
const weeks = new Intl.DateTimeFormat([], { weekday: 'short' })
const weekdays = Array.from({ length: 7 }, (_, day) => weeks.format(new Date(2023, 0, day + 1)))

function select(year: number, index: number) {
  const first = new Date(year, index)
  month.value = first > current ? current : first
}

function shift(step: number) {
  select(month.value.getFullYear(), month.value.getMonth() + step)
}

watch(
  [days, retry],
  async ([edges], _, cleanup) => {
    const pending = new AbortController()
    cleanup(() => pending.abort())
    activity.value = new Map()
    failed.value = ''
    status.value = 'Loading activity…'
    try {
      const result = await get(
        'history',
        { ...props.address, calendar: edges.join(',') },
        AbortSignal.any([pending.signal, AbortSignal.timeout(15000)]),
      )
      if (pending.signal.aborted) return
      const entries = result.activity ?? []
      activity.value = new Map(entries.map((item) => [item.day, item]))
      status.value = entries.length
        ? 'Choose a day to see its first message. Counts use your local time.'
        : 'No messages retained for this month.'
    } catch (error) {
      if (!pending.signal.aborted) failed.value = errorText(error)
    }
  },
  { immediate: true },
)
</script>

<template>
  <Modal title="Go to date" @close="emit('close')">
    <div class="choose row">
      <button
        type="button"
        class="icon"
        :disabled="month <= new Date(1971, 0)"
        aria-label="Previous month"
        @click="shift(-1)"
      >
        <ChevronLeft />
      </button>
      <select
        class="control grow"
        aria-label="Month"
        :value="month.getMonth()"
        @change="select(month.getFullYear(), Number(($event.target as HTMLSelectElement).value))"
      >
        <option
          v-for="n in 12"
          :key="n"
          :value="n - 1"
          :disabled="new Date(month.getFullYear(), n - 1) > current"
        >
          {{ months.format(new Date(2023, n - 1)) }}
        </option>
      </select>
      <select
        class="control"
        aria-label="Year"
        :value="month.getFullYear()"
        @change="select(Number(($event.target as HTMLSelectElement).value), month.getMonth())"
      >
        <option
          v-for="i in current.getFullYear() - 1970"
          :key="i"
          :value="current.getFullYear() - i + 1"
        >
          {{ current.getFullYear() - i + 1 }}
        </option>
      </select>
      <button
        type="button"
        class="icon"
        :disabled="+month >= +current"
        aria-label="Next month"
        @click="shift(1)"
      >
        <ChevronRight />
      </button>
    </div>
    <div class="calendar">
      <span v-for="label in weekdays" :key="label">{{ label }}</span>
      <button
        v-for="(time, i) in days.slice(0, -1)"
        type="button"
        :key="time"
        :disabled="!activity.has(i + 1)"
        :style="{
          gridColumnStart: i === 0 ? month.getDay() + 1 : undefined,
          '--amount':
            9 + Math.round(24 * Math.sqrt((activity.get(i + 1)?.count ?? 0) / maximum)) + '%',
        }"
        :aria-description="
          calendarDay(time) + ', ' + (activity.get(i + 1)?.count ?? 0) + ' messages'
        "
        :aria-current="new Date(time).toDateString() === now.toDateString() ? 'date' : undefined"
        @click="emit('jump', activity.get(i + 1)!.firstId)"
      >
        <span>{{ i + 1 }}</span>
        <small v-if="activity.has(i + 1)"
          >{{ compact.format(activity.get(i + 1)!.count)
          }}<span class="sr-only"> messages</span></small
        >
      </button>
    </div>
    <div v-if="failed" class="row">
      <p role="alert" class="alert grow">{{ failed }}</p>
      <button type="button" class="quiet" @click="retry++">Try again</button>
    </div>
    <div v-else class="row">
      <p class="muted grow" role="status">{{ status }}</p>
      <button v-if="+month < +current" class="quiet" type="button" @click="month = current">
        This month
      </button>
    </div>
  </Modal>
</template>

<style scoped>
.choose {
  gap: 5px;
}
.choose .control {
  width: auto;
  min-width: 0;
}
.calendar {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin-block: 16px;
  text-align: center;
}
.calendar > span,
.calendar small,
.muted {
  font-size: 13px;
}
.calendar > span {
  color: var(--subtle);
  padding-bottom: 5px;
}
.calendar button {
  display: grid;
  grid-template-rows: 1fr 1fr;
  align-items: center;
  padding-block: 5px;
  min-height: 48px;
  border-radius: var(--round);
  font-weight: 600;
}
.calendar button:enabled {
  background: color-mix(in srgb, var(--mint) var(--amount), transparent);
}
.calendar button:enabled:hover {
  box-shadow: inset 0 0 0 1px var(--mint);
}
.calendar button[aria-current] span {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.calendar small {
  color: var(--ink);
  font-size: 12px;
  font-weight: 400;
}
@media (max-width: 375px) {
  .choose {
    margin-inline: -8px;
  }
  .choose .control {
    padding-inline: 4px;
  }
}
</style>
