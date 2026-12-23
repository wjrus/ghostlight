<script setup lang="ts">
import { BellRing } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { previewTone } from '../alert-audio.ts'
import {
  alertsReady,
  deviceAlerts,
  quietNow,
  storageFailed,
  updateAlerts,
  type AlertOptions,
} from '../alert-device.ts'
import { pushEnabled, pushRegistration } from '../push.ts'
import { useStage } from '../useStage.ts'

const hosted = useStage()
const supported = typeof AudioContext !== 'undefined'
const problem = ref('')
const now = ref(new Date())
const busy = ref(false)
const draft = ref({ ...deviceAlerts.value })
const dirty = computed(() => {
  const { enabled, start, end } = draft.value
  const options = deviceAlerts.value
  return enabled !== options.enabled || start !== options.start || end !== options.end
})
const invalid = computed(
  () =>
    draft.value.enabled &&
    (!draft.value.start || !draft.value.end || draft.value.start === draft.value.end),
)
const snoozed = computed(() => deviceAlerts.value.until > now.value.getTime())
const quiet = computed(() => quietNow(deviceAlerts.value, now.value))
let timer: ReturnType<typeof setInterval> | undefined
function tick() {
  now.value = new Date()
}
function toggle(event: Event) {
  clearInterval(timer)
  if ((event.target as HTMLDetailsElement).open) {
    tick()
    timer = setInterval(tick, 10_000)
  }
}
onBeforeUnmount(() => clearInterval(timer))
watch(deviceAlerts, (options, prior) => {
  if (
    options.enabled !== prior.enabled ||
    options.start !== prior.start ||
    options.end !== prior.end
  ) {
    draft.value = { ...options }
  }
})

async function save(patch: Partial<AlertOptions>) {
  busy.value = true
  problem.value = ''
  try {
    if (await updateAlerts(patch)) {
      tick()
      if (pushEnabled.value && (patch.enabled || patch.until))
        await (await pushRegistration(!!hosted.value))?.update()
    }
  } catch {
    problem.value =
      'Saved locally. Close and reopen Ghostlight to refresh background notifications.'
  } finally {
    busy.value = false
  }
}

function schedule() {
  if (invalid.value || !dirty.value || busy.value) return
  const { enabled, start, end } = draft.value
  void save({ enabled, start, end })
}

async function preview() {
  problem.value = ''
  if (!(await previewTone(deviceAlerts.value.tone)))
    problem.value = 'Sound is blocked. Check the audio settings for this site.'
}
</script>

<template>
  <details class="alerts" @toggle="toggle">
    <summary><BellRing /> Sounds and quiet hours</summary>
    <div class="stack">
      <div v-if="supported" class="row tone">
        <label class="grow"
          >Alert sound
          <select
            class="control"
            :value="deviceAlerts.tone"
            :disabled="!alertsReady || busy"
            @change="
              save({ tone: ($event.target as HTMLSelectElement).value as AlertOptions['tone'] })
            "
          >
            <option value="off">Off</option>
            <option value="bell">Bell</option>
            <option value="chime">Chime</option>
            <option value="drop">Drop</option>
          </select>
        </label>
        <button
          type="button"
          class="button"
          :disabled="busy || deviceAlerts.tone === 'off'"
          @click="preview"
        >
          Preview sound
        </button>
      </div>
      <p v-if="supported" class="small">
        Plays for message alerts after you interact with an open tab. Background notifications use
        your device’s sound instead.
      </p>
      <form class="stack" @submit.prevent="schedule">
        <label class="check"
          ><input v-model="draft.enabled" :disabled="!alertsReady || busy" type="checkbox" /> Daily
          quiet hours</label
        >
        <div v-if="draft.enabled" class="row hours">
          <label>From <input v-model="draft.start" type="time" class="control" required /></label>
          <label>Until <input v-model="draft.end" type="time" class="control" required /></label>
        </div>
        <p class="small">
          This browser uses local time. Quiet hours and snooze pause desktop alerts and sounds.
          Background notifications stay visible and request silent delivery. Unread counts continue.
        </p>
        <p v-if="invalid" role="alert">Choose different start and end times.</p>
        <button v-if="dirty" class="button" :disabled="busy || invalid">Save quiet hours</button>
      </form>
      <div class="row snooze">
        <span class="label grow">Snooze alerts</span>
        <button
          v-for="minutes in [15, 60, 480]"
          :key="minutes"
          type="button"
          class="button"
          :disabled="!alertsReady || busy"
          @click="save({ until: Date.now() + minutes * 60_000 })"
        >
          {{ minutes === 15 ? '15 min' : minutes === 60 ? '1 hour' : '8 hours' }}
        </button>
      </div>
      <div class="row">
        <p class="small grow" role="status">
          <template v-if="snoozed"
            >Snoozed until
            {{
              new Date(deviceAlerts.until).toLocaleString([], {
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit',
              })
            }}.</template
          >
          <template v-else-if="quiet">Quiet hours are active.</template>
          <template v-else>No quiet hours or snooze active.</template>
        </p>
        <button
          v-if="snoozed"
          type="button"
          :disabled="busy"
          class="button"
          @click="save({ until: 0 })"
        >
          End snooze
        </button>
      </div>
      <p v-if="storageFailed" role="alert">
        Couldn’t access this browser’s alert settings. Check site storage permissions.
      </p>
      <p v-if="problem" role="alert">{{ problem }}</p>
    </div>
  </details>
</template>

<style scoped>
.alerts {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.hours,
.tone,
.snooze {
  flex-wrap: wrap;
}
.hours label,
.tone label {
  display: grid;
  gap: 6px;
  flex: 1 1 9rem;
  min-width: 0;
}
.tone {
  align-items: flex-end;
}
.snooze .label {
  flex-basis: 8rem;
}
@media (max-width: 480px) {
  .snooze .label {
    flex-basis: 100%;
  }
  .snooze .button {
    flex: 1;
    padding-inline: 8px;
    align-self: stretch;
  }
}
</style>
