<script setup lang="ts">
import { ref } from 'vue'
import type { RoomOptions, EpicRuntime } from '../../../contract.ts'
import Modal from './Modal.vue'
import type { Address } from '../chat.ts'
import PrivateNote from './PrivateNote.vue'
import SnoozeChat from './SnoozeChat.vue'
import EpicTools from './EpicTools.vue'
const props = defineProps<{
  address: Address
  name: string
  options?: RoomOptions
  epic?: EpicRuntime
  canSplit: boolean
  manage?: boolean
  sensitive?: boolean
  previews?: boolean
}>()
const emit = defineEmits<{
  save: [options: RoomOptions]
  close: []
  insert: [value: string]
  split: []
  manage: []
  privacy: []
  previews: []
}>()
const pinned = ref(props.options?.pinned ?? false)
const group = ref(props.options?.group ?? '')
const notifications = ref(props.options?.notifications ?? 'default')
const words = ref(props.options?.highlights.join(', ') ?? '')
const problem = ref('')
function submit() {
  const highlights = words.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (highlights.length > 12 || highlights.some((word) => word.length > 64)) {
    problem.value = 'Use at most 12 phrases with up to 64 characters each.'
    return
  }
  emit('save', {
    pinned: pinned.value,
    group: group.value.trim(),
    notifications: notifications.value,
    highlights,
  })
}
</script>
<template>
  <Modal :title="name + ' · Chat options'" @close="emit('close')">
    <form class="stack" @submit.prevent="submit">
      <label class="check"><input type="checkbox" v-model="pinned" />Pin to top of list</label>
      <label class="field"
        >Sidebar group<input
          class="control"
          placeholder="Optional group name"
          v-model="group"
          maxlength="32"
      /></label>
      <label v-if="!sensitive" class="field"
        >Notifications<select v-model="notifications" class="control">
          <option value="default">Mentions, highlights and direct messages</option>
          <option value="all">All messages</option>
          <option value="none">Off</option>
        </select></label
      >
      <label v-if="!sensitive" class="field"
        >Highlight phrases<input
          class="control"
          v-model="words"
          maxlength="790"
          placeholder="Separate phrases with commas"
        /><span class="small"
          >Up to 12 phrases. Matches new messages in this chat, ignoring case.</span
        ></label
      >
      <button v-if="previews && !sensitive" type="button" class="button" @click="emit('previews')">
        Link previews
      </button>
      <button v-if="manage && !sensitive" type="button" class="button" @click="emit('manage')">
        Manage channel
      </button>
      <button type="button" class="button" @click="emit('privacy')">History &amp; privacy</button>
      <p v-if="problem" role="alert" class="alert">{{ problem }}</p>
      <div class="actions">
        <button type="button" v-if="canSplit" class="quiet" @click="emit('split')">
          Open split view
        </button>
        <button class="button primary" type="submit">Save options</button>
      </div>
    </form>
    <SnoozeChat v-if="!sensitive" :address="address" />
    <PrivateNote
      v-if="!sensitive"
      :item="{ networkId: address.networkId, target: address.target, kind: 'chat' }"
    />
    <EpicTools v-if="epic" :epic="epic" @insert="emit('insert', $event)" />
  </Modal>
</template>
