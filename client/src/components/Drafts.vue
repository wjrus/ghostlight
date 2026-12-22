<script setup lang="ts">
import { FilePenLine, Image, Trash2 } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { Address } from '../chat.ts'
import type { DraftItem } from '../drafts.ts'
import { useConfirm } from '../useConfirm.ts'
import Modal from './Modal.vue'

const props = defineProps<{ items: DraftItem[] }>()
const emit = defineEmits<{ close: []; choose: [address: Address]; discard: [key: string] }>()
const ask = useConfirm()
const filter = ref('')
const visible = computed(() => {
  const term = filter.value.trim().toLowerCase()
  return term
    ? props.items.filter((item) => (item.network + ' ' + item.title).toLowerCase().includes(term))
    : props.items
})
async function discard(item: DraftItem) {
  if (item.busy) return
  const discard = await ask({
    title: 'Discard draft?',
    message:
      'This removes unsent text and attachments for ' +
      item.title +
      ' on ' +
      item.network +
      '. Existing shared links will stay active.',
    action: 'Discard draft',
    danger: true,
  })
  if (discard && props.items.some((draft) => draft.key === item.key && !draft.busy))
    emit('discard', item.key)
}
</script>
<template>
  <Modal title="Drafts" @close="emit('close')">
    <div class="stack">
      <p class="small">Unsent drafts in this tab. Open one to continue writing.</p>
      <input
        v-if="items.length > 6 || filter"
        type="search"
        v-model="filter"
        class="control"
        aria-label="Filter drafts"
        placeholder="Filter by chat or network"
        autocomplete="off"
      />
      <ul v-if="visible.length" aria-label="Draft conversations">
        <li v-for="item in visible" :key="item.key" class="row">
          <button type="button" class="draft-entry grow" @click="emit('choose', item.address)">
            <span class="row">
              <span class="sr-only">Open draft for</span>
              <strong class="truncate">{{ item.title }}</strong>
              <span class="sr-only">on</span>
              <span class="small truncate grow">{{ item.network }}</span>
              <span v-if="item.images" class="images">
                <Image aria-hidden="true" />{{ item.images }}
                <span class="sr-only">attached {{ item.images === 1 ? 'image' : 'images' }}</span>
              </span>
            </span>
            <span class="truncate" v-if="item.excerpt">{{ item.excerpt }}</span>
            <span class="small pending" v-if="item.busy">In progress</span>
            <span class="small pending" v-else-if="item.failed">Check before sending</span>
          </button>
          <button
            type="button"
            class="icon danger"
            :disabled="item.busy"
            :aria-label="'Discard draft for ' + item.title + ' on ' + item.network"
            title="Discard draft"
            @click="discard(item)"
          >
            <Trash2 />
          </button>
        </li>
      </ul>
      <div v-else class="empty row small" role="status">
        <FilePenLine />{{
          items.length ? 'No drafts match that chat or network.' : 'No drafts in this tab.'
        }}
      </div>
    </div>
  </Modal>
</template>
<style scoped>
ul {
  display: grid;
  min-width: 0;
  list-style: none;
  padding: 0;
}
li {
  min-width: 0;
  padding-block: 5px;
}
li + li {
  border-top: 1px solid var(--line);
}
.draft-entry {
  display: grid;
  gap: 4px;
  padding: 9px;
  text-align: left;
  border-radius: var(--round);
}
.draft-entry:hover {
  background: var(--hover);
}
.draft-entry .row {
  min-width: 0;
}
strong {
  color: var(--mint);
  max-width: 65%;
}
.images {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--subtle);
}
.pending {
  color: var(--gold);
}
.empty {
  padding: 12px 0;
}
</style>
