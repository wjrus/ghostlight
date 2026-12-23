<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ExternalLink, RefreshCw } from '@lucide/vue'
import { ircDaemons, type Hosting, type IrcDaemon } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import SecretField from './SecretField.vue'
import GuideLink from './GuideLink.vue'

defineProps<{ setup?: boolean }>()
const emit = defineEmits<{ continue: [] }>()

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
const direct = ref(false)
const password = ref('')
const busy = ref(false)
const failure = ref('')
const saved = ref(false)
const directEndpoint = computed(() => {
  const port = current.value?.directPort ?? 6697
  return current.value?.directHost ? current.value.directHost + ':' + port : 'TLS port ' + port
})
const changed = computed(
  () =>
    current.value &&
    (current.value.enabled !== enabled.value ||
      current.value.signup !== signup.value ||
      (current.value.directAvailable && !!current.value.direct !== direct.value) ||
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
          ...(current.value?.directAvailable && { direct: direct.value }),
          password: password.value,
        })
      : await get('hosting')
    // Earlier hosts only supported UnrealIRCd and omitted the daemon field.
    const confirmed = status.daemon ?? 'unrealircd'
    if (save && confirmed !== daemon.value) {
      failure.value =
        'The server did not confirm the selected IRC daemon. Review the saved settings.'
    } else if (
      save &&
      current.value?.directAvailable &&
      (!status.directAvailable || !!status.direct !== direct.value)
    ) {
      failure.value = 'The server did not confirm direct IRC access. Review the saved settings.'
    }
    current.value = { ...status, daemon: confirmed }
    daemon.value = confirmed
    enabled.value = status.enabled
    signup.value = status.signup
    direct.value = status.directAvailable === true && status.direct === true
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
          <span v-if="current.serverName" class="small">Server name {{ current.serverName }}</span>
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
            ? 'Linked servers use UnrealIRCd. Disable linking in Friends or remove the manual configuration before switching.'
            : current.enabled
              ? 'To switch daemons, turn off local IRC and save changes first.'
              : 'Choose the server software to use when you enable local IRC.'
        }}</small>
      </div>
      <p v-if="current.friends" class="small">
        Check Friends or use /links on Local IRC to see linked servers. Their operators can see user
        IP addresses and moderate shared channels.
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
      <div>
        <label class="check">
          <input
            type="checkbox"
            v-model="direct"
            :disabled="busy || !enabled || !current.directAvailable"
            :aria-describedby="picker + '-direct'"
          />
          Allow direct IRC over TLS
        </label>
        <p :id="picker + '-direct'" class="small">
          <template v-if="current.directAvailable">
            <strong>{{ directEndpoint }}</strong> · No account required. Guests can join 8 channels
            and send 5 messages every 5 seconds, up to 400 bytes each.
          </template>
          <template v-else-if="current.direct && current.directAvailable === undefined">
            Direct TLS access is configured. Update the public server to manage it here.
          </template>
          <template v-else>
            Configure a TLS certificate and publish the IRC port with demo/direct.yaml first.
            <GuideLink topic="direct">Direct IRC guide</GuideLink>
          </template>
        </p>
      </div>
      <p v-if="current.enabled && !enabled" role="alert" class="alert">
        Turning off public IRC disconnects all clients on this server. Saved accounts and signup
        settings are preserved.
      </p>
      <p
        v-else-if="current.enabled && current.directAvailable && current.direct && !direct"
        role="alert"
        class="alert"
      >
        Turning off direct IRC disconnects native IRC guests. Browser sessions stay connected.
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
    <GuideLink v-if="!busy && !current" topic="host">Set up community hosting</GuideLink>
    <div class="actions">
      <p v-if="saved && !changed" role="status" class="success grow">Server settings saved.</p>
      <button v-if="current" class="button primary" :disabled="busy || !changed">
        {{ busy ? 'Saving…' : 'Save changes' }}
      </button>
      <button v-else-if="!busy" class="button" type="button" @click="update(false)">
        Try again
      </button>
    </div>
    <button
      v-if="setup && current?.enabled && !changed && !failure"
      class="button primary"
      type="button"
      :disabled="busy"
      @click="emit('continue')"
    >
      Choose a nickname
    </button>
  </form>
</template>

<style scoped>
.controls {
  gap: 13px;
  overflow-wrap: anywhere;
}
.summary {
  flex-wrap: wrap;
  gap: 4px 12px;
}
.summary a {
  font-size: 14px;
  gap: 5px;
}
</style>
