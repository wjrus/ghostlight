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
const { options, status, storageError, supported, save, direct } = usePresenceControls()
const saved = computed(() => options.value[props.network.id] ?? defaults)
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
  minutes: minutes.value,
}))
const problem = computed(() => issue(input.value))
const changed = computed(() => JSON.stringify(input.value) !== JSON.stringify(saved.value))
const canRetry = computed(() => current.value?.nickError || current.value?.away === 'paused')
watch(
  () => [props.network.id, JSON.stringify(saved.value)].join('/'),
  () => {
    names.value = saved.value.nicks.join(', ')
    recover.value = saved.value.recover
    minutes.value = saved.value.minutes
    notice.value = error.value = ''
  },
  { immediate: true, flush: 'sync' },
)

function apply() {
  if (problem.value) return
  error.value = ''
  if (save(props.network, input.value)) notice.value = 'Preferences saved for this browser.'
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
          List up to five in preference order. Nicknames and settings stay in this browser.
          Ghostlight saves a confirmed nickname change on the network.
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
          ><input type="checkbox" v-model="recover" :disabled="!supported || busy" /> Automatically
          recover a preferred nickname</label
        >
        <p v-if="recover" class="small">
          Try each higher priority nickname once per connection, one minute apart. A nickname change
          stops further attempts. A typed /nick turns recovery off.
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
        takes priority. Use automatic presence on one browser per network.
      </p>
      <p v-if="saved.minutes && !minutes" class="small">
        Turning this off leaves your IRC away status unchanged.
      </p>
      <p v-if="!supported" class="small">
        This browser cannot coordinate automatic actions across tabs.
      </p>
      <p v-if="current?.nickError" role="alert" class="alert">
        Nickname delivery was uncertain. Check EPIC5 before resuming.
      </p>
      <p v-if="current?.away === 'paused'" role="alert" class="alert">
        Away status could not be confirmed. Check EPIC5 before resuming.
      </p>
      <p v-if="storageError || error || problem" role="alert" class="alert">
        {{ storageError || error || problem }}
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
