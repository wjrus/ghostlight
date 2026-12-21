<script setup lang="ts">
import { NotebookPen } from '@lucide/vue'
import { computed, ref, shallowRef } from 'vue'
import { usePersonal, type NoteRef } from '../usePersonal.ts'
import { errorText } from '../api.ts'
import Modal from './Modal.vue'

const props = defineProps<{ item: NoteRef }>()
const source = usePersonal()
const note = computed(() => source.find(props.item))
const edit = shallowRef<NoteRef & { version: string }>()
const text = ref('')
const busy = ref(false)
const problem = ref('')
const removing = ref(false)
function start() {
  const { kind, target, networkId, messageId } = props.item
  text.value = note.value?.text ?? ''
  edit.value = { kind, target, networkId, messageId, version: note.value?.version ?? '' }
  removing.value = false
  problem.value = ''
}
async function save() {
  if (busy.value || !edit.value) return
  busy.value = true
  try {
    await source.change({ ...edit.value, text: removing.value ? '' : text.value })
    edit.value = undefined
  } catch (e) {
    problem.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <button class="button" type="button" @click="start">
    <NotebookPen />{{ note ? 'Edit private note' : 'Add private note' }}
  </button>
  <Modal v-if="edit" :title="'Private note · ' + edit.target" @close="!busy && (edit = undefined)">
    <form class="stack" @submit.prevent="save">
      <label class="field"
        >Note for this {{ edit.kind === 'nick' ? 'nickname' : edit.kind }}
        <textarea
          class="control"
          rows="5"
          autofocus
          autocomplete="off"
          spellcheck="false"
          v-model="text"
          maxlength="2000"
          :disabled="busy || removing"
        ></textarea>
      </label>
      <p class="small">
        Only visible in your signed-in sessions. Never sent to IRC.
        <template v-if="edit.kind === 'message'">Removed with the message.</template>
        <template v-else-if="edit.kind === 'nick'">A nickname can change owners.</template>
      </p>
      <p v-if="problem" role="alert" class="alert">{{ problem }}</p>
      <div class="actions" v-if="removing">
        <button class="quiet" :disabled="busy" type="button" @click="removing = false">
          Cancel
        </button>
        <button class="button danger" :disabled="busy" type="submit">Confirm deletion</button>
      </div>
      <div class="actions" v-else>
        <button
          v-if="edit.version"
          class="quiet"
          :disabled="busy"
          type="button"
          @click="removing = true"
        >
          Delete note
        </button>
        <button class="button primary" :disabled="busy || !text.trim()" type="submit">
          Save note
        </button>
      </div>
    </form>
  </Modal>
</template>
