<script setup lang="ts">
import {
  Inbox,
  FilePenLine,
  Pin,
  ArrowDown,
  ArrowUp,
  BellOff,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GripVertical,
  LogOut,
  Hash,
  MessageCircle,
  MessageSquarePlus,
  Palette,
  Plus,
  Search,
  Settings,
  Settings2,
  X,
} from '@lucide/vue'
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'
import type { Network, RoomOptions } from '../../../contract.ts'
import { chatKey, fold, type Address } from '../chat.ts'
import type { alertCounts } from '../inbox.ts'
import { chatRows } from '../navigation.ts'
import { nickMuted } from '../preferences.ts'
import { useNetworkOrder } from '../useNetworkOrder.ts'
import { useShortcuts } from '../useShortcuts.ts'
import { usePersonal } from '../usePersonal.ts'
import { canUseScripts, useStage } from '../useStage.ts'
const hosted = useStage()
const scriptsAvailable = computed(() => canUseScripts(hosted.value))
const personal = usePersonal()
const { hint } = useShortcuts()
import Wordmark from './Wordmark.vue'

const props = defineProps<{
  mobile: boolean
  networks: Network[]
  rooms: Record<string, RoomOptions>
  alerts: ReturnType<typeof alertCounts>
  mutedNicks: Record<string, string[]>
  active?: Address
  draftKeys: Set<string>
  reordering?: boolean
  leaving?: boolean
  leaveError?: string
}>()
const emit = defineEmits<{
  close: []
  choose: [address: Address]
  network: [id?: string]
  reorder: [ids: string[]]
  join: [id: string, query: boolean]
  scripts: []
  settings: []
  signup: []
  login: []
  leave: []
  themes: []
  jump: []
  catchup: []
  drafts: []
  search: []
}>()
const collapsed = reactive(new Set<string>())
const list = ref<HTMLElement>()
const reorderHint = useId()
const { drag, menu, announcement, move, press, track, release, cancel, guardClick, escape } =
  useNetworkOrder(props, list, (ids) => emit('reorder', ids))
const user = computed(() => {
  const network = props.networks.find((item) => item.id === props.active?.networkId)
  return network?.currentNick || network?.nick
})

function select(id: string, target: string) {
  menu.value = undefined
  collapsed.delete(id)
  emit('choose', { networkId: id, target })
}

async function toggleMoves(id: string) {
  if (props.reordering) return
  menu.value = menu.value === id ? undefined : id
  await nextTick()
  list.value?.querySelector('.network-move')?.scrollIntoView({ block: 'nearest' })
}

function leaveGroup(event: FocusEvent) {
  if (
    event.relatedTarget instanceof Node &&
    !(event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    menu.value = undefined
}

function chosen(id: string, target: string) {
  return props.active?.networkId === id && fold(props.active.target) === fold(target)
}

function toggle(id: string) {
  if (!collapsed.delete(id)) collapsed.add(id)
}

function chatAlerts(network: Network, target: string) {
  return props.alerts.byChat.get(chatKey({ networkId: network.id, target })) ?? 0
}

function networkAlerts(network: Network) {
  return collapsed.has(network.id)
    ? network.chats.reduce((count, chat) => count + chatAlerts(network, chat.target), 0)
    : chatAlerts(network, '*')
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
    if (props.mobile) return
    list.value?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
</script>

<template>
  <nav class="sidebar" aria-label="IRC networks">
    <header class="row">
      <button
        v-if="mobile"
        class="icon"
        type="button"
        aria-label="Close networks"
        @click="emit('close')"
      >
        <X />
      </button>
      <Wordmark />
      <span class="grow"></span>
      <button
        class="icon theme-shortcut"
        type="button"
        aria-label="Themes"
        v-bind="hint('themes', 'Themes')"
        @click="emit('themes')"
      >
        <Palette />
      </button>
      <button
        class="icon"
        type="button"
        v-bind="hint('switch', 'Switch chats')"
        aria-label="Switch chats"
        @click="emit('jump')"
      >
        <Search />
      </button>
    </header>
    <div class="activity row">
      <button
        type="button"
        class="row grow"
        @click="emit('catchup')"
        v-bind="hint('catchup', 'Catch up')"
      >
        <Inbox />Catch up<span v-if="alerts.total" class="badge mentions">{{ alerts.total }}</span>
      </button>
      <button
        type="button"
        class="icon small-icon"
        v-bind="hint('search', 'Search all chats')"
        aria-label="Search all chats"
        @click="emit('search')"
      >
        <Search />
      </button>
    </div>
    <div class="network-title row">
      <h2 class="eyebrow grow">Networks</h2>
      <button
        v-if="!hosted || (hosted.account && !hosted.localOnly)"
        type="button"
        class="icon small-icon"
        title="Add network"
        aria-label="Add network"
        @click="emit('network')"
      >
        <Plus />
      </button>
    </div>
    <span :id="reorderHint" class="sr-only"
      >Drag to move the entire network. Use the up and down arrow keys or press to show move
      buttons.</span
    >
    <span class="sr-only" role="status">{{ announcement }}</span>
    <div
      ref="list"
      class="network-list grow"
      :class="{ dragging: drag }"
      @pointermove="track"
      @pointerup="release"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @keydown.esc="escape"
    >
      <slot name="watches" />
      <section
        v-for="(network, i) in networks"
        :key="network.id"
        class="network"
        :class="{
          moving: drag?.from === i,
          'drop-before': drag?.to === i && drag.from > i,
          'drop-after': drag?.to === i && drag.from < i,
        }"
        :aria-label="network.name"
        @focusout="leaveGroup"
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
            :aria-description="network.status"
            :title="network.name + ' · ' + network.status"
            @pointerdown="press($event, i)"
            @click.capture="guardClick"
            @click="select(network.id, '*')"
          >
            <span class="network-label row">
              <span class="status" :class="network.status"></span>
              <span class="truncate">{{ network.name }}</span>
            </span>
            <span class="network-extras row">
              <span
                v-if="network.epic?.badge"
                class="badge truncate"
                :title="'EPIC5 script · ' + network.epic.badge"
                >{{ network.epic.badge }}</span
              >
              <span
                v-if="draftKeys.has(chatKey({ networkId: network.id, target: '*' }))"
                class="draft"
                >Draft</span
              >
              <span v-if="networkAlerts(network)" class="badge mentions">{{
                networkAlerts(network)
              }}</span>
            </span>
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
          <button
            v-if="networks.length > 1"
            type="button"
            class="icon small-icon network-grip"
            :class="{ active: menu === network.id }"
            :aria-label="'Reorder ' + network.name"
            :aria-describedby="reorderHint"
            :aria-expanded="menu === network.id"
            :aria-disabled="reordering"
            aria-keyshortcuts="ArrowUp ArrowDown"
            title="Drag to reorder, or use ↑ and ↓"
            @pointerdown="press($event, i)"
            @contextmenu.prevent
            @click.capture="guardClick"
            @click="toggleMoves(network.id)"
            @keydown.up.exact.stop.prevent="move(i, i - 1)"
            @keydown.down.exact.stop.prevent="move(i, i + 1)"
          >
            <GripVertical />
          </button>
        </div>
        <div v-if="menu === network.id" class="network-move row">
          <span class="small grow">{{ i + 1 }} of {{ networks.length }}</span>
          <button
            type="button"
            class="quiet"
            :aria-label="'Move ' + network.name + ' up'"
            :disabled="!i || reordering"
            @click="move(i, i - 1)"
          >
            <ArrowUp /> Up
          </button>
          <button
            type="button"
            class="quiet"
            :aria-label="'Move ' + network.name + ' down'"
            :disabled="i === networks.length - 1 || reordering"
            @click="move(i, i + 1)"
          >
            <ArrowDown /> Down
          </button>
        </div>
        <div v-if="!collapsed.has(network.id)" class="rooms">
          <template v-for="query in [false, true]" :key="String(query)">
            <template
              v-for="{ chat, heading, pinned, quiet } in chatRows(network, query, rooms)"
              :key="chat.target"
            >
              <div v-if="heading" class="group-label truncate">{{ heading }}</div>
              <button
                class="room row"
                type="button"
                :aria-current="chosen(network.id, chat.target) ? 'page' : undefined"
                :class="{
                  selected: chosen(network.id, chat.target),
                  unread: chatAlerts(network, chat.target) > 0,
                  parted: !query && !chat.joined,
                }"
                :title="chat.target + (!query && !chat.joined ? ' · not joined' : '')"
                @click="select(network.id, chat.target)"
              >
                <BellOff
                  v-if="
                    personal.until({ networkId: network.id, target: chat.target }) ||
                    quiet ||
                    (query && nickMuted(mutedNicks[network.id], chat.target))
                  "
                  aria-label="Muted"
                />
                <MessageCircle v-else-if="query" />
                <Hash v-else-if="chat.target.startsWith('#')" />
                <span v-else class="amp">&amp;</span>
                <span class="truncate grow">{{ query ? chat.target : chat.target.slice(1) }}</span>
                <span
                  v-if="draftKeys.has(chatKey({ networkId: network.id, target: chat.target }))"
                  class="draft"
                  >Draft</span
                >
                <Pin v-if="pinned" aria-label="Pinned" class="pin" />
                <span v-if="chatAlerts(network, chat.target)" class="badge mentions">{{
                  chatAlerts(network, chat.target)
                }}</span>
              </button>
            </template>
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
      <div
        v-if="drag && networks[drag.from]"
        :style="{ top: drag.top + 'px' }"
        class="drag-label row"
        aria-hidden="true"
      >
        <GripVertical />
        <span class="grow truncate">{{ networks[drag.from]?.name }}</span>
        <span>{{ drag.to < 0 ? 'Cancel' : drag.to + 1 + ' / ' + networks.length }}</span>
      </div>
      <p v-if="!networks.length" class="empty small">
        Your networks and channels will appear here.
      </p>
    </div>
    <footer>
      <div v-if="hosted && !hosted.account" class="row">
        <button type="button" class="button grow" @click="emit('login')">Sign in</button>
        <button
          v-if="hosted.signup"
          class="button primary grow"
          type="button"
          @click="emit('signup')"
        >
          Sign up
        </button>
      </div>
      <p v-if="leaveError && hosted && !hosted.account" class="alert" role="alert">
        {{ leaveError }}
      </p>
      <div class="row">
        <button
          v-if="scriptsAvailable"
          class="scripts row grow"
          type="button"
          v-bind="hint('scripts', 'EPIC5 scripts')"
          @click="emit('scripts')"
        >
          <FileCode2 /> <span class="truncate">EPIC5 scripts</span>
        </button>
        <button
          v-if="hosted"
          type="button"
          :class="scriptsAvailable ? 'icon' : 'scripts row grow'"
          :disabled="leaving"
          :aria-label="hosted.account ? 'Sign out options' : 'Leave'"
          :title="hosted.account ? 'Sign out options' : 'Leave'"
          @click="emit('leave')"
        >
          <LogOut /><span v-if="!scriptsAvailable" class="truncate">{{
            hosted.account ? 'Sign out' : 'Leave'
          }}</span>
        </button>
        <button
          v-if="draftKeys.size"
          type="button"
          class="quiet draft"
          v-bind="hint('drafts', 'Drafts in this tab')"
          :aria-label="'Drafts · ' + draftKeys.size"
          @click="emit('drafts')"
        >
          <FilePenLine /> {{ draftKeys.size }}
        </button>
      </div>
      <div class="account row">
        <span class="avatar" aria-hidden="true">{{ user?.charAt(0) || 'G' }}</span>
        <span class="truncate grow self">{{ user || 'Settings' }}</span>
        <button
          type="button"
          class="account-button"
          aria-label="Settings"
          v-bind="hint('settings', 'Settings')"
          @click="emit('settings')"
        >
          <Settings />
        </button>
      </div>
    </footer>
  </nav>
</template>

<style scoped>
.activity {
  margin: 10px 12px 2px;
  border-radius: var(--round);
  background: var(--highlight);
  color: var(--mint);
  padding: 2px 6px;
  gap: 2px;
}
.activity .grow {
  padding: 9px 0 9px 6px;
  gap: 8px;
  font-weight: 600;
}
.activity button:hover {
  text-decoration: underline;
}
.group-label {
  margin: 9px 12px 3px;
  font-size: 12px;
  color: var(--muted);
  font-weight: 600;
}
.sidebar {
  container-type: inline-size;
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
header .wordmark {
  font-size: clamp(14px, 7cqi, 21px);
}
@container (max-width: 220px) {
  header {
    padding-inline: 8px;
    gap: 0;
  }
}
.network-title {
  margin: 10px 15px 4px 23px;
}
.network-list {
  position: relative;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 11px 18px;
}
.network-grip {
  cursor: grab;
  touch-action: none;
  -webkit-touch-callout: none;
}
.network-grip[aria-disabled='true'] {
  cursor: wait;
}
.network-move {
  gap: 2px;
  margin-block: 3px;
  border-radius: var(--round);
  padding: 3px 4px 3px 9px;
  background: var(--raised);
}
.network-move .quiet {
  padding-inline: 6px;
  gap: 3px;
}
.network-move .lucide {
  width: 15px;
}
.network-move span {
  white-space: nowrap;
}
.network-bar,
.dragging {
  user-select: none;
}
.dragging,
.dragging .network-grip,
.dragging .network-name {
  cursor: grabbing;
}
.moving {
  opacity: 0.4;
}
.drop-before,
.drop-after {
  position: relative;
}
.drop-before::before,
.drop-after::after {
  content: '';
  position: absolute;
  inset-inline: 0;
  height: 3px;
  border-radius: 3px;
  background: var(--mint);
}
.drop-before::before {
  top: 0;
}
.drop-after::after {
  bottom: -8px;
}
.drag-label {
  pointer-events: none;
  position: absolute;
  z-index: 1;
  inset-inline: 14px;
  height: 38px;
  color: var(--ink);
  border-radius: var(--round);
  border: 1px solid var(--mint);
  background: var(--panel);
  padding: 0 10px;
  box-shadow: var(--shadow);
  font-weight: 600;
}
.drag-label span:last-child {
  color: var(--mint);
  font: 12px var(--mono);
}
.network + .network {
  margin-top: 15px;
  border-top: 1px solid var(--line-dim);
  padding-top: 13px;
}
.network-bar {
  display: flex;
  align-items: flex-start;
  min-height: 36px;
  border-radius: var(--round);
  padding-right: 4px;
}
.network-bar .icon {
  margin-top: 4px;
}
.network-name,
.network-extras {
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px 6px;
}
.network-name {
  text-align: left;
  align-content: center;
  padding-block: 7px;
  color: var(--ink);
  font-weight: 600;
  min-height: 36px;
}
.network-label {
  flex: 1 1 3.5em;
  min-width: 0;
  gap: 6px;
}
.network-extras:empty {
  display: none;
}
.network-extras .truncate {
  flex: 1 1 3.5em;
  max-width: max-content;
}
.network-name:hover {
  color: var(--mint);
}
.network .icon:not(:hover, .active) {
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
  gap: 8px;
  min-height: calc(23px + 2 * var(--list-padding));
  padding-inline: 12px 11px;
}
.room .lucide,
.scripts .lucide,
.amp {
  width: 16px;
  height: 16px;
  color: var(--muted);
}
.room .pin {
  width: 13px;
  height: 13px;
  color: var(--mint);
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
  margin: 9px 4px 1px 12px;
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
  grid-template-columns: minmax(0, 1fr);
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
  gap: 8px;
  padding-left: 12px;
  font-size: 14px;
  min-height: 37px;
}
.account .lucide {
  color: var(--muted);
}
@container (max-width: 230px) {
  .room,
  .activity .grow {
    gap: 5px;
  }
  footer .row {
    gap: 6px;
  }
  .activity .grow:has(.badge) .lucide {
    display: none;
  }
  .network-move .quiet {
    padding-inline: 3px;
  }
}
@media (max-width: 800px) {
  header {
    padding-inline: 6px;
    gap: 1px;
  }
  header .wordmark {
    font-size: clamp(14px, 6.2cqi, 19px);
  }
  .network-name {
    padding-block: 10px;
  }
  .network-bar,
  .network-name,
  .room,
  .scripts,
  .quiet.draft {
    min-height: 42px;
  }
  .icon.small-icon {
    min-height: 35px;
    width: 35px;
  }
}
@media (max-height: 460px) {
  header {
    min-height: 44px;
  }
  .activity {
    margin-block: 4px 0;
  }
  .network-title {
    margin-block: 2px;
  }
  footer {
    padding-top: 2px;
    gap: 0;
  }
  .account {
    padding-block: 4px;
  }
}
</style>
