<script setup lang="ts">
import { AtSign } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { Network } from '../../../contract.ts'
import { fold } from '../chat.ts'
import { defaults, delays, issue, localAway, nickList } from '../presence.ts'
import { usePresenceControls } from '../usePresence.ts'
import { useStage } from '../useStage.ts'
import Nickname from '../stage/Nickname.vue'

const props = defineProps<{ network: Network }>()
const hosted = useStage()
const {
  awayMinutes,
  status,
  legacy,
  importErrors,
  storageError,
  supported,
  saveNicknames,
  saveAway,
  direct,
} = usePresenceControls()
const saved = computed(() => props.network.nicknames ?? legacy.value[props.network.id] ?? defaults)
const savedMinutes = computed(() => awayMinutes.value[props.network.id] ?? 0)
const importError = computed(() => importErrors.value[props.network.id])
const current = computed(() => status.value[props.network.id])
const observed = computed(() => localAway(props.network))
const names = ref('')
const recover = ref(false)
const minutes = ref(0)
const notice = ref('')
const error = ref('')
const busy = ref(false)
const input = computed(() => ({
  nicks: nickList(names.value),
  recover: recover.value,
}))
const problem = computed(() => issue(input.value))
const namesChanged = computed(
  () =>
    input.value.recover !== saved.value.recover ||
    input.value.nicks.join(',') !== saved.value.nicks.join(','),
)
const changed = computed(() => namesChanged.value || minutes.value !== savedMinutes.value)
const canRetry = computed(() => !!importError.value || current.value?.away === 'paused')
watch(
  () => [props.network.id, props.network.connectionRevision, JSON.stringify(saved.value)].join('/'),
  () => {
    names.value = saved.value.nicks.join(', ')
    recover.value = saved.value.recover
    notice.value = error.value = ''
  },
  { immediate: true, flush: 'sync' },
)
watch(
  () => [props.network.id, savedMinutes.value].join('/'),
  () => {
    minutes.value = savedMinutes.value
  },
  { immediate: true, flush: 'sync' },
)

async function apply() {
  if (busy.value || problem.value) return
  busy.value = true
  notice.value = error.value = ''
  const network = props.network
  const idle = minutes.value
  const updateAway = idle !== savedMinutes.value || current.value?.away === 'paused'
  try {
    if (!hosted.value && (namesChanged.value || importError.value)) {
      error.value = await saveNicknames(network, input.value)
      if (error.value) return
    }
    if (
      network.id !== props.network.id ||
      network.connectionRevision !== props.network.connectionRevision
    )
      return
    if (updateAway && !saveAway(props.network, idle)) return
    notice.value = 'Preferences saved.'
  } finally {
    busy.value = false
  }
}
async function action(text: string) {
  if (busy.value || props.network.status !== 'online') return
  busy.value = true
  error.value = notice.value = ''
  try {
    error.value = await direct(props.network, text)
    if (!error.value) notice.value = 'Sent to EPIC5. Check the server window for the result.'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <details class="presence">
    <summary><AtSign /> Nickname and away settings</summary>
    <div class="stack">
      <div class="row">
        <span class="grow">{{ network.currentNick }} · {{ network.name }}</span>
        <span v-if="network.status === 'online' && observed !== undefined" class="small">{{
          observed ? 'Away' : 'Present'
        }}</span>
      </div>
      <Nickname v-if="hosted" :network="network" />
      <template v-else>
        <label class="field"
          ><span>Preferred nicknames</span>
          <input
            type="text"
            v-model="names"
            placeholder="Alice, Alice_, AliceFM"
            maxlength="166"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            :disabled="busy"
          />
        </label>
        <p class="small">
          List up to five in preference order. This list syncs across devices for
          {{ network.name }}. Rejected changes leave your saved login nickname alone.
        </p>
        <div v-if="saved.nicks.length" class="nicks">
          <button
            v-for="nick in saved.nicks"
            :key="nick"
            type="button"
            class="button"
            :disabled="
              changed ||
              busy ||
              network.status !== 'online' ||
              fold(network.currentNick) === fold(nick)
            "
            @click="action('//nick ' + nick)"
          >
            Use {{ nick }}
          </button>
        </div>
        <label class="check"
          ><input type="checkbox" v-model="recover" :disabled="busy" /> Automatically recover a
          preferred nickname</label
        >
        <p v-if="recover" class="small">
          Ghostlight connects with your first choice and retries higher choices even with all tabs
          closed. Using /nick, choosing a nickname above or editing your login nickname turns off
          list recovery for this network.
        </p>
        <p v-else class="small">
          If your login nickname is taken when connecting, Ghostlight keeps trying to reclaim it
          even with all tabs closed.
        </p>
      </template>
      <label class="field"
        ><span>Automatic away</span>
        <select v-model="minutes" :disabled="!supported || busy">
          <option v-for="delay in delays" :key="delay" :value="delay">
            {{ delay ? 'After ' + delay + ' idle minutes' : 'Off' }}
          </option>
        </select>
      </label>
      <p v-if="minutes" class="small">
        Send “Away from keyboard” after inactivity and clear that status on your return. Open tabs
        share a local activity timestamp. Requires a running tab and your nickname in a joined
        channel. Activity reported by other signed-in devices delays automatic away. A manual /away
        takes priority. Set automatic away in one browser per network.
      </p>
      <p v-if="savedMinutes && !minutes" class="small">
        Turning this off leaves your IRC away status unchanged.
      </p>
      <p v-if="!supported" class="small">
        This browser cannot coordinate automatic away across tabs.
      </p>
      <p v-if="importError" role="alert" class="alert">
        Couldn’t sync nicknames from this browser. {{ importError }}
      </p>
      <p v-if="current?.away === 'paused'" role="alert" class="alert">
        Away status could not be confirmed. Check EPIC5 before resuming.
      </p>
      <p v-if="storageError || error || problem" role="alert" class="alert">
        {{ error || problem || storageError }}
      </p>
      <p v-else-if="notice && !changed" role="status" class="small">{{ notice }}</p>
      <div class="actions">
        <button
          type="button"
          class="quiet"
          :disabled="changed || busy || network.status !== 'online'"
          @click="action('//away Away from keyboard')"
        >
          Set away
        </button>
        <button
          type="button"
          class="quiet"
          :disabled="changed || busy || network.status !== 'online'"
          @click="action('//away')"
        >
          I’m back
        </button>
        <button
          type="button"
          class="button"
          :disabled="busy || !!problem || (!changed && !canRetry)"
          @click="apply"
        >
          {{ canRetry && !changed ? 'Resume' : 'Save presence' }}
        </button>
      </div>
    </div>
  </details>
</template>
<style scoped>
.presence {
  min-width: 0;
  overflow-wrap: anywhere;
}
.presence .stack {
  gap: 11px;
  margin-top: 13px;
  grid-template-columns: minmax(0, 1fr);
}
.nicks,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.nicks button {
  white-space: normal;
  max-width: 100%;
}
</style>
