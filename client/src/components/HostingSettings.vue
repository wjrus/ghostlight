<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { ExternalLink, Megaphone, RefreshCw, SquarePen } from '@lucide/vue'
import {
  defaultServerIdentity,
  ircDaemons,
  type Hosting,
  type IrcDaemon,
  type MemberFeatures,
} from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import GuideLink from './GuideLink.vue'
import ServerAction from './ServerAction.vue'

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
const features = ref<MemberFeatures>()
const memberOptions = [
  ['uploads', 'Image uploads'],
  ['pastes', 'Shared pastes'],
  ['previews', 'Link and media previews'],
  ['push', 'Background notifications'],
] as const
const busy = ref(false)
const failure = ref('')
const notice = ref('')
const settingsSaved = ref(false)
const action = ref<'identity' | 'announce'>()
const directEndpoint = computed(() => {
  const port = current.value?.directPort ?? 6697
  return current.value?.directHost ? current.value.directHost + ':' + port : 'TLS port ' + port
})
const serverChanged = computed(
  () =>
    current.value &&
    (current.value.enabled !== enabled.value ||
      current.value.signup !== signup.value ||
      (current.value.directAvailable && !!current.value.direct !== direct.value) ||
      current.value.daemon !== daemon.value),
)
function featureChanges(saved?: MemberFeatures) {
  return memberOptions.some(([key]) => saved?.[key] !== features.value?.[key])
}
const changed = computed(() => serverChanged.value || featureChanges(current.value?.memberFeatures))

function sync(status: Hosting) {
  current.value = { ...status, daemon: status.daemon ?? 'unrealircd' }
  daemon.value = current.value.daemon
  enabled.value = status.enabled
  signup.value = status.signup
  direct.value = status.directAvailable === true && status.direct === true
  features.value = status.memberFeatures && { ...status.memberFeatures }
}

function open(value: 'identity' | 'announce') {
  settingsSaved.value = false
  failure.value = notice.value = ''
  action.value = value
}

function saved(status: Hosting) {
  sync(status)
  notice.value = action.value === 'identity' ? 'Server identity saved.' : 'Announcement sent.'
  action.value = undefined
}

async function update(save: boolean) {
  if (busy.value || (save && !changed.value)) return
  busy.value = true
  failure.value = ''
  notice.value = ''
  settingsSaved.value = false
  let featuresSaved = false
  try {
    let status = current.value
    const applyServer = save && serverChanged.value
    // Apply access rules before opening a server, without restarting IRC
    // when only the member settings changed.
    if (save && status && features.value && featureChanges(status.memberFeatures)) {
      status = await post('hosting', {
        action: 'features',
        features: features.value,
      })
      if (featureChanges(status.memberFeatures)) {
        failure.value = 'The server did not confirm member access. Refresh and try again.'
        return
      }
      featuresSaved = true
      current.value = status
    }
    if (applyServer) {
      status = await post('hosting', {
        daemon: daemon.value,
        enabled: enabled.value,
        signup: signup.value,
        ...(current.value?.directAvailable && { direct: direct.value }),
      })
    } else if (!save || !status) status = await get('hosting')
    // Earlier hosts only supported UnrealIRCd and omitted the daemon field.
    const confirmed = status.daemon ?? 'unrealircd'
    if (applyServer && confirmed !== daemon.value) {
      failure.value =
        'The server did not confirm the selected IRC daemon. Review the saved settings.'
    } else if (
      applyServer &&
      current.value?.directAvailable &&
      (!status.directAvailable || !!status.direct !== direct.value)
    ) {
      failure.value = 'The server did not confirm direct IRC access. Review the saved settings.'
    }
    sync(status)
    settingsSaved.value = save && !failure.value
  } catch (error) {
    failure.value = (featuresSaved ? 'Member access saved. ' : '') + errorText(error)
  } finally {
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
          <span v-if="current.identity" class="small"
            >{{ current.identity.networkName }} · {{ current.identity.channel }}</span
          >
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
      <div v-if="current.identity || current.announcements" class="row tools">
        <button
          type="button"
          class="button"
          v-if="current.identity"
          :disabled="busy || changed"
          @click="open('identity')"
        >
          <SquarePen /> Server identity
        </button>
        <button
          type="button"
          class="button"
          v-if="current.announcements"
          :disabled="busy || changed || !current.enabled"
          @click="open('announce')"
        >
          <Megaphone /> Announce
        </button>
        <p v-if="changed" class="small">Save or undo your changes first.</p>
        <p v-else-if="notice" class="success" role="status">{{ notice }}</p>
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
        <p class="small">
          Guests can join {{ (current.identity ?? defaultServerIdentity).channel }}. The IRC server
          receives their IP address.
        </p>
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
      <fieldset v-if="features" class="features" :disabled="busy">
        <legend>Member access</legend>
        <p class="small">Only signed-in members can use these features.</p>
        <div class="choices">
          <label v-for="[key, label] of memberOptions" :key="key" class="check">
            <input v-model="features[key]" type="checkbox" /> {{ label }}
          </label>
        </div>
        <p v-if="features.uploads || features.pastes || features.push" class="small">
          Per account · 128 images (64 MiB), 64 pastes (1 MiB), push in four browsers.
        </p>
        <p v-if="features.uploads || features.pastes" class="small">
          Anyone with a shared link can open it. Turning off sharing hides existing links.
        </p>
        <p v-if="features.previews" class="small">
          External sites see your server’s IP address when it fetches previews.
        </p>
      </fieldset>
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
    </div>
    <p v-else-if="busy" role="status">Checking server status…</p>
    <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
    <GuideLink v-if="!busy && !current" topic="host">Set up community hosting</GuideLink>
    <div class="actions">
      <p v-if="settingsSaved && !changed" role="status" class="success grow">
        Server settings saved.
      </p>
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
  <ServerAction
    v-if="action && current"
    :action="action"
    :hosting="current"
    @close="action = undefined"
    @saved="saved"
  />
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
.tools {
  flex-wrap: wrap;
}
.features {
  min-width: 0;
  padding: 8px 12px 12px;
  border: 1px solid var(--line);
  border-radius: var(--round);
}
.features legend {
  padding-inline: 4px;
  font-weight: 600;
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14em), 1fr));
  gap: 6px 12px;
  margin-block: 9px;
}
</style>
