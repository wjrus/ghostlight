<script setup lang="ts">
import { ref, computed } from 'vue'
import type { Network, PrivateNote } from '../../../contract.ts'
import { usePersonal } from '../usePersonal.ts'
import { chatAt } from '../chat.ts'
import PrivateNoteButton from './PrivateNote.vue'
import Modal from './Modal.vue'
const props = defineProps<{ networks: Network[] }>()
const emit = defineEmits<{ close: []; open: [note: PrivateNote] }>()
const { items, problem, refresh } = usePersonal()
const search = ref('')
const filtered = computed(() =>
  items.value.notes.filter((item) =>
    (item.target + ' ' + item.text).toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
)
const owner = (item: PrivateNote) => props.networks.find((n) => n.id === item.networkId)
const available = (item: PrivateNote) => {
  const n = owner(item)
  return !!n && !!chatAt(n, item.target)
}
</script>
<template>
  <Modal title="Private notes" @close="emit('close')">
    <div class="stack">
      <input
        type="search"
        class="control"
        autofocus
        placeholder="Find a note…"
        aria-label="Find a note"
        autocomplete="off"
        v-model="search"
      />
      <div v-if="problem" role="alert">
        {{ problem }} <button class="quiet" @click="refresh">Retry</button>
      </div>
      <p v-else-if="!items.notes.length" class="small">
        Add a private note from Chat options, a member’s profile or Message actions.
      </p>
      <p v-else-if="!filtered.length">No matching notes.</p>
      <article v-for="n in filtered" :key="n.version">
        <strong>{{ n.target }}</strong> · {{ owner(n)?.name }} · {{ n.kind }}
        <p>{{ n.text }}</p>
        <div class="row">
          <PrivateNoteButton :item="n" />
          <button class="quiet" v-if="available(n)" @click="emit('open', n)">
            {{ n.messageId ? 'Show message' : 'Open chat' }}
          </button>
        </div>
      </article>
    </div>
  </Modal>
</template>
<style scoped>
article {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  overflow-wrap: anywhere;
}
article p {
  white-space: pre-wrap;
  margin: 8px 0;
}
.row {
  flex-wrap: wrap;
}
</style>
