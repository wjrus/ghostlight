<script setup lang="ts">
import GuideLink from './GuideLink.vue'
import { Copy, RefreshCw, Send } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import { previewHost, type FriendChange, type Friends } from '../../../contract.ts'
import { ApiError, errorText, get, post } from '../api.ts'
import FriendDetails from './FriendDetails.vue'
import Modal from './Modal.vue'
import SecretField from './SecretField.vue'

const network = shallowRef<Friends>()
const pending = shallowRef<{
  change: FriendChange
  label: string
  subject?: string
  proposal?: Friends['proposals'][number]
}>()
const busy = ref(false)
const failure = ref('')
const notice = ref('')
const host = ref('')
const password = ref('')
const form = ref<HTMLFormElement>()
const reload = ref<HTMLButtonElement>()
const hint = useId()
const dates = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })
const coordinator = computed(() => network.value?.coordinator ?? network.value?.self?.name)
const stale = computed(() => network.value?.stale || !!failure.value)
const active = computed(
  () => network.value && !['unavailable', 'legacy', 'disabled'].includes(network.value.mode),
)
const unlisted = computed(
  () =>
    network.value?.live?.filter(
      (name) =>
        name !== network.value?.self?.name &&
        name !== network.value?.serverName &&
        !network.value?.members.some((peer) => peer.name === name),
    ) ?? [],
)

function linkStatus(name: string) {
  if (!network.value?.live || stale.value) return 'Unknown'
  return network.value.live.includes(name) ? 'Linked' : 'Not linked'
}

let reading: AbortController | undefined
async function refresh(background = false) {
  if (
    busy.value ||
    pending.value ||
    (background &&
      (document.hidden ||
        reading ||
        document.activeElement?.closest('.friends li,.friends details,.friends form')))
  )
    return
  reading?.abort()
  const request = new AbortController()
  reading = request
  if (!background) {
    busy.value = true
    notice.value = ''
  }
  try {
    const result = await get(
      'friends',
      undefined,
      AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    )
    if (request.signal.aborted) return
    if (result.mode !== network.value?.mode || result.stale) notice.value = ''
    network.value = result
    failure.value = ''
  } catch (reason) {
    if (!request.signal.aborted) failure.value = errorText(reason)
  } finally {
    if (reading === request) reading = undefined
    if (!background) busy.value = false
  }
}

async function copy(name: string) {
  try {
    await navigator.clipboard.writeText(name)
    notice.value = 'Server name copied.'
  } catch {
    notice.value = 'Select the server name to copy it manually.'
  }
}

function confirm(
  change: FriendChange,
  label: string,
  subject?: string,
  proposal?: Friends['proposals'][number],
) {
  reading?.abort()
  notice.value = password.value = ''
  pending.value = { change, label, subject, proposal }
}

function request() {
  const name = host.value
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/$/, '')
  const self = network.value?.self
  if (!previewHost(name) || name.length > 63 || name === self?.name || name === self?.linkHost) {
    notice.value = 'Enter another server’s public hostname, such as chat.example.org.'
    return
  }
  confirm({ action: 'request', name }, 'Send request', name)
}

function cancel() {
  if (busy.value) return
  password.value = failure.value = ''
  pending.value = undefined
}

async function submit() {
  if (!pending.value || busy.value || !password.value) return
  const { change } = pending.value
  busy.value = true
  failure.value = ''
  try {
    const response = post('friends', { ...change, password: password.value })
    password.value = ''
    const result = await response
    network.value = result
    pending.value = undefined
    host.value = ''
    notice.value = {
      enable: 'Server linking enabled.',
      disable: 'Server linking disabled.',
      request: 'Friend request sent.',
      cancel: 'Your server is ready for new friend requests.',
      vote: 'Vote recorded.',
      remove: 'Removal proposed. Cast your vote below.',
    }[change.action]
  } catch (reason) {
    failure.value = errorText(reason)
    // A timeout or a changed network can leave the outcome uncertain. Return
    // to the refresh control instead of offering to repeat the same action.
    if (!(reason instanceof ApiError) || reason.status === 409 || reason.status >= 500)
      pending.value = undefined
  } finally {
    busy.value = false
    await nextTick()
    if (pending.value) form.value?.querySelector('input')?.focus()
    else reload.value?.focus()
  }
}

let timer: number
onMounted(() => {
  void refresh()
  timer = window.setInterval(() => void refresh(true), 30000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  reading?.abort()
})
</script>

<template>
  <div class="friends stack">
    <div class="row">
      <div class="grow">
        <h3>Server linking</h3>
        <p v-if="active" class="small">
          <span class="status online" aria-hidden="true"></span> Enabled on
          {{ network?.self?.name ?? network?.serverName }}
        </p>
      </div>
      <button
        v-if="active"
        type="button"
        class="quiet"
        :disabled="busy"
        @click="confirm({ action: 'disable' }, 'Disable linking')"
      >
        Disable linking
      </button>
      <button
        ref="reload"
        type="button"
        class="icon"
        title="Refresh friends"
        aria-label="Refresh friends"
        :disabled="busy"
        @click="refresh()"
      >
        <RefreshCw />
      </button>
    </div>
    <p v-if="failure && !pending" class="alert" role="alert">{{ failure }}</p>
    <p v-else-if="network?.stale" class="alert" role="alert">
      Network updates paused. Showing the last known membership.
    </p>
    <p v-if="notice" role="status" class="note">{{ notice }}</p>
    <p v-if="!network && busy" role="status" class="note">Checking server links…</p>
    <template v-if="network">
      <div v-if="network.mode === 'unavailable' || network.mode === 'disabled'" class="stack">
        <p class="note">
          Share channels, nicknames and private messages with friends who run their own Ghostlight
          servers. Each server gets one vote on new members.
        </p>
        <p v-if="network.mode === 'unavailable'" class="small">
          Choose UnrealIRCd in Server hosting, give your server a public name and install the
          optional Friends service.
          <GuideLink topic="friends">Set up server linking</GuideLink>
        </p>
        <p v-else-if="network.needsUnreal" class="small">
          Friends requires UnrealIRCd. In Server hosting, stop Local IRC and save before switching
          to UnrealIRCd.
        </p>
        <div v-else>
          <button
            type="button"
            class="button primary"
            :disabled="busy || stale"
            @click="confirm({ action: 'enable' }, 'Enable server linking', network.serverName)"
          >
            Enable server linking
          </button>
        </div>
      </div>
      <p v-else-if="network.mode === 'legacy'" class="note">
        This host manages links from the command line. Use <code>/links</code> on Local IRC to check
        connections.
      </p>
      <template v-else>
        <section v-if="network.mode === 'pending' || network.mode === 'outside'" class="box">
          <h3>{{ network.mode === 'pending' ? 'Waiting for approval' : 'Request closed' }}</h3>
          <p class="note" v-if="network.mode === 'pending'">
            You asked to join {{ network.coordinator }}. This page updates automatically.
          </p>
          <p class="note" v-else>
            You’re outside the network at {{ network.coordinator }}. Reset to start or join another
            network.
          </p>
          <button
            type="button"
            class="button"
            :disabled="busy"
            @click="
              confirm(
                { action: 'cancel' },
                network.mode === 'pending' ? 'Cancel request' : 'Reset request',
                network.coordinator,
              )
            "
          >
            {{ network.mode === 'pending' ? 'Cancel request' : 'Reset request' }}
          </button>
        </section>

        <section v-if="network.proposals.length" class="stack votes">
          <h3 class="eyebrow">Requests · {{ network.proposals.length }}</h3>
          <ul class="stack">
            <li v-for="proposal in network.proposals" :key="proposal.id" class="box">
              <div class="row wrap">
                <div class="grow">
                  <strong>{{ proposal.name }}</strong>
                  <p class="note">
                    {{ proposal.kind === 'add' ? 'Wants to join' : 'Proposed removal' }}
                  </p>
                </div>
                <span v-if="proposal.voted" class="success">You voted</span>
                <div class="actions" v-else>
                  <button
                    v-for="yes in [true, false]"
                    :key="String(yes)"
                    type="button"
                    :class="['button', { primary: yes && proposal.kind === 'add' }]"
                    :disabled="busy || stale"
                    :aria-label="
                      'Vote ' + (yes ? 'yes' : 'no') + ' to ' + proposal.kind + ' ' + proposal.name
                    "
                    @click="
                      confirm(
                        { action: 'vote', id: proposal.id, yes },
                        yes ? 'Vote yes' : 'Vote no',
                        proposal.name,
                        proposal,
                      )
                    "
                  >
                    {{ yes ? 'Vote yes' : 'Vote no' }}
                  </button>
                </div>
              </div>
              <p class="small">
                {{ proposal.yes }} yes · {{ proposal.no }} no · {{ network.needed }} yes required ·
                Expires {{ dates.format(proposal.expires) }}
              </p>
              <details>
                <summary>Verify server</summary>
                <FriendDetails :peer="proposal" />
              </details>
            </li>
          </ul>
        </section>

        <section v-if="network.members.length || unlisted.length">
          <div class="row wrap">
            <h3 class="eyebrow grow">Network servers</h3>
            <span v-if="!network.live || stale" class="small">Live status unavailable</span>
            <span v-else class="small"
              >{{ network.members.filter((peer) => linkStatus(peer.name) === 'Linked').length }} of
              {{ network.members.length }} linked</span
            >
          </div>
          <details v-for="peer in network.members" :key="peer.pin" class="peer">
            <summary>
              <span
                :class="['status', linkStatus(peer.name) === 'Linked' ? 'online' : 'offline']"
                aria-hidden="true"
              ></span>
              <span class="grow">{{ peer.name }}</span>
              <span class="small">{{ linkStatus(peer.name) }}</span>
            </summary>
            <FriendDetails :peer="peer" />
            <p class="small">
              {{ peer.route === 'preferred' ? 'Preferred route' : 'Backup route'
              }}{{ peer.name === coordinator ? ' · Coordinator' : '' }}
            </p>
            <button
              v-if="
                peer.name !== coordinator &&
                !network.proposals.some((p) => p.kind === 'remove' && p.name === peer.name)
              "
              type="button"
              class="quiet danger"
              :disabled="busy || stale"
              :aria-label="'Propose removal of ' + peer.name"
              @click="confirm({ action: 'remove', name: peer.name }, 'Propose removal', peer.name)"
            >
              Propose removal
            </button>
          </details>
          <p v-for="name in unlisted" :key="name" class="small">
            {{ name }} · {{ stale ? 'Last seen' : 'Linked' }} outside the member list
          </p>
        </section>

        <section v-if="network.mode === 'alone' && !network.proposals.length" class="box">
          <form @submit.prevent="request">
            <label class="label" :for="hint + '-host'">Friend’s server</label>
            <div class="row wrap request">
              <input
                :id="hint + '-host'"
                v-model="host"
                class="control grow"
                placeholder="chat.example.org"
                inputmode="url"
                autocapitalize="none"
                autocomplete="off"
                spellcheck="false"
                required
                maxlength="128"
                :disabled="busy || stale"
                @input="notice = ''"
              />
              <button class="button primary" :disabled="busy || stale || !host.trim()">
                <Send aria-hidden="true" />Send request
              </button>
            </div>
            <p class="small">Enter the coordinator’s server name to join an existing network.</p>
          </form>
        </section>

        <section
          v-if="coordinator && (network.mode === 'alone' || network.mode === 'member')"
          class="row"
        >
          <div class="grow">
            <h3 class="eyebrow">
              {{ network.mode === 'alone' ? 'Share with friends' : 'Network coordinator' }}
            </h3>
            <strong class="address">{{ coordinator }}</strong>
            <p v-if="network.mode === 'member'" class="small">Share this name for new requests.</p>
          </div>
          <button type="button" class="button" @click="copy(coordinator)">
            <Copy aria-hidden="true" /> Copy name
          </button>
        </section>
        <details v-if="network.self">
          <summary>Your server details</summary>
          <FriendDetails :peer="network.self" />
        </details>
        <p v-if="network.updatedAt" class="small">
          Last update {{ dates.format(network.updatedAt) }}
        </p>
      </template>
    </template>
  </div>
  <Teleport v-if="pending" to=".workspace">
    <Modal size="small" :title="pending.label" @close="cancel">
      <form ref="form" class="stack" @submit.prevent="submit">
        <div :id="hint" class="stack">
          <h3 v-if="pending.subject">{{ pending.subject }}</h3>
          <p class="note" v-if="pending.change.action === 'enable'">
            Friends can ask to join your server. You choose who joins first. Later requests need a
            majority of all member servers.
          </p>
          <p class="note" v-else-if="pending.change.action === 'disable'">
            This pauses server links and friend requests. Your network membership is saved.
          </p>
          <p class="note" v-else-if="pending.change.action === 'request'">
            This asks to join the entire IRC network. If approved, your server joins automatically.
          </p>
          <p class="note" v-else-if="pending.change.action === 'cancel'">
            {{
              network?.mode === 'pending'
                ? 'Withdraw your request to join this network?'
                : 'Return to your own server and accept new requests?'
            }}
          </p>
          <p class="note" v-else-if="pending.change.action === 'remove'">
            Start a vote to remove this server. You’ll still need to cast your vote separately.
          </p>
          <template v-if="pending.change.action === 'vote' && pending.proposal">
            <p class="note">
              Vote {{ pending.change.yes ? 'in favor of' : 'against' }}
              {{
                pending.proposal.kind === 'add'
                  ? 'adding this server to'
                  : 'removing this server from'
              }}
              the network? You can only vote once.
            </p>
            <FriendDetails :peer="pending.proposal" />
          </template>
          <p
            class="note"
            v-if="
              pending.change.action === 'request' ||
              pending.change.action === 'enable' ||
              (pending.change.action === 'vote' &&
                pending.proposal?.kind === 'add' &&
                pending.change.yes)
            "
          >
            <template v-if="pending.change.action === 'vote'"
              >Verify the fingerprint with the other owner.
            </template>
            Link only with operators you trust. They can see user IP addresses and issue network
            bans.
          </p>
          <p
            class="small"
            v-if="pending.change.action === 'enable' || pending.change.action === 'disable'"
          >
            This restarts Local IRC and disconnects local users.
          </p>
          <p
            class="small"
            v-else-if="
              pending.change.action === 'request' ||
              (pending.change.action === 'vote' && pending.change.yes)
            "
          >
            Approval restarts Local IRC and disconnects local users.
          </p>
        </div>
        <SecretField
          v-model="password"
          label="Owner password"
          :aria-describedby="hint"
          :disabled="busy"
          autocomplete="current-password"
          autofocus
          required
        />
        <p v-if="failure" role="alert" class="alert">{{ failure }}</p>
        <div class="actions">
          <button type="button" class="button" :disabled="busy" @click="cancel">Cancel</button>
          <button
            :class="[
              'button',
              pending.change.action === 'disable' || pending.change.action === 'remove'
                ? 'danger'
                : 'primary',
            ]"
            :disabled="busy || !password"
          >
            {{ busy ? 'Saving…' : pending.label }}
          </button>
        </div>
      </form>
    </Modal>
  </Teleport>
</template>

<style scoped>
.friends {
  overflow-wrap: anywhere;
}
.wrap {
  flex-wrap: wrap;
}
.status {
  margin-inline-end: 4px;
}
.box {
  background: var(--raised);
  border-radius: var(--round);
  padding: 14px 16px;
}
.box > * + *,
.request {
  margin-top: 9px;
}
.box .grow,
.request .grow {
  flex-basis: 190px;
}
.box .small {
  margin-top: 8px;
}
.votes,
ul {
  gap: 10px;
}
ul {
  list-style: none;
  padding: 0;
}
.address {
  user-select: all;
}
.friends details.peer {
  margin-top: 8px;
  padding-top: 7px;
}
.friends .box details {
  padding-top: 4px;
}
.friends .box summary {
  font-size: 13px;
  color: var(--subtle);
}
@media (max-width: 450px) {
  .request button {
    width: 100%;
  }
}
</style>
