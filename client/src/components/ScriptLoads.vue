<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Network, ScriptInfo } from '../../../contract.ts'
import { ApiError, errorText, post } from '../api.ts'
import { loadState } from '../script-tools.ts'

const props = defineProps<{ script: ScriptInfo; networks: Network[]; changed: boolean }>()
const busy = defineModel<boolean>('busy', { required: true })
const selected = ref<string[]>([])
const results = ref(new Map<string, { before?: number; pending?: boolean; problem?: string }>())
const rows = computed(() =>
  props.networks.map((network) => {
    const { label, report } = loadState(network, props.script)
    const last = results.value.get(network.id)
    return {
      network,
      label,
      report,
      last,
      pending: last?.pending && last.before === report?.reportedAt,
    }
  }),
)
const targets = computed(() =>
  rows.value.filter(
    (row) => selected.value.includes(row.network.id) && row.network.status === 'online',
  ),
)
const review = ref<{ id: string; name: string; connectedAt?: number }[]>()
const info = ref('')
function prepare() {
  if (props.changed || busy.value || !targets.value.length) return
  review.value = targets.value.map(({ network }) => ({
    id: network.id,
    name: network.name,
    connectedAt: network.connectedAt,
  }))
  info.value = ''
}
const date = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})
async function load() {
  if (busy.value || props.changed || !review.value) return
  const list = review.value
  const { name, updatedAt } = props.script
  busy.value = true
  review.value = undefined
  selected.value = []
  let sent = 0
  try {
    for (const target of list) {
      const row = rows.value.find((item) => item.network.id === target.id)
      if (
        props.changed ||
        !row ||
        row.network.status !== 'online' ||
        row.network.connectedAt !== target.connectedAt
      ) {
        results.value.set(target.id, {
          problem: 'Skipped because the script or connection changed.',
        })
        continue
      }
      const before = row.report?.reportedAt
      results.value.set(target.id, { before, pending: true })
      try {
        await post('load', { networkId: target.id, name, updatedAt })
        sent++
      } catch (error) {
        const problem =
          error instanceof ApiError && error.status < 500
            ? errorText(error)
            : 'Delivery uncertain. Check EPIC5 before trying again.'
        results.value.set(target.id, { problem })
      }
    }
    info.value = 'Sent /load to ' + sent + ' of ' + list.length + ' selected networks.'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="rollout stack" aria-label="Load reports">
    <div>
      <h3>{{ script.name || 'New script' }}</h3>
      <p v-if="changed" class="small">Save your changes before loading across networks.</p>
      <p v-else class="small">
        Saved {{ date.format(script.updatedAt) }} ·
        {{ script.autoload ? 'Autoload on' : 'Autoload off' }}
      </p>
    </div>
    <div class="rows">
      <label
        class="check"
        v-for="{ network, label, report, last, pending } of rows"
        :key="network.id"
      >
        <input
          type="checkbox"
          v-model="selected"
          :aria-label="'Load on ' + network.name"
          :value="network.id"
          :disabled="busy || changed || !!review || network.status !== 'online'"
        />
        <span class="grow">
          <b>{{ network.name }}</b>
          <span v-if="last?.problem" class="danger">{{ last.problem }}</span>
          <span v-if="pending" class="small">Waiting for a new EPIC5 report…</span>
          <span v-else class="small"
            >{{ label
            }}<template v-if="report">
              · {{ date.format(report.reportedAt) }} ·
              <span :class="{ danger: report.errors }">{{
                report.errors
                  ? report.errors + ' loader ' + (report.errors === 1 ? 'error' : 'errors')
                  : 'No loader errors'
              }}</span></template
            ></span
          >
        </span>
      </label>
      <p v-if="!rows.length" class="small">Connect a network to load this script.</p>
    </div>
    <p v-if="info" role="status" class="small">{{ info }}</p>
    <template v-if="review">
      <p class="small">
        Run <code>/load {{ script.name }}</code> on
        {{ review.map((item) => item.name).join(', ') }}. This can send messages or change live
        connections.
      </p>
      <div class="actions">
        <button type="button" class="quiet" @click="review = undefined">Cancel</button>
        <button type="button" class="button primary" :disabled="changed || busy" @click="load">
          Load on {{ review.length }} {{ review.length === 1 ? 'network' : 'networks' }}
        </button>
      </div>
    </template>
    <template v-else>
      <p class="small">
        Loading runs saved code immediately. Reports show what EPIC5 read. A hook can intercept a
        load before EPIC5 reports it.
      </p>
      <div class="actions">
        <button
          class="button primary"
          type="button"
          :disabled="busy || changed || !targets.length"
          @click="prepare"
        >
          Review selected networks
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.rollout {
  gap: 13px;
  overflow-wrap: anywhere;
  grid-template-columns: minmax(0, 1fr);
}
h3 {
  font-size: 16px;
  margin-bottom: 5px;
}
.rows {
  overflow: auto;
  max-height: min(320px, 39dvh);
}
.rows label {
  padding: 12px;
  background: var(--input);
}
.rows label + label {
  border-top: 1px solid var(--line);
}
b,
.small,
.danger {
  display: block;
}
.small .danger {
  display: inline;
}
</style>
