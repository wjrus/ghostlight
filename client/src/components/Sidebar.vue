<script setup lang="ts">
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Hash,
  MessageCircle,
  MessageSquarePlus,
  Palette,
  Plus,
  Search,
  Settings,
  Settings2,
} from '@lucide/vue'
import { computed, reactive, ref, watch } from 'vue'
import type { Network } from '../../../contract.ts'
import { chatAt, chatKey, fold, type Address } from '../chat.ts'
import Wordmark from './Wordmark.vue'

const props = defineProps<{ networks: Network[]; active?: Address; draftKeys: Set<string> }>()
const emit = defineEmits<{
  choose: [address: Address]
  network: [id?: string]
  join: [id: string, query: boolean]
  scripts: []
  settings: []
  themes: []
  jump: []
}>()
const collapsed = reactive(new Set<string>())
const list = ref<HTMLElement>()
const user = computed(() => {
  const network = props.networks.find((item) => item.id === props.active?.networkId)
  return network?.currentNick || network?.nick
})

function select(id: string, target: string) {
  collapsed.delete(id)
  emit('choose', { networkId: id, target })
}

function chosen(id: string, target: string) {
  return props.active?.networkId === id && fold(props.active.target) === fold(target)
}

function toggle(id: string) {
  if (!collapsed.delete(id)) collapsed.add(id)
}

function unread(network: Network) {
  return collapsed.has(network.id)
    ? network.chats.reduce((count, chat) => count + chat.unread, 0)
    : (chatAt(network, '*')?.unread ?? 0)
}

function chatRows(network: Network, query: boolean) {
  return network.chats.filter((chat) => chat.kind === (query ? 'query' : 'channel'))
}

watch(
  () => props.active,
  (active) => {
    if (active) collapsed.delete(active.networkId)
  },
)
watch(
  () => props.active,
  () => {
    list.value?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
</script>

<template>
  <nav class="sidebar" aria-label="IRC networks">
    <header class="row">
      <Wordmark />
      <span class="grow"></span>
      <button
        class="icon theme-shortcut"
        type="button"
        aria-label="Themes"
        title="Themes (Alt Shift T)"
        @click="emit('themes')"
      >
        <Palette />
      </button>
      <button
        class="icon"
        type="button"
        title="Switch chats (⌘ / Ctrl K)"
        aria-label="Switch chats"
        @click="emit('jump')"
      >
        <Search />
      </button>
    </header>
    <div class="network-title row">
      <h2 class="eyebrow grow">Networks</h2>
      <button
        type="button"
        class="icon small-icon"
        title="Add network"
        aria-label="Add network"
        @click="emit('network')"
      >
        <Plus />
      </button>
    </div>
    <div ref="list" class="network-list grow">
      <section
        v-for="network in networks"
        :key="network.id"
        class="network"
        :aria-label="network.name"
      >
        <div class="network-bar" :class="{ selected: chosen(network.id, '*') }">
          <button
            class="icon small-icon"
            type="button"
            :aria-expanded="!collapsed.has(network.id)"
            :aria-label="(collapsed.has(network.id) ? 'Expand ' : 'Collapse ') + network.name"
            @click="toggle(network.id)"
          >
            <ChevronRight v-if="collapsed.has(network.id)" /><ChevronDown v-else />
          </button>
          <button
            type="button"
            class="network-name row grow"
            :aria-current="chosen(network.id, '*') ? 'page' : undefined"
            :title="network.name + ' · ' + network.status"
            @click="select(network.id, '*')"
          >
            <span class="status" :class="network.status"></span>
            <span class="truncate">{{ network.name }}</span>
            <span v-if="unread(network)" class="badge">{{ unread(network) }}</span>
          </button>
          <button
            type="button"
            class="icon small-icon"
            :aria-label="'Edit ' + network.name"
            title="Network settings"
            @click="emit('network', network.id)"
          >
            <Settings2 />
          </button>
        </div>
        <div v-if="!collapsed.has(network.id)" class="rooms">
          <template v-for="query in [false, true]" :key="String(query)">
            <button
              v-for="chat in chatRows(network, query)"
              :key="chat.target"
              class="room row"
              type="button"
              :aria-current="chosen(network.id, chat.target) ? 'page' : undefined"
              :class="{
                selected: chosen(network.id, chat.target),
                unread: chat.unread > 0,
                parted: !query && !chat.joined,
              }"
              :title="chat.target + (!query && !chat.joined ? ' · not joined' : '')"
              @click="select(network.id, chat.target)"
            >
              <MessageCircle v-if="query" />
              <Hash v-else-if="chat.target.startsWith('#')" />
              <span v-else class="amp">&amp;</span>
              <span class="truncate grow">{{ query ? chat.target : chat.target.slice(1) }}</span>
              <span
                v-if="draftKeys.has(chatKey({ networkId: network.id, target: chat.target }))"
                class="draft"
                >Draft</span
              >
              <span v-if="chat.mentions" class="badge mentions">{{ chat.mentions }}</span>
              <span v-else-if="chat.unread" class="badge">{{ chat.unread }}</span>
            </button>
            <button
              v-if="!query"
              class="room add row"
              type="button"
              :aria-label="'Join channel on ' + network.name"
              @click="emit('join', network.id, false)"
            >
              <Plus /> Join channel
            </button>
            <div v-if="!query" class="dm-title row">
              <span class="eyebrow grow">Direct messages</span>
              <button
                type="button"
                class="icon small-icon"
                title="Direct message"
                :aria-label="'Direct message on ' + network.name"
                @click="emit('join', network.id, true)"
              >
                <MessageSquarePlus />
              </button>
            </div>
          </template>
        </div>
      </section>
      <p v-if="!networks.length" class="empty small">
        Your networks and channels will appear here.
      </p>
    </div>
    <footer>
      <button class="scripts row" type="button" @click="emit('scripts')">
        <FileCode2 /> EPIC scripts
      </button>
      <div class="account row">
        <span class="avatar" aria-hidden="true">{{ user?.charAt(0) || 'E' }}</span>
        <span class="truncate grow">{{ user || 'Settings' }}</span>
        <button
          type="button"
          class="account-button"
          aria-label="Settings"
          title="Settings"
          @click="emit('settings')"
        >
          <Settings />
        </button>
      </div>
    </footer>
  </nav>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  background: var(--side-bg);
  border-right: 1px solid var(--line-dim);
}
header {
  padding: 0 12px 0 17px;
  gap: 3px;
  min-height: var(--header);
  border-bottom: 1px solid var(--line-dim);
}
.wordmark {
  width: 86px;
}
.network-title {
  margin: 14px 17px 8px 21px;
}
.network-list {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 11px 18px;
}
.network + .network {
  margin-top: 15px;
  border-top: 1px solid var(--line-dim);
  padding-top: 13px;
}
.network-bar {
  display: flex;
  align-items: center;
  min-height: 36px;
  border-radius: var(--round);
  padding-right: 4px;
}
.network-name {
  text-align: left;
  gap: 8px;
  color: var(--ink);
  font-weight: 600;
  min-height: 36px;
}
.network-name:hover {
  color: var(--mint);
}
.network .icon:not(:hover) {
  color: var(--muted);
}
.rooms {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  margin-top: 3px;
}
.room {
  text-align: left;
  min-width: 0;
  font-size: 15px;
  color: var(--subtle);
  border-radius: var(--round);
  gap: 9px;
  min-height: calc(23px + 2 * var(--list-padding));
  padding-inline: 17px 11px;
}
.room .lucide,
.amp {
  width: 16px;
  height: 16px;
  color: var(--muted);
}
.amp {
  font-family: var(--mono);
  text-align: center;
  line-height: 1;
}
.room.parted {
  color: var(--muted);
}
.room.unread {
  color: var(--ink);
  font-weight: 600;
}
.room.add {
  color: var(--muted);
  font-size: 14px;
}
.room:hover,
.account:hover,
.scripts:hover {
  background: var(--raised);
  color: var(--ink);
}
.network .selected {
  background: var(--highlight);
  color: var(--selected-text);
  font-weight: 550;
}
.selected .network-name,
.selected .lucide {
  color: var(--selected-text);
}
.draft {
  color: var(--gold);
  font-size: 12px;
}
.dm-title {
  margin: 9px 4px 1px 17px;
}
.dm-title .eyebrow {
  font-size: 10px;
}
.badge {
  padding: 2px 6px;
  border-radius: 20px;
  font: 12px/1.25 var(--mono);
  color: var(--on-badge);
  background: var(--badge);
}
.badge.mentions {
  background: var(--mint);
  color: var(--mint-dark);
  font-weight: 600;
}
.empty {
  padding: 4px 10px;
  color: var(--muted);
}
footer {
  padding: 8px 11px var(--bottom);
  border-top: 1px solid var(--line-dim);
  display: grid;
  gap: 6px;
}
.account,
.scripts {
  text-align: left;
  border-radius: var(--round);
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
}
.account {
  position: relative;
  color: var(--ink);
  font-weight: 500;
}
.account-button::after {
  content: '';
  position: absolute;
  inset: 0;
}
.scripts {
  color: var(--subtle);
  padding-left: 16px;
  font-size: 14px;
  min-height: 37px;
}
.account .lucide {
  color: var(--muted);
}
@media (max-width: 800px) {
  .network-bar,
  .network-name,
  .room,
  .scripts {
    min-height: 42px;
  }
  .icon.small-icon {
    min-height: 35px;
    width: 35px;
  }
}
</style>
