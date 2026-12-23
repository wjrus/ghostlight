<script setup lang="ts">
import { ArrowRight } from '@lucide/vue'
import { ref } from 'vue'
import { validChannel, validNick } from '../../../contract.ts'
import { errorText } from '../api.ts'
import { channelName } from '../chat.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  networkName: string
  online?: boolean
  query: boolean
  initial?: string
  openTarget: (target: string) => Promise<void>
}>()
const emit = defineEmits<{ close: []; browse: []; opened: [] }>()
const entry = ref(props.initial ?? '')
const busy = ref(false)
const problem = ref('')

async function confirm() {
  if (busy.value) return
  const target = props.query ? entry.value.trim() : channelName(entry.value.trim())
  if (props.query ? !validNick(target) : !validChannel(target)) {
    problem.value = props.query ? 'Enter a valid nickname.' : 'Enter one valid channel name.'
    return
  }
  busy.value = true
  try {
    await props.openTarget(target)
    emit('opened')
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="query ? 'Direct message' : 'Join channel'" size="small" @close="emit('close')">
    <form class="stack" @submit.prevent="confirm">
      <label class="field">
        <span>{{ query ? 'Nickname' : 'Channel' }} on {{ networkName }}</span>
        <input
          v-model="entry"
          :placeholder="query ? 'Nickname' : '#channel'"
          autocomplete="off"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          autofocus
          required
        />
      </label>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <button class="button primary" :disabled="busy">
        {{ query ? 'Open conversation' : 'Join channel' }} <ArrowRight />
      </button>
      <button
        v-if="!query && online"
        type="button"
        class="button"
        :disabled="busy"
        @click="emit('browse')"
      >
        Browse channels
      </button>
    </form>
  </Modal>
</template>
