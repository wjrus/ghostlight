<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'
import { RotateCw } from '@lucide/vue'
import type { Network, Message } from '../../../contract.ts'
import { chatKey, type Address } from '../chat.ts'
import { recap } from '../recap.ts'
import { get, errorText } from '../api.ts'
import Modal from './Modal.vue'
import SearchLine from './SearchLine.vue'
const props = defineProps<{ networks: Network[] }>()
const emit = defineEmits<{ close: []; jump: [message: Message]; choose: [address: Address] }>()
const data = shallowRef<Message[]>([])
const busy = ref(false)
const problem = ref('')
const more = ref(false)
const groups = computed(() => recap(props.networks, data.value))
const labels = {
  replies: 'Possible replies',
  highlights: 'Highlights and direct messages',
  links: 'Shared links',
  activity: 'Recent activity',
}
const controller = new AbortController()
async function refresh() {
  busy.value = true
  problem.value = ''
  try {
    const pages = await Promise.all(
      ['all', 'attention'].map((mode) =>
        get(
          'search',
          { unread: '1', mode },
          AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        ),
      ),
    )
    data.value = pages.flatMap((p) => p.messages)
    more.value = pages.some((p) => p.hasMore)
  } catch (error) {
    if (!controller.signal.aborted) problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}
void refresh()
onBeforeUnmount(() => controller.abort())
</script>
<template>
  <Modal title="While you were away" size="large" @close="emit('close')">
    <div class="stack">
      <div class="row">
        <p class="small grow">
          Unread counts across networks. Samples from
          {{
            more
              ? 'the latest 100 unread messages and 100 highlights or direct messages'
              : 'recent unread messages'
          }}. Possible replies start with your nick.
        </p>
        <button
          type="button"
          class="icon"
          aria-label="Refresh summary"
          :disabled="busy"
          @click="refresh"
        >
          <RotateCw />
        </button>
      </div>
      <p role="alert" v-if="problem">{{ problem }}</p>
      <p v-if="busy" role="status">Checking unread messages…</p>
      <p v-else-if="!groups.length">You’re caught up.</p>
      <article v-for="group in groups" :key="chatKey(group)">
        <button
          type="button"
          class="quiet row"
          @click="emit('choose', { networkId: group.networkId, target: group.target })"
        >
          <strong>{{ group.target }}</strong><span class="truncate">{{ group.name }}</span
          >· {{ group.chat.unread }} unread
        </button>
        <template v-for="(label, key) in labels" :key="key">
          <template v-if="group[key].length">
            <h3 class="small">{{ label }}</h3>
            <button
              class="line"
              type="button"
              v-for="m in group[key].slice(0, key === 'activity' ? 2 : 4)"
              :key="m.id"
              @click="emit('jump', m)"
            >
              <strong>{{ m.nick }}</strong> <SearchLine :text="m.text" phrase="" short />
            </button>
          </template>
        </template>
      </article>
    </div>
  </Modal>
</template>
<style scoped>
article {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
h3 {
  margin: 9px 8px 5px;
}
button.row {
  color: var(--mint);
  max-width: 100%;
  flex-wrap: wrap;
  white-space: normal;
  overflow-wrap: anywhere;
}
button.line {
  width: 100%;
  padding: 6px 9px;
  text-align: left;
  display: block;
  overflow-wrap: anywhere;
  border-radius: var(--round);
}
button.line:hover,
button.line:focus-visible {
  background: var(--highlight);
}
.line strong {
  margin-right: 4px;
}
</style>
