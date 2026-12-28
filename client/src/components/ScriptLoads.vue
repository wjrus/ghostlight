<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Network, ScriptInfo } from '../../../contract.ts'
import { loadState } from '../script-tools.ts'

const props = defineProps<{
  script: ScriptInfo
  context?: Network
  changed: boolean
  busy: boolean
  sent: string
}>()
const emit = defineEmits<{ load: [] }>()
const state = computed(() => loadState(props.context, props.script))
const review = ref<Pick<Network, 'id' | 'name' | 'connectedAt'>>()
const problem = ref('')
function prepare() {
  if (props.changed || props.busy || !props.context) return
  const { id, name, connectedAt } = props.context
  review.value = { id, name, connectedAt }
  problem.value = ''
}
function load() {
  if (props.busy || props.changed || !review.value) return
  const { id, connectedAt } = review.value
  review.value = undefined
  if (props.context?.id !== id || props.context.connectedAt !== connectedAt) {
    problem.value = 'The connection changed. Review the script again.'
    return
  }
  emit('load')
}
const date = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})
</script>
<template>
  <section class="stack" aria-label="Load report">
    <div>
      <h3>{{ script.name || 'New script' }}</h3>
      <p v-if="changed" class="small">Save your changes before loading.</p>
      <p v-else class="small">
        Saved {{ date.format(script.updatedAt) }} ·
        {{ script.autoload ? 'Autoload on' : 'Autoload off' }}
      </p>
    </div>
    <p class="small" role="status">
      {{ state.label }}
      <template v-if="state.report">
        · {{ date.format(state.report.reportedAt) }} ·
        <span v-if="state.report.errors" class="danger">
          {{ state.report.errors }} loader {{ state.report.errors === 1 ? 'error' : 'errors' }}
        </span>
        <template v-else>No loader errors</template>
      </template>
    </p>
    <p v-if="sent" class="small" role="status">{{ sent }}</p>
    <p v-if="problem" class="danger" role="alert">{{ problem }}</p>
    <template v-if="review">
      <p class="small">
        Run <code>/load {{ script.name }}</code> once. Commands that run immediately use
        {{ review.name }} and can send messages or change live connections.
      </p>
      <div class="actions">
        <button type="button" class="quiet" @click="review = undefined">Cancel</button>
        <button type="button" class="button primary" :disabled="changed || busy" @click="load">
          Load script
        </button>
      </div>
    </template>
    <template v-else>
      <p v-if="!context" class="small">Connect to IRC to load this script.</p>
      <p v-else class="small">
        <template v-if="context.individualEngine"
          >This load uses a separately staged EPIC5 process.</template
        >
        <template v-else>EPIC5 loads the script once for your whole workspace.</template>
        A hook can intercept a load before EPIC5 reports it.
      </p>
      <div class="actions">
        <button
          class="button primary"
          type="button"
          :disabled="busy || changed || !context"
          @click="prepare"
        >
          Review load
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.stack {
  gap: 13px;
  overflow-wrap: anywhere;
  grid-template-columns: minmax(0, 1fr);
}
h3 {
  font-size: 16px;
  margin-bottom: 5px;
}
</style>
