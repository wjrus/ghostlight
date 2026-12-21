<script setup lang="ts">
import { ArrowRight, Search } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import type { Network } from '../../../contract.ts'
import { fold, type Address } from '../chat.ts'
import Modal from './Modal.vue'

const props = defineProps<{ networks: Network[] }>()
const emit = defineEmits<{ close: []; choose: [target: Address] }>()
const text = ref('')
const selected = ref(0)
const list = ref<HTMLElement>()
const matches = computed(() => {
  const needle = fold(text.value.trim())
  return props.networks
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
    .filter((item) => fold(item.name + ' ' + item.display).includes(needle))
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
  if (item) emit('choose', { networkId: item.networkId, target: item.target })
}
</script>

<template>
  <Modal title="Switch chats" @close="emit('close')">
    <form class="row" @submit.prevent="choose(selected)">
      <Search />
      <input
        v-model="text"
        class="control grow"
        aria-label="Filter chats"
        placeholder="Network, channel or nickname…"
        autofocus
        autocomplete="off"
        @keydown.up.prevent="step(-1)"
        @keydown.down.prevent="step(1)"
      />
    </form>
    <div ref="list" class="results">
      <button
        v-for="(item, i) in matches"
        :key="item.networkId + '/' + item.target"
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
      <p v-if="!matches.length" class="small">No matching chats.</p>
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
