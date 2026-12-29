<script setup lang="ts">
import {
  LockKeyhole,
  LockKeyholeOpen,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Trash2,
  Unplug,
} from '@lucide/vue'
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'
import { defaultServerIdentity, ircPorts, validHost, type Network } from '../../../contract.ts'
import ConnectionDetails from './ConnectionDetails.vue'
import { errorText, post } from '../api.ts'
import { useConfirm } from '../useConfirm.ts'
import {
  defaultNetworkName,
  networkAddress,
  networkBaseline,
  networkDraft,
  networkEdit,
  networkInput,
  networkIssue,
  profileIssue,
  type NetworkIssue,
} from '../network.ts'
import CertificateTrust from './CertificateTrust.vue'
import SecretField from './SecretField.vue'
import { canUseScripts, useStage } from '../useStage.ts'
import Nickname from '../stage/Nickname.vue'

const props = defineProps<{
  network?: Network
  initial?: boolean
  local?: boolean
  localChannel?: string
  offlineOnly?: boolean
}>()
const hosted = useStage()
const builtIn = computed(() => !!hosted.value && hosted.value.networkId === props.network?.id)
const localProfile = computed(() => !hosted.value && (props.local || props.network?.id === 'stage'))
const emit = defineEmits<{ saved: [network: Network]; close: [] }>()
const ask = useConfirm()
const usernameHint = useId()
const initialNetwork = props.network
const baseline = networkBaseline(initialNetwork)
const form = reactive(networkDraft(initialNetwork))
if (localProfile.value && !initialNetwork) {
  watch(
    () => props.localChannel ?? defaultServerIdentity.channel,
    (channel, previous) => {
      if (previous === undefined || form.channels === previous) form.channels = channel
    },
    { immediate: true },
  )
  if (props.offlineOnly) form.autoConnect = false
}
const original = networkInput(form, initialNetwork)
const edit = computed(
  () => initialNetwork && networkEdit(original, networkInput(form, initialNetwork)),
)
const busy = ref(false)
const failure = ref('')
const failureNotice = ref<HTMLParagraphElement>()
const issue = ref<NetworkIssue>()
const issueAttrs = { id: useId(), role: 'alert', class: 'danger' }
const serverHint = useId()
const channelsHint = useId()
const editor = ref<HTMLFormElement>()
const removing = ref(false)
defineExpose({ busy, removing })
const advanced = ref<HTMLDetailsElement>()
const warningId = useId()
const fieldId = useId()
const { previousFingerprint, previousSkipCertificateVerification } = baseline
const address = computed(() => networkAddress(form.host, form.port))
const destination = computed(() => address.value.host + ':' + address.value.port)
const initialDestination = destination.value
const destinationChanged = computed(() => destination.value !== initialDestination)
const trustChanged = computed(
  () =>
    previousSkipCertificateVerification !== form.skipCertificateVerification ||
    previousFingerprint !== form.tlsFingerprint ||
    (Boolean(form.tlsFingerprint) && destinationChanged.value),
)
const savedPasswordHint = computed(() =>
  destinationChanged.value ||
  (form.skipCertificateVerification && !previousSkipCertificateVerification)
    ? 'Re-enter or clear below'
    : 'Saved · leave blank to keep',
)

watch([destination, () => form.tls], ([current, tls]) => {
  form.skipCertificateVerification = false
  form.tlsFingerprint = tls && current === initialDestination ? previousFingerprint : ''
})

watch(
  failure,
  (message) => {
    if (message) failureNotice.value?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

function changeTrust(fingerprint: string) {
  form.tlsFingerprint = fingerprint
  if (props.network?.status === 'offline' && props.network.error) form.autoConnect = true
  failure.value = ''
}

function toggleVerification(event: Event) {
  form.skipCertificateVerification = !(event.currentTarget as HTMLInputElement).checked
  changeTrust('')
  if (
    form.skipCertificateVerification &&
    !previousSkipCertificateVerification &&
    (props.network?.hasServerPassword || props.network?.hasSaslPassword)
  )
    showAdvanced()
}

function togglePort() {
  if (form.tls && form.port === 6667) form.port = 6697
  else if (!form.tls && form.port === 6697) form.port = 6667
}

// Split a pasted address immediately. Wait for typed addresses to be complete
// so a valid prefix (such as 443 in 4430) can't consume the rest of the input.
function splitAddress(event: Event) {
  if (
    event instanceof InputEvent &&
    event.inputType !== 'insertFromPaste' &&
    !event.data?.includes(':')
  )
    return
  if (form.host.includes(':') && !address.value.host.includes(':'))
    Object.assign(form, address.value)
}

function validation(field: NetworkIssue['field'], hint?: string) {
  const invalid = issue.value?.field === field
  return {
    'aria-invalid': invalid || undefined,
    'aria-describedby': invalid ? issueAttrs.id : hint,
  }
}

function showAdvanced() {
  if (advanced.value) advanced.value.open = true
}

async function save() {
  if (busy.value || removing.value || builtIn.value) return
  const input = networkInput(form, initialNetwork)
  const renameOnly = initialNetwork && (localProfile.value || edit.value === 'rename')
  failure.value = ''
  issue.value = renameOnly
    ? undefined
    : localProfile.value
      ? profileIssue(input)
      : networkIssue(input, initialNetwork)
  if (issue.value) {
    await nextTick()
    const field = editor.value?.querySelector<HTMLElement>('[aria-invalid="true"]')
    if (field && advanced.value?.contains(field)) showAdvanced()
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: 'center' })
    return
  }
  busy.value = true
  try {
    const value = renameOnly
      ? await post('rename', {
          networkId: initialNetwork.id,
          name: input.name,
          previousName: initialNetwork.name,
        })
      : localProfile.value
        ? await post('local', {
            nick: input.nick,
            autoConnect: input.autoConnect,
            channels: input.channels,
          })
        : await post('network', { ...baseline, ...input })
    emit('saved', value)
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function change(action: 'remove' | 'connect' | 'disconnect' | 'restart') {
  if (busy.value || !props.network) return
  const { id: networkId, connectedAt } = props.network
  if (action === 'restart') {
    const approved = await ask({
      title: 'Reconnect this network?',
      message: builtIn.value
        ? 'Reconnecting interrupts IRC on all your devices. EPIC5 starts fresh, clears temporary aliases and settings, and runs scripts marked for autoload.'
        : 'Reconnecting ' +
          props.network.name +
          ' uses the saved settings and discards unsaved form changes. Other networks stay connected. ' +
          (props.network.individualEngine
            ? 'Its separate interpreter will lose temporary aliases and settings.'
            : 'Temporary aliases and settings survive while another network uses the shared interpreter.'),
      action: 'Reconnect',
      danger: true,
    })
    if (!approved || busy.value || props.network?.id !== networkId) return
    if (
      props.network.connectedAt !== connectedAt ||
      props.network.status !== 'online' ||
      props.network.historyPaused
    ) {
      failure.value = 'The connection changed. Check the network status before reconnecting.'
      return
    }
  }
  busy.value = true
  failure.value = ''
  try {
    await post(action, {
      networkId,
      connectedAt: action === 'restart' ? connectedAt : undefined,
    })
    emit('close')
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form
    ref="editor"
    class="stack network-form"
    :class="{ initial }"
    autocomplete="off"
    novalidate
    @submit.prevent="save"
    @input="issue = undefined"
  >
    <div v-if="network" class="network-status">
      <div class="row">
        <span class="status" :class="network.status" aria-hidden="true"></span>
        <div class="grow">
          <strong>{{ network.name }}</strong>
          <p class="small" role="status">Network is {{ network.status }}</p>
        </div>
        <button
          v-if="
            network.status === 'offline' &&
            !trustChanged &&
            !destinationChanged &&
            form.tls === network.tls
          "
          class="quiet"
          type="button"
          :disabled="busy"
          @click="change('connect')"
        >
          <Plug /> Connect
        </button>
        <button
          v-else-if="network.status !== 'offline'"
          class="quiet"
          type="button"
          :disabled="busy"
          @click="change('disconnect')"
        >
          <Unplug /> Disconnect
        </button>
      </div>
      <div class="row network-tools">
        <button
          v-if="
            canUseScripts(hosted) &&
            !localProfile &&
            network.status === 'online' &&
            network.connectedAt &&
            !removing
          "
          class="quiet"
          type="button"
          :disabled="busy || network.historyPaused"
          @click="change('restart')"
        >
          <RefreshCw /> Reconnect this network
        </button>
        <ConnectionDetails :network="network" />
      </div>
      <p v-if="network.individualEngine" class="small">
        Using the individually staged EPIC5 engine.
      </p>
      <details v-if="!hosted">
        <summary class="small">Engine network ID</summary>
        <code class="small">{{ network.id }}</code>
      </details>
      <p v-if="network.error" class="small danger" role="alert">{{ network.error }}</p>
    </div>
    <template v-if="builtIn">
      <Nickname v-if="network" :network="network" />
      <p class="note">
        <template v-if="hosted?.account">
          Changing your nickname or disconnecting affects all your devices.
        </template>
        Your Ghostlight host manages this IRC server. If your IP address changes, the server sees
        your previous address until IRC reconnects.
      </p>
      <div class="actions">
        <button type="button" class="button" @click="emit('close')">Done</button>
      </div>
    </template>
    <template v-else-if="network && removing">
      <p>
        Remove <strong>{{ network.name }}</strong> and permanently delete its saved settings and
        message history?
      </p>
      <div class="actions">
        <button type="button" class="button" :disabled="busy" @click="removing = false">
          Cancel
        </button>
        <button type="button" class="button danger" :disabled="busy" @click="change('remove')">
          <Trash2 /> Delete network
        </button>
      </div>
    </template>
    <template v-else>
      <div v-if="localProfile" class="note">
        <p v-if="network">Local IRC · {{ network.currentNick || network.nick }}</p>
        Your owner connection automatically receives IRC operator privileges. Ghostlight saves your
        IP address for this connection. Manage hosting in Settings → Server hosting.
      </div>
      <div v-else class="server-fields">
        <label class="field">
          <span>IRC server</span>
          <input
            v-model="form.host"
            v-bind="validation('host', serverHint)"
            name="irc-host"
            required
            :autofocus="!initial"
            placeholder="irc.libera.chat"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            @input="splitAddress"
            @change="splitAddress"
          />
        </label>
        <label class="field">
          <span>Port</span>
          <select v-model="form.port" v-bind="validation('port')">
            <option v-for="port in ircPorts" :key="port" :value="port">{{ port }}</option>
          </select>
        </label>
        <small v-if="issue?.field === 'host' || issue?.field === 'port'" v-bind="issueAttrs">{{
          issue.message
        }}</small>
        <small v-if="issue?.field !== 'host'" :id="serverHint"
          >You can paste the port too, like irc.example.org:6697.</small
        >
      </div>
      <div v-if="!localProfile || network" class="field">
        <label :for="fieldId" class="label">Network name</label>
        <input
          :id="fieldId"
          v-model="form.name"
          name="network-name"
          maxlength="48"
          :aria-describedby="fieldId + '-help'"
          :placeholder="validHost(address.host) ? defaultNetworkName(address.host) : 'Libera Chat'"
        />
        <small :id="fieldId + '-help'">Leave blank to show the hostname in the sidebar.</small>
      </div>
      <template v-if="!localProfile">
        <div v-if="!hosted" class="tls-options">
          <label class="check">
            <input
              v-model="form.tls"
              type="checkbox"
              v-bind="validation('tls', !form.tls ? warningId : undefined)"
              :disabled="Boolean(form.tlsFingerprint)"
              @change="togglePort"
            />
            <span>Use TLS</span>
            <LockKeyholeOpen v-if="!form.tls" class="danger" />
            <ShieldAlert v-else-if="form.skipCertificateVerification" class="danger" />
            <LockKeyhole v-else class="locked" />
          </label>
          <label v-if="form.tls" class="check">
            <input
              type="checkbox"
              :checked="!form.skipCertificateVerification"
              :aria-describedby="form.skipCertificateVerification ? warningId : undefined"
              @change="toggleVerification"
            />
            Verify server certificate
          </label>
        </div>
        <small v-if="issue?.field === 'tls'" v-bind="issueAttrs">{{ issue.message }}</small>
        <p v-if="hosted" class="small">Public IRC servers with verified TLS only.</p>
        <CertificateTrust
          v-else-if="form.tls && !form.skipCertificateVerification"
          :key="destination"
          :host="address.host"
          :port="address.port"
          :fingerprint="form.tlsFingerprint ?? ''"
          :changed="trustChanged"
          @change="changeTrust"
        />
        <p v-else-if="form.tls" :id="warningId" class="alert" role="alert">
          TLS encrypts the connection without verifying the server’s identity.
          <span>An impostor could read your passwords and messages.</span>
        </p>
        <p v-else :id="warningId" class="alert" role="alert">
          Plaintext IRC exposes your messages to anyone on the connection. Clear any saved passwords
          before continuing.
        </p>
      </template>
      <div v-if="!localProfile || !network" class="field">
        <label class="label" :for="fieldId + '-nick'">Nickname</label>
        <input
          :id="fieldId + '-nick'"
          v-model="form.nick"
          v-bind="validation('nick')"
          name="irc-nick"
          maxlength="30"
          required
          autocapitalize="none"
          spellcheck="false"
          autocorrect="off"
          placeholder="Your IRC nickname"
        />
        <small v-if="issue?.field === 'nick'" v-bind="issueAttrs">{{ issue.message }}</small>
        <small v-if="network?.nicknames?.recover">
          Ghostlight tries {{ network.nicknames.nicks[0] }} first. Changing this field turns off the
          preferred list in Chat &amp; presence.
        </small>
      </div>
      <div v-if="!localProfile || !network" class="field">
        <label class="label" :for="fieldId + '-channels'"
          >Autojoin channels <small> · Optional</small></label
        >
        <input
          :id="fieldId + '-channels'"
          v-model="form.channels"
          v-bind="validation('channels', channelsHint)"
          name="channels"
          autocapitalize="none"
          spellcheck="false"
          autocorrect="off"
          placeholder="#channel, #another"
        />
        <small v-if="issue?.field === 'channels'" v-bind="issueAttrs">{{ issue.message }}</small>
        <small v-else :id="channelsHint">Separate names with spaces or commas.</small>
      </div>
      <details v-if="!localProfile" ref="advanced" class="advanced">
        <summary><Settings2 /> Identity, SASL &amp; connection</summary>
        <div class="stack">
          <div class="identity">
            <label class="field">
              <span>Username</span>
              <input
                v-model="form.username"
                v-bind="validation('username', usernameHint)"
                maxlength="30"
                :placeholder="form.nick || 'Same as nickname'"
                autocapitalize="none"
                spellcheck="false"
              />
            </label>
            <label class="field">
              <span>Real name</span>
              <input
                v-model="form.realname"
                maxlength="80"
                :placeholder="form.nick || 'Same as nickname'"
              />
            </label>
          </div>
          <small v-if="issue?.field === 'username'" v-bind="issueAttrs">{{ issue.message }}</small>
          <p v-else class="small" :id="usernameHint">
            Username is also your ident reply when the host supports ident. Leave it blank to use
            your nickname when saving.
          </p>
          <label class="field">
            <span>SASL account</span>
            <input
              v-model="form.saslUsername"
              v-bind="validation('saslUsername')"
              :disabled="form.clearSasl"
              maxlength="128"
              placeholder="Optional"
              autocapitalize="none"
              spellcheck="false"
            />
          </label>
          <small v-if="issue?.field === 'saslUsername'" v-bind="issueAttrs">{{
            issue.message
          }}</small>
          <SecretField
            v-model="form.saslPassword"
            v-bind="validation('saslPassword')"
            label="SASL password"
            :disabled="form.clearSasl"
            autocomplete="new-password"
            :placeholder="network?.hasSaslPassword ? savedPasswordHint : 'Optional'"
          >
            <small v-if="issue?.field === 'saslPassword'" v-bind="issueAttrs">{{
              issue.message
            }}</small>
          </SecretField>
          <label v-if="network?.hasSaslPassword" class="check">
            <input v-model="form.clearSasl" type="checkbox" /> Clear saved SASL credentials
          </label>
          <SecretField
            v-model="form.serverPassword"
            v-bind="validation('serverPassword')"
            label="Server password"
            :disabled="form.clearPassword"
            autocomplete="new-password"
            :placeholder="network?.hasServerPassword ? savedPasswordHint : 'Optional'"
          >
            <small v-if="issue?.field === 'serverPassword'" v-bind="issueAttrs">{{
              issue.message
            }}</small>
          </SecretField>
          <label v-if="network?.hasServerPassword" class="check">
            <input v-model="form.clearPassword" type="checkbox" /> Clear saved server password
          </label>
        </div>
      </details>
      <label v-if="!localProfile || (!network && !offlineOnly)" class="check">
        <input v-model="form.autoConnect" type="checkbox" /> Connect now and after restarts
      </label>
      <p
        v-if="network && edit === 'connection' && form.autoConnect && network.status !== 'offline'"
        class="note"
        role="status"
      >
        Saving reconnects this network.
      </p>
      <p v-else-if="edit === 'connect' && network?.status === 'offline'" class="note" role="status">
        Saving connects this network.
      </p>
      <p
        v-else-if="edit === 'disconnect' && network?.status !== 'offline'"
        class="note"
        role="status"
      >
        Saving disconnects this network.
      </p>
      <p v-if="failure" ref="failureNotice" class="alert" role="alert">{{ failure }}</p>
      <div class="actions">
        <button
          v-if="network"
          type="button"
          class="icon danger"
          title="Remove network"
          aria-label="Remove network"
          :disabled="busy"
          @click="removing = true"
        >
          <Trash2 />
        </button>
        <button v-if="!initial" type="button" class="button" @click="emit('close')">Cancel</button>
        <button class="button primary" :class="{ wide: initial }" :disabled="busy">
          <Plug v-if="form.autoConnect" /><Plus v-else />
          {{
            busy
              ? 'Saving…'
              : network && form.autoConnect && trustChanged
                ? 'Save & connect'
                : network
                  ? 'Save changes'
                  : form.autoConnect
                    ? 'Connect'
                    : 'Add network'
          }}
        </button>
      </div>
    </template>
    <p v-if="(builtIn || removing) && failure" ref="failureNotice" class="alert" role="alert">
      {{ failure }}
    </p>
  </form>
</template>

<style scoped>
.network-form {
  gap: 16px;
}
.network-form.initial {
  gap: 12px;
}
.initial .field,
.initial .server-fields {
  row-gap: 5px;
}
.server-fields,
.identity {
  display: grid;
  gap: 13px;
  grid-template-columns: minmax(0, 1fr) 105px;
}
.server-fields > small {
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}
.identity {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.tls-options {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 22px;
}
.locked {
  color: var(--mint);
  width: 15px;
  height: 15px;
}
.advanced {
  font-size: 14px;
  border-block: 1px solid var(--line);
}
.advanced summary {
  display: flex;
  gap: 9px;
  align-items: center;
  padding-block: 13px;
  color: var(--subtle);
}
.advanced summary::-webkit-details-marker {
  display: none;
}
.advanced summary::after {
  content: '+';
  margin-left: auto;
  font-size: 18px;
  line-height: 1;
}
.advanced[open] summary::after {
  content: '−';
}
.advanced[open] summary,
.advanced summary:hover {
  color: var(--ink);
}
.advanced > div {
  padding-bottom: 17px;
  gap: 15px;
}
.network-status {
  padding: 7px 8px 11px 13px;
  border-radius: var(--round);
  border: 1px solid var(--line);
  background: var(--chat-bg);
  overflow-wrap: anywhere;
  min-width: 0;
}
.network-tools {
  flex-wrap: wrap;
  gap: 4px 8px;
}
.network-status > details,
.network-status > p {
  margin-top: 8px;
}
.actions > .icon {
  margin-inline-end: auto;
}
@media (max-width: 450px) {
  .server-fields {
    grid-template-columns: minmax(0, 1fr) 85px;
    gap: 9px;
  }
  .server-fields select {
    padding-inline: 7px;
  }
  .identity {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 365px) {
  .actions {
    gap: 6px;
  }
  .actions > .button {
    padding-inline: 6px;
  }
}
</style>
