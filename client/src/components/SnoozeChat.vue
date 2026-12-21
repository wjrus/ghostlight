<script setup lang="ts">
import { BellOff, ChevronDown } from '@lucide/vue'
import { ref, computed } from 'vue'
import type { Address } from '../chat.ts'
import { usePersonal } from '../usePersonal.ts'
import { errorText } from '../api.ts'
const props = defineProps<{ address: Address }>()
const source = usePersonal()
const until = computed(() => source.until(props.address))
const date = ref('')
const busy = ref(false)
const problem = ref('')
function tomorrow() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return d.setHours(9, 0, 0, 0)
}
async function apply(time: number) {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    await source.change({
      networkId: props.address.networkId,
      target: props.address.target,
      kind: 'snooze',
      until: time,
    })
  } catch (e) {
    problem.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details :open="!!until">
    <summary class="button">
      <BellOff />
      <span class="grow">{{
        until ? 'Snoozed until ' + new Date(until).toLocaleString() : 'Snooze notifications'
      }}</span>
      <ChevronDown />
    </summary>
    <div class="stack">
      <div class="row">
        <button type="button" class="button" :disabled="busy" @click="apply(Date.now() + 3600000)">
          1 hour
        </button>
        <button type="button" class="button" :disabled="busy" @click="apply(tomorrow())">
          Tomorrow at 9
        </button>
        <button v-if="until" type="button" class="quiet" :disabled="busy" @click="apply(0)">
          Resume
        </button>
      </div>
      <form class="row" @submit.prevent="apply(new Date(date).getTime())">
        <input
          class="control grow"
          type="datetime-local"
          required
          aria-label="Snooze until"
          v-model="date"
        />
        <button class="button" type="submit" :disabled="!date || busy">Snooze</button>
      </form>
      <p class="small">Applies immediately on all devices. Unread counts continue.</p>
      <p class="alert" role="alert" v-if="problem">{{ problem }}</p>
    </div>
  </details>
</template>
<style scoped>
summary.button {
  display: flex;
  list-style: none;
  cursor: pointer;
}
summary::-webkit-details-marker {
  display: none;
}
summary:hover {
  background: var(--hover);
  border-color: var(--muted);
}
details[open] summary svg:last-child {
  transform: rotate(180deg);
}
.stack {
  gap: 12px;
  margin-top: 12px;
}
.row {
  flex-wrap: wrap;
}
.row .control {
  flex-basis: 220px;
}
</style>
