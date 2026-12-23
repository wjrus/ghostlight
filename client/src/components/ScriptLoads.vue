<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Network, ScriptInfo } from '../../../contract.ts'
import { ApiError, errorText, post } from '../api.ts'
import { loadState } from '../script-tools.ts'
import { useStage } from '../useStage.ts'

const hosted = useStage()
const props = defineProps<{ script: ScriptInfo; networks: Network[]; changed: boolean }>()
const busy = defineModel<boolean>('busy', { required: true })
const selected = defineModel<string>('selected', { required: true })
const result = ref<{ id: string; before?: number; problem?: string }>()
const rows = computed(() =>
  props.networks.map((network) => {
    const { label, report } = loadState(network, props.script)
    const last = result.value?.id === network.id ? result.value : undefined
    return {
      network,
      label,
      report,
      last,
      pending: last && !last.problem && last.before === report?.reportedAt,
    }
  }),
)
const target = computed(() =>
  rows.value.find((row) => row.network.id === selected.value && row.network.status === 'online'),
)
const review = ref<Pick<Network, 'id' | 'name' | 'connectedAt'>>()
const info = ref('')
function prepare() {
  if (props.changed || busy.value || !target.value) return
  const { id, name, connectedAt } = target.value.network
  review.value = { id, name, connectedAt }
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
  const { id, connectedAt } = review.value
  const row = target.value
  const { name, updatedAt } = props.script
  review.value = undefined
  if (!row || row.network.id !== id || row.network.connectedAt !== connectedAt) {
    info.value = 'The connection changed. Review your selection again.'
    return
  }
  busy.value = true
  result.value = { id, before: row.report?.reportedAt }
  try {
    await post('load', { networkId: id, name, updatedAt })
    info.value = 'Sent /load using ' + row.network.name + '.'
  } catch (error) {
    const problem =
      error instanceof ApiError && error.status < 500
        ? errorText(error)
        : 'Delivery uncertain. Check EPIC5 before trying again.'
    result.value = { id, problem }
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="rollout stack" aria-label="Load reports">
    <div>
      <h3>{{ script.name || 'New script' }}</h3>
      <p v-if="changed" class="small">Save your changes before loading.</p>
      <p v-else class="small">
        Saved {{ date.format(script.updatedAt) }} ·
        {{ script.autoload ? 'Autoload on' : 'Autoload off' }}
      </p>
    </div>
    <p v-if="!hosted" class="small">
      Choose the network for commands in this file. EPIC5 loads the script once and shares aliases,
      hooks and settings across networks.
      <template v-if="networks.some((item) => item.individualEngine)">
        Individually staged engines load scripts separately.
      </template>
    </p>
    <div class="rows" role="radiogroup" aria-label="Network context for loading">
      <label
        class="check"
        v-for="{ network, label, report, last, pending } of rows"
        :key="network.id"
      >
        <input
          type="radio"
          name="script-network"
          v-model="selected"
          :aria-label="'Load using ' + network.name"
          :value="network.id"
          :disabled="busy || changed || !!review || network.status !== 'online'"
        />
        <span class="grow">
          <b>{{ network.name }}{{ network.individualEngine ? ' · Separate engine' : '' }}</b>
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
        Run <code>/load {{ script.name }}</code> using {{ review.name }}. This can send messages or
        change live connections.
      </p>
      <div class="actions">
        <button type="button" class="quiet" @click="review = undefined">Cancel</button>
        <button type="button" class="button primary" :disabled="changed || busy" @click="load">
          Load script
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
          :disabled="busy || changed || !target"
          @click="prepare"
        >
          Review load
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
