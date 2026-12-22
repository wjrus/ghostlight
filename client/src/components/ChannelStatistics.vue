<script setup lang="ts">
import { ChartColumn, History, RefreshCw } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import type { ChannelStats } from '../../../contract.ts'
import type { Address } from '../chat.ts'
import { errorText, get } from '../api.ts'
import ActivityBars from './ActivityBars.vue'
import Modal from './Modal.vue'

const props = defineProps<{ address: Address; networkName: string; enabled: boolean }>()
const emit = defineEmits<{ close: []; privacy: [] }>()
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const range = ref('30')
const refresh = ref(0)
const stats = shallowRef<ChannelStats>()
const problem = ref('')
const ranges = [
  ['7', '7 days'],
  ['30', '30 days'],
  ['90', '90 days'],
  ['all', 'All time'],
] as const

watch(
  [range, refresh, () => props.enabled],
  async ([period, , enabled], _, cleanup) => {
    stats.value = undefined
    problem.value = ''
    if (!enabled) return
    const request = new AbortController()
    cleanup(() => request.abort())
    try {
      const page = await get(
        'history',
        {
          networkId: props.address.networkId,
          target: props.address.target,
          stats: period,
          timeZone: zone,
        },
        AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
      )
      if (request.signal.aborted) return
      if (page.stats) stats.value = page.stats
      else problem.value = 'Statistics are unavailable for this channel.'
    } catch (error) {
      if (!request.signal.aborted) problem.value = errorText(error)
    }
  },
  { immediate: true },
)

// The server already grouped local days. Format the date labels without
// applying a second time zone offset to them.
const activity = computed(() => {
  const data = stats.value
  if (!data) return []
  const { interval } = data
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    day: interval === 'day' ? 'numeric' : undefined,
    month: interval !== 'year' ? 'short' : undefined,
    year: interval === 'day' ? undefined : 'numeric',
  })
  return data.activity.map(({ date: label, messages }) => ({
    label: date.format(new Date(label)),
    messages,
  }))
})
const hours = computed(
  () =>
    stats.value?.hours.map((messages, i) => ({
      label: String(i).padStart(2, '0') + ':00',
      messages,
    })) ?? [],
)
const peak = computed(() =>
  hours.value.reduce(
    (best, hour) => (hour.messages > best.messages ? hour : best),
    hours.value[0]!,
  ),
)
</script>

<template>
  <Modal title="Channel statistics" :size="enabled ? 'large' : 'small'" @close="emit('close')">
    <div class="stack statistics">
      <div class="row">
        <div class="grow truncate">
          <strong>{{ address.target }}</strong>
          <span class="small"> · {{ networkName }}</span>
        </div>
        <button v-if="enabled" class="quiet" type="button" @click="emit('privacy')">
          <History /> Logging settings
        </button>
      </div>
      <div v-if="!enabled" class="stack intro">
        <ChartColumn />
        <h3>Permanent logging is off</h3>
        <p>
          Keep this channel’s history beyond normal cleanup limits to see activity, busiest hours
          and top speakers. Only messages still available on this server can be counted.
        </p>
        <button class="button primary" type="button" @click="emit('privacy')">
          Review logging settings
        </button>
      </div>
      <template v-else>
        <div class="row range" role="group" aria-label="Statistics period">
          <button
            v-for="[value, label] in ranges"
            :key="value"
            type="button"
            class="quiet"
            :aria-pressed="range === value"
            @click="range = value"
          >
            {{ label }}
          </button>
          <button
            class="icon"
            type="button"
            aria-label="Refresh statistics"
            title="Refresh statistics"
            :disabled="!stats && !problem"
            @click="refresh++"
          >
            <RefreshCw />
          </button>
        </div>
        <p v-if="problem" role="alert" class="alert">{{ problem }}</p>
        <p v-else-if="!stats" role="status" class="loading">Calculating channel activity…</p>
        <p v-else-if="!stats.messages" role="status" class="loading">
          No logged messages in this period.
        </p>
        <template v-else>
          <dl class="totals">
            <div>
              <dt>Messages</dt>
              <dd>{{ stats.messages.toLocaleString() }}</dd>
            </div>
            <div>
              <dt>Participants</dt>
              <dd>{{ stats.participants.toLocaleString() }}</dd>
            </div>
            <div>
              <dt>Busiest hour</dt>
              <dd>{{ peak.label }}</dd>
            </div>
          </dl>
          <div class="breakdown">
            <div class="charts">
              <ActivityBars heading="Activity over time" :points="activity" />
              <ActivityBars heading="Messages by hour" :points="hours" />
            </div>
            <section class="speakers" aria-label="Top speakers">
              <h3>Top speakers</h3>
              <ol>
                <li v-for="speaker in stats.speakers" :key="speaker.nick">
                  <div class="row">
                    <span class="truncate grow">{{ speaker.nick }}</span>
                    <strong>{{ speaker.messages.toLocaleString() }}</strong>
                  </div>
                  <div class="meter">
                    <span
                      :style="{
                        width: (100 * speaker.messages) / stats.speakers[0]!.messages + '%',
                      }"
                    ></span>
                  </div>
                </li>
              </ol>
            </section>
          </div>
          <p class="small">
            Counts messages and actions in the retained log. Each nickname counts as a participant.
            Times use {{ zone }}.
          </p>
        </template>
      </template>
    </div>
  </Modal>
</template>

<style scoped>
.statistics {
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
  font-variant-numeric: tabular-nums;
}
.intro,
.loading {
  justify-items: center;
  text-align: center;
  padding: 20px 0;
}
.intro > svg {
  width: 38px;
  height: 38px;
  color: var(--mint);
}
.range {
  gap: 4px;
  flex-wrap: wrap;
}
.range button {
  font-size: 14px;
  padding: 8px 13px;
  transition: none;
}
.range .icon {
  margin-left: auto;
  padding: 0;
}
.range [aria-pressed='true'] {
  background: var(--mint);
  color: var(--mint-dark);
  font-weight: 600;
}
.totals {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--raised);
  border-radius: var(--round);
  padding: 16px 0;
}
.totals div {
  padding: 0 18px;
}
.totals div + div {
  border-left: 1px solid var(--edge);
}
dt {
  font-size: 14px;
  color: var(--subtle);
}
dd {
  margin-top: 4px;
  font-size: 26px;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.breakdown {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
  gap: 30px;
  margin: 6px 0;
}
.charts {
  display: grid;
  gap: 24px;
  align-content: start;
  min-width: 0;
}
.speakers {
  border-left: 1px solid var(--line);
  padding-left: 24px;
}
ol {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 9px;
  font-size: 14px;
}
li {
  min-width: 0;
}
.meter {
  margin-top: 4px;
  background: var(--line);
}
.meter,
.meter span {
  border-radius: 4px;
  height: 4px;
}
.meter span {
  display: block;
  background: var(--mint);
}
@media (max-width: 700px) {
  .breakdown {
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  .speakers {
    padding: 0;
    border: none;
  }
  .totals div {
    padding: 0 8px;
  }
  dd {
    font-size: 19px;
  }
  dt,
  .range button {
    font-size: 13px;
  }
  .range .quiet {
    padding: 8px;
  }
}
</style>
