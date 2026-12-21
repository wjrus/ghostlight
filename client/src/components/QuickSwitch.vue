<script setup lang="ts">
import { ArrowRight, Search } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import type { Network, EpicRuntime } from '../../../contract.ts'
import { commandChoices } from '../composer.ts'
import { fold, chatKey, type Address } from '../chat.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  networks: Network[]
  epic?: EpicRuntime
  recent: string[]
  split?: boolean
  canSplit: boolean
  active?: Address
}>()
const emit = defineEmits<{
  close: []
  choose: [target: Address]
  action: [
    name:
      | 'scripts'
      | 'settings'
      | 'themes'
      | 'uploads'
      | 'catchup'
      | 'search'
      | 'room'
      | 'split'
      | 'unread'
      | 'latest',
  ]
  insert: [text: string]
}>()
const text = ref('')
const selected = ref(0)
const list = ref<HTMLElement>()
const matches = computed(() => {
  const needle = fold(text.value.trim())
  const chats = props.networks
    .flatMap((network) =>
      network.chats.map((chat) => ({
        networkId: network.id,
        name: network.name,
        target: chat.target,
        display: chat.kind === 'server' ? network.name : chat.target,
        detail: chat.kind === 'server' ? 'Network' : network.name,
        unread: chat.unread,
      })),
    )
    .filter(
      (item) =>
        fold(item.name + ' ' + item.display).includes(needle) &&
        (!props.split || !props.active || chatKey(item) !== chatKey(props.active)),
    )
    .map((item) => ({
      ...item,
      key: chatKey(item),
      run: () => emit('choose', { networkId: item.networkId, target: item.target }),
    }))
  if (!needle) {
    const rank = (key: string) =>
      props.recent.includes(key) ? props.recent.indexOf(key) : props.recent.length
    chats.sort((a, b) => rank(a.key) - rank(b.key))
  }
  if (props.split) return chats
  const options = [
    ['catchup', 'Catch up'],
    ['search', 'Search all chats'],
    ['unread', 'First unread'],
    ['latest', 'Jump to latest'],
    ['room', 'Chat options'],
    ['split', 'Split view'],
    ['settings', 'Settings'],
    ['scripts', 'EPIC scripts'],
    ['themes', 'Themes'],
    ['uploads', 'Uploaded media'],
  ] as const
  const actions = options
    .filter(([key, label]) => (key !== 'split' || props.canSplit) && fold(label).includes(needle))
    .map(([key, display]) => ({
      key: 'action:' + key,
      display,
      detail: 'Action',
      unread: 0,
      run: () => emit('action', key),
    }))
  const commands = props.active
    ? commandChoices(props.epic)
        .filter((item) => fold(item.name + ' ' + item.detail).includes(needle))
        .map((item) => ({
          key: 'cmd:' + item.name,
          display: item.name,
          detail: item.detail,
          unread: 0,
          run: () => emit('insert', item.name + ' '),
        }))
    : []
  return needle
    ? [...chats, ...actions, ...commands]
    : [...chats.slice(0, 6), ...actions, ...chats.slice(6), ...commands]
})

watch(text, () => {
  selected.value = 0
})
function step(direction: number) {
  const count = matches.value.length
  if (!count) return
  selected.value = (selected.value + direction + count) % count
  void nextTick(() => list.value?.children[selected.value]?.scrollIntoView({ block: 'nearest' }))
}

function choose(index: number) {
  const item = matches.value[index]
  item?.run()
}
</script>

<template>
  <Modal :title="split ? 'Watch a second chat' : 'Switch chats'" @close="emit('close')">
    <form class="row" @submit.prevent="choose(selected)">
      <Search />
      <input
        v-model="text"
        class="control grow"
        aria-label="Filter chats"
        placeholder="Chats, actions or /commands…"
        autofocus
        autocomplete="off"
        @keydown.up.prevent="step(-1)"
        @keydown.down.prevent="step(1)"
      />
    </form>
    <div ref="list" class="results">
      <button
        v-for="(item, i) in matches"
        :key="item.key"
        class="row"
        type="button"
        :class="{ current: i === selected }"
        @click="choose(i)"
      >
        <span class="grow truncate">{{ item.display }}</span>
        <small v-if="item.unread">{{ item.unread }} unread</small>
        <span class="muted truncate">{{ item.detail }}</span>
        <ArrowRight />
      </button>
      <p v-if="!matches.length" class="small">No matching results.</p>
    </div>
  </Modal>
</template>

<style scoped>
.results {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-top: 14px;
  gap: 4px;
  max-height: 48dvh;
  overflow: auto;
}
.results button {
  border-radius: 7px;
  padding: 10px;
  text-align: left;
}
.results button:hover {
  background: var(--raised);
}
.results button.current {
  color: var(--mint);
  background: var(--highlight);
}
.muted {
  max-width: 38%;
  font-size: 13px;
}
</style>
