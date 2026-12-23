<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ExternalLink, RefreshCw } from '@lucide/vue'
import { ircDaemons, type Hosting, type IrcDaemon } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import SecretField from './SecretField.vue'

const names: Record<IrcDaemon, string> = {
  unrealircd: 'UnrealIRCd',
  inspircd: 'InspIRCd',
  ergo: 'Ergo',
}
const picker = useId()
const current = ref<Hosting>()
const daemon = ref<IrcDaemon>('unrealircd')
const enabled = ref(false)
const signup = ref(false)
const password = ref('')
const busy = ref(false)
const failure = ref('')
const saved = ref(false)
const changed = computed(
  () =>
    current.value &&
    (current.value.enabled !== enabled.value ||
      current.value.signup !== signup.value ||
      current.value.daemon !== daemon.value),
)

async function update(save: boolean) {
  if (busy.value || (save && !changed.value)) return
  busy.value = true
  failure.value = ''
  saved.value = false
  try {
    const status = save
      ? await post('hosting', {
          daemon: daemon.value,
          enabled: enabled.value,
          signup: signup.value,
          password: password.value,
        })
      : await get('hosting')
    // Earlier hosts only supported UnrealIRCd and omitted the daemon field.
    const confirmed = status.daemon ?? 'unrealircd'
    if (save && confirmed !== daemon.value) {
      failure.value =
        'The server did not confirm the selected IRC daemon. Review the saved settings.'
    }
    current.value = { ...status, daemon: confirmed }
    daemon.value = confirmed
    enabled.value = status.enabled
    signup.value = status.signup
    saved.value = save && !failure.value
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    password.value = ''
    busy.value = false
  }
}
onMounted(() => update(false))
</script>

<template>
  <form class="stack" @submit.prevent="update(true)">
    <div v-if="current" class="stack controls">
      <div class="row">
        <span class="status" :class="{ online: current.enabled }" aria-hidden="true"></span>
        <div class="row grow summary">
          <strong>{{ current.enabled ? 'Public IRC enabled' : 'Public IRC disabled' }}</strong>
          <span v-if="current.enabled" class="small">{{ current.clients }} connected</span>
          <a
            v-if="/^https?:\/\//.test(current.url)"
            class="row"
            :href="current.url"
            target="_blank"
            rel="noreferrer"
          >
            <span>{{ current.url }}</span> <ExternalLink aria-hidden="true" />
          </a>
        </div>
        <button
          class="icon"
          type="button"
          aria-label="Refresh server status"
          :disabled="busy || (changed && !failure)"
          @click="update(false)"
        >
          <RefreshCw />
        </button>
      </div>
      <div class="field">
        <label :for="picker" class="label">IRC daemon</label>
        <select
          :id="picker"
          v-model="daemon"
          :aria-describedby="picker + '-help'"
          :disabled="busy || current.enabled || current.friends"
        >
          <option v-for="id in ircDaemons" :key="id" :value="id">{{ names[id] }}</option>
        </select>
        <small :id="picker + '-help'">{{
          current.friends
            ? 'Linked servers use UnrealIRCd. Remove the friends configuration before switching.'
            : current.enabled
              ? 'To switch daemons, turn off local IRC and save changes first.'
              : 'Choose the server software to use when you enable local IRC.'
        }}</small>
      </div>
      <p v-if="current.friends" class="small">
        Server linking is configured. Use /links on Local IRC to see connected servers. Their
        operators can see user IP addresses and moderate shared channels.
      </p>
      <p v-if="current.direct" class="small">
        Direct TLS access is configured. IRC clients join as guests while local IRC is enabled.
      </p>
      <div>
        <label class="check">
          <input type="checkbox" v-model="enabled" :disabled="busy" />
          Enable local IRC
        </label>
        <p class="small">Guests can join #stage. The IRC server receives their IP address.</p>
      </div>
      <div>
        <label class="check">
          <input type="checkbox" v-model="signup" :disabled="busy || !enabled" />
          Allow public signups
        </label>
        <p class="small">Pausing signups keeps existing accounts and guest access.</p>
      </div>
      <p v-if="current.enabled && !enabled" role="alert" class="alert">
        Turning off public IRC disconnects all clients on this server. Saved accounts and signup
        settings are preserved.
      </p>
      <SecretField
        v-model="password"
        label="Password"
        autocomplete="current-password"
        :disabled="busy"
        required
      >
        <small>Confirm with your Ghostlight owner password.</small>
      </SecretField>
    </div>
    <p v-else-if="busy" role="status">Checking server status…</p>
    <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
    <div class="actions">
      <p v-if="saved && !changed" role="status" class="success grow">Server settings saved.</p>
      <button v-if="current" class="button primary" :disabled="busy || !changed">
        {{ busy ? 'Saving…' : 'Save changes' }}
      </button>
      <button v-else-if="!busy" class="button" type="button" @click="update(false)">
        Try again
      </button>
    </div>
  </form>
</template>

<style scoped>
.controls {
  gap: 13px;
}
.summary {
  flex-wrap: wrap;
  gap: 4px 12px;
}
.summary a {
  font-size: 14px;
  gap: 5px;
  overflow-wrap: anywhere;
}
</style>
