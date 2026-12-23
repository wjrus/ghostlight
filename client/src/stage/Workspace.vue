<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Hash,
  Inbox,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquarePlus,
  Plus,
  Search,
  Settings2,
  Slash,
  Users,
  X,
} from '@lucide/vue'
import type { StageNetwork, StageState } from '../../../demo/contract.ts'
import Modal from '../components/Modal.vue'
import Wordmark from '../components/Wordmark.vue'
import ChatLog from './ChatLog.vue'
import NetworkDialog from './NetworkDialog.vue'
import { nicknameColor, useConversations } from './conversations.ts'
import { post, problem, StageError } from './session.ts'

const props = defineProps<{
  state: StageState
  available: boolean
  leaving: boolean
  error: string
}>()
const emit = defineEmits<{ signup: []; leave: [disconnect?: boolean] }>()
const { groups, chats, current, total, draft, drafts, following, select, open, close } =
  useConversations(() => props.state)
const network = computed(() => current.value?.network ?? props.state.networks[0])
const live = computed(() => props.available && network.value?.online)
const status = computed(() => {
  if (props.leaving) return 'Leaving…'
  if (!props.available) return 'Reconnecting…'
  return live.value ? 'Live' : network.value?.connecting ? 'Connecting…' : 'Offline'
})
const compact = window.matchMedia('(max-width: 800px)')
const mobile = ref(compact.matches)
const panel = ref<'chats' | 'members'>()
const roster = ref(true)
const membersOpen = computed(
  () => current.value?.channel && (mobile.value ? panel.value === 'members' : roster.value),
)
const collapsed = ref(new Set<string>())
const modal = ref<
  'network' | 'join' | 'query' | 'jump' | 'unread' | 'account' | 'close' | 'commands'
>()
const targetNetwork = ref('')
const chosen = computed(() => props.state.networks.find((item) => item.id === targetNetwork.value))
const target = ref('')
const dialogError = ref('')
const working = ref(false)
const memberFilter = ref('')
const search = ref('')
const searching = ref(false)
const field = ref<HTMLInputElement>()
const transcript = ref<InstanceType<typeof ChatLog>>()
const filter = ref<HTMLInputElement>()
const issue = ref('')
const sending = ref(false)
const bytes = computed(() => new TextEncoder().encode(draft.value).length)
const matches = computed(
  () =>
    current.value?.lines.filter((line) =>
      (line.nick + ' ' + line.text).toLowerCase().includes(search.value.toLowerCase()),
    ) ?? [],
)
const members = computed(
  () =>
    current.value?.channel?.members.filter((member) =>
      member.nick.toLowerCase().includes(memberFilter.value.toLowerCase()),
    ) ?? [],
)
const choices = computed(() =>
  chats.value.filter(
    (chat) =>
      (modal.value !== 'unread' || chat.unread) &&
      (chat.network.name + ' ' + chat.target).toLowerCase().includes(target.value.toLowerCase()),
  ),
)
const fixed = computed(() => current.value?.id === 'stage/#stage')
const shortcuts = [
  ['/join #channel', 'Join a channel'],
  ['/msg nick text', 'Send a direct message'],
  ['/query nick', 'Open a direct conversation'],
  ['/me waves', 'Send an action'],
  ['/part', 'Leave this channel'],
]

function resize() {
  mobile.value = compact.matches
  panel.value = undefined
}
compact.addEventListener('change', resize)
function show(view: typeof modal.value, net?: StageNetwork) {
  targetNetwork.value = net?.id ?? ''
  modal.value = view
  target.value = dialogError.value = ''
}
function dismiss() {
  if (!working.value) modal.value = undefined
}
function signOut(disconnect = false) {
  dismiss()
  emit('leave', disconnect)
}
function chatView() {
  panel.value = modal.value = undefined
  if (!mobile.value) void nextTick(() => field.value?.focus())
}
function choose(id: string) {
  select(id)
  chatView()
}
function toggleSearch() {
  searching.value = !searching.value
  if (searching.value) void nextTick(() => filter.value?.focus())
  else {
    search.value = ''
    field.value?.focus()
  }
}
watch(
  () => current.value?.id,
  () => {
    searching.value = false
    search.value = memberFilter.value = issue.value = ''
    if (modal.value === 'close') modal.value = undefined
  },
)

async function confirmChat() {
  if (!chosen.value || working.value) return
  working.value = true
  dialogError.value = ''
  try {
    if (modal.value === 'close' && current.value) await close(chosen.value, current.value.target)
    else await open(chosen.value, target.value, modal.value === 'join')
    chatView()
  } catch (reason) {
    dialogError.value = problem(reason)
  } finally {
    working.value = false
  }
}
async function message(nick: string) {
  if (!network.value || working.value) return
  working.value = true
  issue.value = ''
  try {
    await open(network.value, nick, false)
    chatView()
  } catch (reason) {
    panel.value = undefined
    issue.value = problem(reason)
  } finally {
    working.value = false
  }
}
function insert(command: string) {
  draft.value = command.split(' ')[0] + ' '
  modal.value = undefined
  void nextTick(() => field.value?.focus())
}

function complete(event: KeyboardEvent) {
  const box = field.value
  if (!box || event.shiftKey || box.selectionStart !== draft.value.length) return
  const word = draft.value.split(/\s/).pop()
  if (!word) return
  const name = current.value?.channel?.members.find((member) =>
    member.nick.toLowerCase().startsWith(word.toLowerCase()),
  )?.nick
  if (!name) return
  event.preventDefault()
  draft.value = draft.value.slice(0, -word.length) + name + (word === draft.value ? ': ' : ' ')
}

async function submit() {
  const chat = current.value
  const original = draft.value
  const text = original.trim()
  if (!chat || !live.value || !text || sending.value || bytes.value > 400) return
  sending.value = true
  issue.value = ''
  const { network: net, target: destination } = chat
  const send = (target: string, text: string) => post('input', { networkId: net.id, target, text })
  try {
    const [verb, arg, ...rest] = text.split(/ +/)
    if (verb === '/join' && arg && !rest.length) await open(net, arg, true)
    else if (
      verb === '/part' &&
      (!arg || arg.toLowerCase() === destination.toLowerCase()) &&
      !rest.length &&
      chat.channel &&
      !fixed.value
    )
      await close(net, destination)
    else if (
      (verb === '/msg' || verb === '/query') &&
      arg &&
      !arg.startsWith('#') &&
      (!rest.length || verb === '/msg')
    ) {
      await open(net, arg, false)
      if (rest.length) await send(arg, rest.join(' '))
    } else if (!text.startsWith('/') || text.startsWith('/me ')) {
      await send(destination, text)
    } else
      throw new StageError('Try /join #channel, /part, /query nick, /msg nick text or /me waves.')
    if (drafts.get(chat.id) === original) drafts.delete(chat.id)
    if (current.value?.id === chat.id) {
      following.value = true
      transcript.value?.latest()
    }
  } catch (reason) {
    issue.value = problem(reason, 'Send unconfirmed. Check your chat before trying again.')
  } finally {
    sending.value = false
  }
}
function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    show('jump')
  } else if (event.key === 'Escape') {
    if (panel.value) panel.value = undefined
    else if (searching.value) toggleSearch()
    else field.value?.focus()
  } else if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault()
    const list = chats.value
    const index = list.findIndex((chat) => chat.id === current.value?.id)
    const next = list[(index + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]
    if (next) choose(next.id)
  }
}
window.addEventListener('keydown', keydown)
onUnmounted(() => {
  compact.removeEventListener('change', resize)
  window.removeEventListener('keydown', keydown)
})
</script>

<template>
  <main class="room" :class="{ roster: membersOpen }">
    <nav v-if="!mobile || panel === 'chats'" class="sidebar" aria-label="Conversations">
      <header class="bar row">
        <button v-if="mobile" class="icon" aria-label="Back to chat" @click="panel = undefined">
          <ArrowLeft />
        </button>
        <Wordmark />
        <button
          class="icon end"
          title="Find a chat (Ctrl or ⌘ K)"
          aria-label="Find a chat"
          @click="show('jump')"
        >
          <Search />
        </button>
      </header>
      <div class="networks">
        <button class="catchup nav-row" @click="show('unread')">
          <Inbox />Catch up<span v-if="total" class="count">{{ total }}</span>
        </button>
        <div class="eyebrow row">
          Networks
          <button
            class="icon end"
            :aria-label="state.account ? 'Add network' : 'Sign up to add a network'"
            :title="state.account ? 'Add network' : 'Sign up to add a network'"
            @click="state.account ? show('network') : emit('signup')"
          >
            <Plus />
          </button>
        </div>
        <section
          v-for="group in groups"
          :key="group.network.id"
          :aria-label="group.network.name"
          class="network"
        >
          <div class="net-title row">
            <button
              class="row grow"
              :aria-expanded="!collapsed.has(group.network.id)"
              @click="
                collapsed.has(group.network.id)
                  ? collapsed.delete(group.network.id)
                  : collapsed.add(group.network.id)
              "
            >
              <ChevronRight v-if="collapsed.has(group.network.id)" /><ChevronDown v-else />
              <span
                class="status"
                :class="
                  group.network.online
                    ? 'online'
                    : group.network.connecting
                      ? 'connecting'
                      : 'offline'
                "
              ></span>
              <bdi class="truncate">{{ group.network.name }}</bdi>
            </button>
            <button
              v-if="group.network.id !== 'stage'"
              class="icon"
              :aria-label="'Network settings for ' + group.network.name"
              @click="show('network', group.network)"
            >
              <Settings2 />
            </button>
          </div>
          <template v-if="!collapsed.has(group.network.id)">
            <p v-if="group.network.error" class="danger small">{{ group.network.error }}</p>
            <p v-else-if="!group.network.online" class="small">
              {{ group.network.connecting ? 'Connecting…' : 'Offline' }}
            </p>
            <template v-for="kind in ['channels', 'queries'] as const" :key="kind">
              <div v-if="kind === 'queries'" class="eyebrow row">
                Direct messages
                <button
                  class="icon end"
                  :disabled="!group.network.online || !available"
                  aria-label="New direct message"
                  title="New direct message"
                  @click="show('query', group.network)"
                >
                  <MessageSquarePlus />
                </button>
              </div>
              <button
                v-for="chat in group[kind]"
                :key="chat.id"
                class="nav-row"
                :aria-current="current?.id === chat.id ? 'page' : undefined"
                :title="chat.target"
                :class="{ unread: chat.unread }"
                @click="choose(chat.id)"
              >
                <MessageCircle v-if="!chat.channel" />
                <bdi class="truncate grow"
                  ><span v-if="chat.channel" class="hash">#</span
                  >{{ chat.channel ? chat.target.slice(1) : chat.target }}</bdi
                >
                <small v-if="drafts.has(chat.id)" class="draft">Draft</small>
                <span v-if="chat.unread" class="count"
                  >{{ chat.unread }}<span class="sr-only"> unread</span></span
                >
              </button>
              <button
                v-if="kind === 'channels'"
                class="nav-row small"
                :disabled="!group.network.online || !available"
                @click="show('join', group.network)"
              >
                <Plus />Join channel
              </button>
            </template>
          </template>
        </section>
      </div>
      <footer>
        <div v-if="!state.account" class="save-invite">
          <p class="small">Choose a nickname and save your channels and recent chats.</p>
          <button class="button primary wide" :disabled="!available" @click="emit('signup')">
            Sign up
          </button>
        </div>
        <div class="row identity">
          <span class="avatar">{{ (state.account || state.nick).slice(0, 1) }}</span>
          <div class="grow">
            <bdi class="truncate">{{ state.account || state.nick }}</bdi>
            <p class="small">{{ state.account ? 'Account' : 'Guest' }}</p>
          </div>
          <button
            v-if="state.account"
            class="icon"
            aria-label="Sign out options"
            title="Sign out options"
            @click="show('account')"
          >
            <LogOut />
          </button>
          <button v-else class="quiet" :disabled="leaving" @click="emit('leave')">Leave</button>
        </div>
      </footer>
    </nav>

    <section v-show="!mobile || !panel" class="chat" aria-label="Chat">
      <header class="bar row">
        <button
          v-if="mobile"
          class="icon sidebar-toggle"
          :aria-label="'Show conversations' + (total ? ', ' + total + ' unread' : '')"
          @click="panel = 'chats'"
        >
          <Menu /><span v-if="total" class="count">{{ total }}</span>
        </button>
        <div class="grow">
          <h1 class="row">
            <Hash v-if="current?.channel" /><MessageCircle v-else /><bdi class="truncate">{{
              current?.channel ? current.target.slice(1) : current?.target || 'Stage'
            }}</bdi
            ><span class="status" :class="live ? 'online' : 'connecting'"></span>
          </h1>
          <p class="topic truncate">
            <span role="status">{{ status }}</span> ·
            {{ current?.channel?.topic || (current?.channel ? network?.name : 'Direct message') }}
          </p>
        </div>
        <button
          v-if="mobile && !state.account"
          class="button primary signup"
          :disabled="!available"
          @click="emit('signup')"
        >
          Sign up
        </button>
        <button
          class="icon"
          title="Search messages"
          aria-label="Search messages"
          :aria-pressed="searching"
          @click="toggleSearch"
        >
          <Search />
        </button>
        <button
          v-if="current?.channel"
          class="quiet people"
          :class="{ selected: membersOpen }"
          :aria-label="'Show members · ' + current.channel.members.length"
          :aria-expanded="!!membersOpen"
          @click="mobile ? (panel = 'members') : (roster = !roster)"
        >
          <Users />{{ current.channel.members.length }}
        </button>
        <button
          v-if="current && !fixed"
          class="icon"
          :title="current.channel ? 'Leave channel' : 'Close conversation'"
          :aria-label="current.channel ? 'Leave channel' : 'Close conversation'"
          @click="show('close', network)"
        >
          <LogOut v-if="current.channel" /><X v-else />
        </button>
      </header>
      <div v-if="searching" class="row search-chat">
        <input
          class="control grow"
          type="search"
          ref="filter"
          v-model="search"
          aria-label="Search recent messages"
          placeholder="Search recent messages"
        />
        <button class="icon" aria-label="Close search" @click="toggleSearch"><X /></button>
      </div>
      <ChatLog
        v-if="current"
        :key="current.id"
        :target="current.target"
        :nick="current.network.nick"
        :lines="matches"
        :search="search"
        v-model:following="following"
        ref="transcript"
        @message="message"
      />
      <div v-else class="grow"></div>
      <form class="composer" @submit.prevent="submit">
        <p v-if="issue || error" class="alert" role="alert">{{ issue || error }}</p>
        <div class="entry row">
          <button
            class="icon"
            type="button"
            aria-label="Chat commands"
            title="Chat commands"
            @click="show('commands')"
          >
            <Slash />
          </button>
          <input
            ref="field"
            class="grow"
            v-model="draft"
            autocomplete="off"
            :aria-label="'Message ' + current?.target"
            :placeholder="'Message ' + (current?.target || '#stage')"
            :aria-invalid="bytes > 400"
            @keydown.tab="complete"
          />
          <span v-if="bytes >= 330" class="small" :class="{ danger: bytes > 400 }" role="status"
            >{{ bytes }} / 400</span
          >
          <button
            class="button primary"
            title="Send message"
            aria-label="Send message"
            :disabled="!live || sending || !draft.trim() || bytes > 400"
          >
            <ArrowUp />
          </button>
        </div>
      </form>
    </section>

    <aside v-if="membersOpen" class="members" aria-label="People">
      <header class="bar row">
        <button v-if="mobile" class="icon" aria-label="Back to chat" @click="panel = undefined">
          <ArrowLeft />
        </button>
        <h2 class="eyebrow">Members · {{ current?.channel?.members.length }}</h2>
      </header>
      <div class="filter row">
        <Search /><input
          type="search"
          class="grow"
          v-model="memberFilter"
          placeholder="Filter"
          aria-label="Filter members"
        />
      </div>
      <ul aria-label="Members">
        <li v-for="member in members" :key="member.nick">
          <button
            class="row"
            :disabled="member.nick === network?.nick || !live || working"
            :title="'Message ' + member.nick"
            @click="message(member.nick)"
          >
            <span v-if="member.nick !== network?.nick" class="sr-only">Message </span>
            <span class="prefix">{{ member.prefix }}</span>
            <bdi class="nick truncate" :class="nicknameColor(member.nick)">{{ member.nick }}</bdi>
            <small class="end" v-if="member.nick === network?.nick">you</small>
          </button>
        </li>
      </ul>
      <p v-if="!members.length" class="small">No members found.</p>
    </aside>
  </main>

  <NetworkDialog v-if="modal === 'network'" :network="chosen" :nick="state.nick" @close="dismiss" />
  <Modal v-else-if="modal === 'account'" title="Sign out" size="small" @close="dismiss">
    <div class="stack">
      <p>
        Sign out to keep collecting messages while you’re away. Disconnect to pause all networks
        until you sign in again.
      </p>
      <button class="button primary" @click="signOut()">Sign out</button>
      <button class="button" @click="signOut(true)">Disconnect &amp; sign out</button>
    </div>
  </Modal>
  <Modal v-else-if="modal === 'commands'" title="Chat commands" size="small" @close="dismiss">
    <div class="stack">
      <p class="note">Select a command to start a new draft.</p>
      <button
        v-for="[command, description] in shortcuts"
        :key="command"
        class="command row"
        @click="insert(command!)"
      >
        <code>{{ command }}</code><span class="small">{{ description }}</span>
      </button>
      <p class="small">
        Tab completes a nickname. Ctrl or ⌘ K finds a chat. Alt ↑ and Alt ↓ switch chats.
      </p>
    </div>
  </Modal>
  <Modal
    v-else-if="modal === 'jump' || modal === 'unread'"
    :title="modal === 'jump' ? 'Find a chat' : 'Catch up'"
    @close="dismiss"
  >
    <div class="stack">
      <input
        class="control"
        type="search"
        autofocus
        v-model="target"
        aria-label="Find a chat"
        placeholder="Filter by nickname, channel or network"
        @keydown.enter="choices[0] && choose(choices[0].id)"
      />
      <button v-for="chat in choices" :key="chat.id" class="nav-row" @click="choose(chat.id)">
        <span class="truncate grow">{{ chat.target }} · {{ chat.network.name }}</span
        ><span v-if="chat.unread" class="count">{{ chat.unread }}</span>
      </button>
      <p v-if="!choices.length" class="small">
        {{ target || modal === 'jump' ? 'No chats found.' : 'You’re caught up.' }}
      </p>
    </div>
  </Modal>
  <Modal
    v-else-if="modal === 'close' && current"
    :title="current.channel ? 'Leave channel?' : 'Close conversation?'"
    size="small"
    @close="dismiss"
  >
    <form class="stack" @submit.prevent="confirmChat">
      <p>
        {{ current.target }} · {{ current.network.name }}
        <span v-if="draft">You’ll lose the unsent draft.</span>
      </p>
      <p v-if="dialogError" class="alert" role="alert">{{ dialogError }}</p>
      <div class="actions">
        <button class="quiet" type="button" :disabled="working" @click="dismiss">Cancel</button>
        <button class="button danger" :disabled="working">
          {{ current.channel ? 'Leave channel' : 'Close conversation' }}
        </button>
      </div>
    </form>
  </Modal>
  <Modal
    v-else-if="modal === 'join' || modal === 'query'"
    :title="modal === 'join' ? 'Join channel' : 'New direct message'"
    size="small"
    @close="dismiss"
  >
    <form class="stack" @submit.prevent="confirmChat">
      <label class="field">
        <span>{{ modal === 'join' ? 'Channel' : 'Nickname' }} on {{ chosen?.name }}</span>
        <input
          v-model="target"
          autofocus
          required
          autocapitalize="none"
          autocomplete="off"
          spellcheck="false"
          :placeholder="modal === 'join' ? '#coffee' : 'Nickname'"
        />
        <small v-if="modal === 'join'"
          >Use letters, numbers, dashes, underscores or periods. Up to 8 channels per
          network.</small
        >
      </label>
      <p v-if="dialogError" class="alert" role="alert">{{ dialogError }}</p>
      <button class="button primary" :disabled="working || !target.trim()">
        {{ modal === 'join' ? 'Join channel' : 'Open conversation' }}
      </button>
    </form>
  </Modal>
</template>
