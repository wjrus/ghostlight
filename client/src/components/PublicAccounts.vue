<script setup lang="ts">
import { RefreshCw } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, watch, ref, shallowRef, useId } from 'vue'
import type { Moderation, ModerationChange, PublicPerson } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import Modal from './Modal.vue'
import SecretField from './SecretField.vue'

const views = ['Accounts', 'Guests', 'Bans'] as const
const view = ref<(typeof views)[number]>('Accounts')
const data = shallowRef<Moderation>()
const search = ref<HTMLInputElement>()
const query = ref('')
const busy = ref(false)
const failure = ref('')
const note = ref('')
const form = ref<HTMLFormElement>()
const password = ref('')
const hint = useId()
const pending = shallowRef<ModerationChange & { name: string; address: boolean }>()
const status = { online: 'Online', connecting: 'Connecting', offline: 'Offline' }
const titles = { kick: 'Kick from server', ban: 'Ban from server', unban: 'Lift ban' }
const actionLabel = computed(() => {
  if (pending.value?.action === 'kick') return 'Kick'
  if (pending.value?.action === 'unban') return 'Unban'
  return pending.value?.address ? 'Ban address' : 'Ban account'
})
const placeholders = {
  Accounts: 'Account name or nickname',
  Guests: 'Nickname',
  Bans: 'Name on ban',
}
const dates = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })

const groups = computed(() => ({
  Accounts: data.value?.people.filter((person) => person.account) ?? [],
  Guests: data.value?.people.filter((person) => !person.account) ?? [],
  Bans: data.value?.bans ?? [],
}))
const filter = computed(() => query.value.trim().toLowerCase())
function matches(value?: string) {
  return value?.toLowerCase().includes(filter.value)
}
const online = computed(
  () => data.value?.people.filter((person) => person.status === 'online').length ?? 0,
)
const rank = { online: 0, connecting: 1, offline: 2 }
const people = computed(() =>
  view.value === 'Bans'
    ? []
    : groups.value[view.value]
        .filter((person) => matches(person.account) || matches(person.nick))
        .sort((a, b) => rank[a.status] - rank[b.status]),
)
const bans = computed(() => groups.value.Bans.filter((ban) => matches(ban.name)))
const empty = computed(() => (view.value === 'Bans' ? !bans.value.length : !people.value.length))

function select(next: typeof view.value) {
  view.value = next
  query.value = note.value = ''
}

let reading: AbortController | undefined
async function refresh(background = false) {
  if (busy.value || pending.value || (background && (document.hidden || reading))) return
  reading?.abort()
  const request = new AbortController()
  reading = request
  if (!background) {
    busy.value = true
    failure.value = note.value = ''
  }
  try {
    const result = await get(
      'moderation',
      undefined,
      AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    )
    if (!request.signal.aborted) {
      data.value = result
      failure.value = ''
    }
  } catch (reason) {
    if (!request.signal.aborted) failure.value = errorText(reason)
  } finally {
    if (reading === request) reading = undefined
    if (!background) busy.value = false
  }
}

function confirm(action: 'kick' | 'ban', person: PublicPerson) {
  const name = person.account || person.nick
  if (name) pending.value = { action, id: person.id, name, address: !person.account }
}

function cancel() {
  if (busy.value) return
  password.value = failure.value = ''
  pending.value = undefined
}

async function submit() {
  if (busy.value || !pending.value || !password.value) return
  reading?.abort()
  const { action, id, name, address } = pending.value
  busy.value = true
  failure.value = note.value = ''
  try {
    const result = post('moderation', { action, id, password: password.value })
    password.value = ''
    data.value = await result
    pending.value = undefined
    const subject = address && action !== 'kick' ? 'The address used by ' + name : name
    note.value =
      subject + { kick: ' was disconnected.', ban: ' was banned.', unban: ' was unbanned.' }[action]
  } catch (reason) {
    failure.value = errorText(reason)
  } finally {
    busy.value = false
    await nextTick()
    if (pending.value) form.value?.querySelector('input')?.focus()
    else search.value?.focus()
  }
}

// Do not reorder a list under the keyboard or replace a confirmation target.
watch(pending, (value) => {
  if (value) reading?.abort()
})
let timer: number
onMounted(() => {
  void refresh()
  timer = window.setInterval(() => {
    if (!document.activeElement?.closest('.directory li')) void refresh(true)
  }, 15000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  reading?.abort()
})
</script>

<template>
  <div class="directory">
    <div role="group" aria-label="Public IRC lists" class="row views">
      <button
        v-for="name in views"
        :key="name"
        type="button"
        class="quiet"
        :aria-pressed="name === view"
        @click="select(name)"
      >
        {{ name }} <span v-if="data">{{ groups[name].length }}</span>
      </button>
    </div>
    <div class="row">
      <input
        ref="search"
        type="search"
        v-model="query"
        class="control grow"
        :aria-label="'Search ' + view.toLowerCase()"
        :placeholder="placeholders[view]"
        autocapitalize="none"
        autocomplete="off"
        spellcheck="false"
      />
      <button
        class="icon"
        type="button"
        aria-label="Refresh public accounts"
        title="Refresh public accounts"
        :disabled="busy"
        @click="refresh()"
      >
        <RefreshCw />
      </button>
    </div>
    <p v-if="data" class="small note">{{ online }} online on IRC · Updates every 15 seconds</p>
    <p v-if="failure && !pending" role="alert" class="alert">{{ failure }}</p>
    <p v-else-if="!data" role="status" class="note">Loading public accounts…</p>
    <template v-else>
      <p v-if="note" class="success" role="status">{{ note }}</p>
      <p v-else-if="!busy" class="sr-only" role="status">List refreshed.</p>
      <p v-if="empty" role="status" class="note">
        {{ filter ? 'No matches.' : 'No ' + view.toLowerCase() + ' yet.' }}
      </p>
      <ul v-else-if="view === 'Bans'" aria-label="Bans">
        <li v-for="ban in bans" :key="ban.id" class="row">
          <div class="grow">
            <strong>{{ ban.name }}</strong>
            <p class="small">
              {{ ban.kind === 'address' ? 'Guest address' : 'Account' }} ·
              {{ dates.format(ban.createdAt) }}
            </p>
          </div>
          <button
            type="button"
            class="button"
            :disabled="busy"
            :aria-label="'Unban ' + ban.kind + ' for ' + ban.name"
            @click="
              pending = {
                action: 'unban',
                id: ban.id,
                name: ban.name,
                address: ban.kind === 'address',
              }
            "
          >
            Unban
          </button>
        </li>
      </ul>
      <ul v-else :aria-label="view">
        <li v-for="person in people" :key="person.id" class="row">
          <div class="grow">
            <strong>{{ person.account || person.nick }}</strong>
            <span
              v-if="person.account && person.nick && person.account !== person.nick"
              class="note"
            >
              as {{ person.nick }}</span
            >
            <p
              class="small"
              :title="
                person.connectedAt ? 'Connected ' + dates.format(person.connectedAt) : undefined
              "
            >
              <span class="status" :class="person.status" aria-hidden="true"></span>
              {{ status[person.status] }}
              <template v-if="person.direct"> · IRC client</template>
              <template v-if="person.account">
                · {{ person.signedIn ? 'Signed in' : 'Signed out' }}</template
              >
            </p>
          </div>
          <span v-if="person.banned" class="small danger">Banned</span>
          <div v-else class="row buttons">
            <button
              v-if="!person.account || person.signedIn || person.status !== 'offline'"
              type="button"
              class="quiet"
              :disabled="busy"
              :aria-label="'Kick ' + (person.account || person.nick)"
              @click="confirm('kick', person)"
            >
              Kick
            </button>
            <button
              type="button"
              class="quiet danger"
              :disabled="busy"
              :aria-label="
                person.account ? 'Ban account ' + person.account : 'Ban address for ' + person.nick
              "
              @click="confirm('ban', person)"
            >
              Ban
            </button>
          </div>
        </li>
      </ul>
    </template>
  </div>
  <Teleport v-if="pending" to=".workspace">
    <Modal size="small" :title="titles[pending.action]" @close="cancel">
      <form ref="form" class="stack" @submit.prevent="submit">
        <div :id="hint" class="stack">
          <h3>{{ pending.address ? 'Guest' : 'Account' }} · {{ pending.name }}</h3>
          <p v-if="pending.action === 'kick'" class="note">
            This ends the browser session and disconnects {{ pending.name }} from the entire IRC
            server. They can return immediately.
          </p>
          <p v-else-if="pending.action === 'unban'" class="note">
            {{
              pending.address
                ? 'Everyone sharing this guest’s IP address can join again. Separate account bans still apply.'
                : 'This account can sign in again. Separate address bans still apply.'
            }}
          </p>
          <p v-else-if="pending.address" class="note">
            This disconnects <strong>everyone sharing this guest’s IP address</strong> from public
            IRC, including people with saved accounts. It blocks guest access, signup and public
            sign-in from that address until you lift the ban.
          </p>
          <p v-else class="note">
            This disconnects the account and blocks sign-in until you lift the ban. Other accounts
            and guest access are unaffected.
          </p>
        </div>
        <SecretField
          label="Owner password"
          v-model="password"
          autocomplete="current-password"
          :aria-describedby="hint"
          autofocus
          required
          :disabled="busy"
        />
        <p v-if="failure" role="alert" class="alert">{{ failure }}</p>
        <div class="actions">
          <button type="button" class="button" :disabled="busy" @click="cancel">Cancel</button>
          <button
            class="button"
            :class="pending.action === 'unban' ? 'primary' : 'danger'"
            :disabled="busy || !password"
          >
            {{ actionLabel }}
          </button>
        </div>
      </form>
    </Modal>
  </Teleport>
</template>

<style scoped>
.directory {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
.views {
  padding: 3px;
  gap: 2px;
  background: var(--side-bg);
  border-radius: var(--round);
  flex-wrap: wrap;
}
.views button {
  flex: 1 1 auto;
  gap: 6px;
  padding-inline: 5px;
}
.views [aria-pressed='true'] {
  color: var(--selected-text);
  background: var(--highlight);
  font-weight: 600;
}
.views span {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
ul {
  margin: 0;
  padding: 0;
}
li {
  overflow-wrap: anywhere;
  padding-block: 12px;
}
li + li {
  border-top: 1px solid var(--line);
}
.small {
  margin-top: 3px;
}
.status {
  margin-inline-end: 3px;
}
.buttons {
  gap: 2px;
}
</style>
