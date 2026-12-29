<script setup lang="ts">
import {
  Bell,
  BellOff,
  Hash,
  Link2,
  Lock,
  LogOut,
  Menu,
  Minimize2,
  MessageCircle,
  Plug,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  ShieldAlert,
  Terminal,
  Users,
  X,
} from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { ChannelPreviewMode, Chat, Message, Network } from '../../../contract.ts'
import { errorText, post } from '../api.ts'
import { canUse, useStage } from '../useStage.ts'
import { containsSecret } from '../message-plan.ts'
import { plainText } from '../chat.ts'
import type { Draft } from '../composer.ts'
import type { MobileFilter } from '../mobile.ts'
import type { Preferences } from '../preferences.ts'
import ConnectionDetails from './ConnectionDetails.vue'
import Composer from './Composer.vue'
import Formatted from './Formatted.vue'
import Modal from './Modal.vue'
import Transcript from './Transcript.vue'
import EpicActions from './EpicActions.vue'
import SensitiveTranscript from './SensitiveTranscript.vue'

const props = defineProps<{
  bookmarks: ReadonlySet<number>
  reminders: ReadonlySet<number>
  network: Network
  chat: Chat
  draft: Draft
  connected: boolean
  manageLocal?: boolean
  revision: number
  readable: boolean
  narrow: boolean
  otherAlertChats?: number
  focusMode: boolean
  membersOpen: boolean
  preferences: Preferences
  channelMode: ChannelPreviewMode
  muted: boolean
  send: (value: string) => Promise<void>
}>()
const emit = defineEmits<{
  moveMobile: [direction: 1 | -1, filter: MobileFilter]
  room: []
  erase: [message: Message]
  bookmark: [message: Message]
  remind: [message: Message]
  menu: []
  exitFocus: []
  members: []
  edit: []
  manage: []
  previews: []
  mute: [value: boolean]
  member: [nick: string]
  channel: [name: string]
  join: []
}>()
const hosted = useStage()
const search = ref(false)
const searchToggle = ref<HTMLButtonElement>()
watch(
  search,
  (open) => {
    if (!open && document.activeElement === document.body) searchToggle.value?.focus()
  },
  { flush: 'post' },
)
const privateReady = ref(false)
const showTopic = ref(false)
const leaving = ref(false)
const problem = ref('')
const busy = ref(false)
const transcript = ref<InstanceType<typeof Transcript>>()
const privateTranscript = ref<InstanceType<typeof SensitiveTranscript>>()
const composer = ref<InstanceType<typeof Composer>>()
const isServer = computed(() => props.chat.kind === 'server')
const channel = computed(() => props.chat.kind === 'channel')
const muteLabel = computed(() => (props.muted ? 'Unmute ' : 'Mute ') + props.chat.target)
const online = computed(() => props.network.status === 'online')
const unverified = computed(() => props.network.tls && props.network.skipCertificateVerification)
const nick = computed(() => props.network.currentNick || props.network.nick)
const subtitle = computed(() => {
  const network = props.network
  if (isServer.value && network.id === 'stage') return 'Local IRC · ' + network.status
  if (isServer.value) return network.host + ':' + network.port + ' · ' + network.status
  if (channel.value) return network.name + ' · No topic set'
  return online.value
    ? 'DM as ' + nick.value + ' · ' + network.name
    : network.name + ' · Direct message'
})

async function action(path: 'connect' | 'join' | 'part' | 'close') {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    await post(path, { networkId: props.network.id, target: props.chat.target })
    leaving.value = false
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

function seedHistory(values: string[]) {
  if (!props.draft.previous.length)
    props.draft.previous = values.filter((text) => !containsSecret(text))
}

function focus(explicit = false) {
  if (explicit || !search.value) composer.value?.focus()
}

function showChannel(name: string) {
  showTopic.value = false
  emit('channel', name)
}

function append(message: Message) {
  transcript.value?.append(message)
}

function mention(value: string) {
  composer.value?.insertNick(value)
}

function insert(text: string) {
  composer.value?.insert(text)
}
function quote(message: Message) {
  const text = plainText(message.text).replace(/\s+/g, ' ').trim()
  const excerpt = Array.from(text)
  insert(
    '> ' +
      (message.nick ? '<' + message.nick + '> ' : '') +
      excerpt.slice(0, 100).join('') +
      (excerpt.length > 100 ? '…' : '') +
      ' — ',
  )
}
defineExpose({
  live: computed(() => !!transcript.value?.live),
  focus,
  append,
  mention,
  quote,
  insert,
  focusOn: (nick: string) => transcript.value?.focusOn(nick),
  jump: (id: number) => transcript.value?.jump(id),
  firstUnread: () => transcript.value?.firstUnread(),
  newest: () => transcript.value?.newest(),
})

function sent() {
  search.value = false
  transcript.value?.newest()
}

function sendLine(text: string) {
  // The composer has already handled confirmations, cancellation and any
  // send delay. Keep its original promise for draft recovery on failure.
  const request = props.send(text)
  if (!props.draft.private) transcript.value?.previewSend(text, request)
  return request
}

function clearScreen() {
  const current = transcript.value ?? privateTranscript.value
  current?.clearScreen()
}
</script>

<template>
  <main class="chat" @keydown.esc="search = false">
    <header class="chat-heading row">
      <button
        v-if="narrow && !focusMode"
        type="button"
        class="icon"
        aria-label="Open networks"
        @click="emit('menu')"
      >
        <Menu />
      </button>
      <div class="title-block grow">
        <div class="row heading-status">
          <h1 class="row" tabindex="-1">
            <Terminal v-if="isServer" />
            <MessageCircle v-else-if="chat.kind === 'query'" />
            <Hash v-else-if="chat.target.startsWith('#')" />
            <span v-else>&amp;</span>
            <span class="truncate">{{
              isServer ? network.name : channel ? chat.target.slice(1) : chat.target
            }}</span>
          </h1>
          <ConnectionDetails :network="network" compact />
          <code
            v-if="!narrow && channel && connected && online && chat.joined && chat.modes"
            class="channel-modes truncate"
            :title="'Channel modes ' + chat.modes"
            ><span class="sr-only">Channel modes </span>{{ chat.modes }}</code
          >
        </div>
        <div class="byline">
          <button
            v-if="unverified"
            type="button"
            class="unverified"
            title="The server’s identity is unverified. Open network settings."
            aria-label="Unverified TLS. The server’s identity is unverified. Open network settings."
            @click="emit('edit')"
          >
            <ShieldAlert /> Unverified TLS
          </button>
          <button
            v-if="chat.topic"
            type="button"
            class="topic truncate"
            title="View topic"
            @click="showTopic = true"
          >
            {{ plainText(chat.topic) }}
          </button>
          <p
            v-else
            class="subtitle truncate"
            :aria-live="chat.kind === 'query' ? 'polite' : undefined"
          >
            <Lock v-if="isServer && network.tls && !unverified" />{{ subtitle }}
          </p>
        </div>
      </div>
      <button
        v-if="focusMode"
        type="button"
        class="quiet"
        aria-label="Exit focus mode"
        @click="emit('exitFocus')"
      >
        <Minimize2 /> Exit focus
      </button>
      <div v-else class="toolbar">
        <button
          type="button"
          class="icon"
          title="Chat options"
          aria-label="Chat options"
          @click="emit('room')"
        >
          <SlidersHorizontal />
        </button>
        <button
          v-if="canUse(hosted, 'previews') && channel && !chat.history?.sensitive"
          type="button"
          class="icon"
          :class="{ active: channelMode !== 'default' }"
          :aria-label="'Link previews for ' + chat.target"
          :title="'Link previews for ' + chat.target"
          aria-haspopup="dialog"
          @click="emit('previews')"
        >
          <Link2 />
        </button>
        <button
          v-else-if="chat.kind === 'query' && !chat.history?.sensitive"
          type="button"
          class="quiet shortcut"
          :class="{ customized: muted }"
          :aria-label="muteLabel"
          :title="muteLabel + ' on ' + network.name"
          @click="emit('mute', !muted)"
        >
          <BellOff v-if="muted" /><Bell v-else /><span>{{ muted ? 'Unmute' : 'Mute' }}</span>
        </button>
        <button
          v-if="isServer && online"
          type="button"
          class="icon"
          title="Join channel"
          aria-label="Join channel"
          @click="emit('join')"
        >
          <Plus />
        </button>
        <button
          type="button"
          class="icon"
          v-if="!chat.history?.sensitive"
          ref="searchToggle"
          :class="{ active: search }"
          :aria-pressed="search"
          title="Search messages"
          aria-label="Search messages"
          @click="search = !search"
        >
          <Search />
        </button>
        <button
          v-if="channel && !chat.history?.sensitive"
          class="member-toggle row"
          :class="{ active: membersOpen }"
          type="button"
          :aria-expanded="membersOpen"
          :aria-controls="membersOpen ? 'pane-members' : undefined"
          title="Show members"
          :aria-label="'Show members · ' + chat.members.length"
          @click="emit('members')"
        >
          <Users />
          <span>{{ chat.members.length }}</span>
        </button>
        <button
          v-if="isServer"
          type="button"
          class="icon"
          title="Network settings"
          aria-label="Network settings"
          @click="emit('edit')"
        >
          <Settings2 />
        </button>
        <button
          v-else-if="channel && chat.joined"
          type="button"
          class="icon"
          title="Leave channel"
          aria-label="Leave channel"
          @click="leaving = true"
        >
          <LogOut />
        </button>
        <button
          v-else
          type="button"
          class="icon"
          title="Close chat"
          aria-label="Close chat"
          :disabled="busy || !connected"
          @click="action('close')"
        >
          <X />
        </button>
      </div>
    </header>
    <div v-if="!online" class="info row">
      <span :class="['status', network.status]"></span>
      <p class="grow" role="status">
        {{
          network.error ||
          (network.status === 'offline'
            ? 'Disconnected from ' + network.name
            : network.status === 'reconnecting'
              ? 'Reconnecting…'
              : 'Connecting…')
        }}
      </p>
      <template v-if="manageLocal && network.error">
        <button type="button" class="quiet" @click="emit('manage')">Server hosting</button>
        <button
          type="button"
          class="quiet"
          :disabled="busy || !connected"
          @click="action('connect')"
        >
          Retry now
        </button>
      </template>
      <button
        v-else-if="network.status === 'offline' && network.error"
        type="button"
        class="quiet"
        @click="emit('edit')"
      >
        <Settings2 /> Review settings
      </button>
      <button
        v-else-if="network.status === 'offline'"
        class="quiet"
        type="button"
        :disabled="busy || !connected"
        @click="action('connect')"
      >
        <Plug /> Connect
      </button>
      <button v-else class="quiet" type="button" @click="emit('edit')">Settings</button>
    </div>
    <div v-else-if="channel && !chat.joined" class="info row">
      <p class="grow">You’re not in this channel.</p>
      <button class="quiet" type="button" :disabled="busy || !connected" @click="action('join')">
        <Plus /> Rejoin
      </button>
    </div>
    <div v-if="problem && !leaving" class="alert row" role="alert">
      <p class="grow">{{ problem }}</p>
      <button type="button" class="icon" aria-label="Dismiss error" @click="problem = ''">
        <X />
      </button>
    </div>
    <SensitiveTranscript
      v-if="chat.history?.sensitive"
      ref="privateTranscript"
      :network-id="network.id"
      :target="chat.target"
      :connected="connected"
      :seconds="preferences.seconds"
      @ready="privateReady = $event"
      @channel="showChannel"
    />
    <Transcript
      v-else
      ref="transcript"
      @erase="emit('erase', $event)"
      :bookmarks="bookmarks"
      :reminders="reminders"
      @quote="quote"
      @bookmark="emit('bookmark', $event)"
      @remind="emit('remind', $event)"
      v-model:search="search"
      :other-alert-chats="otherAlertChats"
      @move-mobile="(direction, filter) => emit('moveMobile', direction, filter)"
      :chat="chat"
      :network-id="network.id"
      :network-name="network.name"
      :own-nick="nick"
      :readable="readable && !showTopic && !leaving"
      :revision="revision"
      :preferences="preferences"
      @member="emit('member', $event)"
      @channel="showChannel"
      @history="seedHistory"
    />
    <EpicActions
      v-if="!focusMode && online && network.epic && !chat.history?.sensitive"
      :epic="network.epic"
      @insert="insert"
    />
    <Composer
      ref="composer"
      :recent="transcript?.recent ?? []"
      :epic="network.epic"
      :chat="chat"
      :draft="draft"
      :nick="nick"
      :online="online && connected && (!chat.history?.sensitive || privateReady)"
      :send="sendLine"
      @sent="sent"
      @clear-screen="clearScreen"
    />
    <Modal v-if="showTopic" :title="chat.target + ' topic'" @close="showTopic = false">
      <Formatted :text="chat.topic" @channel="showChannel" />
    </Modal>
    <Modal v-if="leaving" title="Leave channel?" size="small" @close="leaving = false">
      <div class="stack">
        <p>
          Leave <strong>{{ chat.target }}</strong> and remove it from autojoin? You’ll keep your
          history.
        </p>
        <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
        <div class="actions">
          <button class="button" type="button" @click="leaving = false">Cancel</button>
          <button
            class="button danger"
            type="button"
            :disabled="busy || !connected"
            @click="action('part')"
          >
            Leave channel
          </button>
        </div>
      </div>
    </Modal>
  </main>
</template>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  background: var(--chat-bg);
  height: 100%;
}
.chat-heading {
  container-type: inline-size;
  background: var(--header-bg);
  padding: 0 16px 0 23px;
  height: var(--header);
  flex: none;
  border-bottom: 1px solid var(--line);
}
.heading-status {
  gap: 2px;
}
.channel-modes {
  flex: none;
  max-width: 40%;
  color: var(--muted);
  font: 13px var(--mono);
}
h1 {
  min-width: 0;
  font-size: 19px;
  gap: 5px;
}
h1 .lucide {
  width: 20px;
  height: 20px;
  color: var(--muted);
  stroke-width: 2;
}
.byline {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 3px;
  font-size: 13px;
}
.byline button {
  min-height: 24px;
  min-width: 24px;
}
.unverified {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  color: var(--gold);
  font-weight: 550;
}
.unverified .lucide {
  width: 14px;
  height: 14px;
}
.unverified:hover {
  text-decoration: underline;
}
.topic,
.subtitle {
  color: var(--muted);
  max-width: 100%;
  text-align: left;
  display: block;
}
.topic:hover {
  color: var(--ink);
}
.subtitle .lucide {
  display: inline-block;
  width: 11px;
  height: 11px;
  margin-right: 5px;
  color: var(--green);
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 5px;
}
.shortcut.customized {
  color: var(--mint);
  background: var(--highlight);
}
.shortcut {
  gap: 6px;
}
@container (max-width: 540px) {
  .shortcut {
    width: 38px;
    min-height: 38px;
  }
  .shortcut span {
    display: none;
  }
}
.member-toggle {
  justify-content: center;
  padding: 5px 9px;
  border-radius: var(--round);
  gap: 7px;
  font-size: 13px;
  color: var(--subtle);
  min-height: 34px;
}
.member-toggle:hover {
  background-color: var(--hover);
}
.member-toggle.active {
  color: var(--mint);
}
.info {
  padding: 7px 19px;
  color: var(--subtle);
  border-bottom: 1px solid var(--line);
  font-size: 14px;
  background: var(--panel);
}
.info p,
.stack p {
  overflow-wrap: anywhere;
}
.info button {
  color: var(--mint);
}
.alert {
  margin: 12px 18px 0;
}
@media (max-width: 800px) {
  .chat {
    container: chat / size;
  }
  .chat-heading {
    padding: 0 7px;
    gap: 5px;
  }
  .toolbar {
    gap: 0;
  }
  .byline {
    font-size: 12px;
    margin-top: 2px;
  }
  .member-toggle {
    min-width: 38px;
    min-height: 38px;
    gap: 5px;
  }
  h1 {
    font-size: 17px;
  }
}
@container chat (max-height: 460px) {
  .chat-heading {
    height: 50px;
  }
}
@container (max-width: 450px) {
  .member-toggle span {
    display: none;
  }
}
@media (max-width: 360px) {
  .chat-heading {
    padding-inline: 4px;
    gap: 2px;
  }
  .chat-heading .icon,
  .shortcut,
  .member-toggle {
    min-width: 34px;
    width: 34px;
    padding-inline: 0;
  }
  h1 {
    gap: 2px;
  }
}
@media (max-width: 480px) {
  .info {
    flex-wrap: wrap;
    padding: 7px 12px;
    gap: 4px 8px;
  }
  .info:has(button + button) p {
    flex-basis: 80%;
  }
}
</style>
