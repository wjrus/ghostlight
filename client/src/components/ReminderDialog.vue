<script setup lang="ts">
import { ref } from 'vue'
import type { Message } from '../../../contract.ts'
import { plainText } from '../chat.ts'
import Modal from './Modal.vue'
defineProps<{ message: Message; due?: number; problem: string }>()
const emit = defineEmits<{ close: []; schedule: [when: number] }>()
const minutes = ref(60)
</script>
<template>
  <Modal title="Remind me" size="small" @close="emit('close')">
    <form class="stack" @submit.prevent="emit('schedule', Date.now() + minutes * 60000)">
      <div>
        <strong>{{ message.target }}</strong>
        <p class="truncate">{{ plainText(message.text) }}</p>
      </div>
      <p v-if="due" class="small">Scheduled for {{ new Date(due).toLocaleString() }}</p>
      <label class="field"
        >When<select v-model="minutes" class="control" autofocus>
          <option :value="10">In 10 minutes</option>
          <option :value="60">In an hour</option>
          <option :value="1440">In a day</option>
          <option :value="10080">In a week</option>
        </select></label
      >
      <p class="small">
        Reminders follow your history. Enable background notifications in Settings to get them while
        EPIC is closed.
      </p>
      <p v-if="problem" role="alert" class="alert">{{ problem }}</p>
      <div class="actions">
        <button v-if="due" type="button" class="quiet" @click="emit('schedule', 0)">
          Remove reminder</button
        ><button type="submit" class="button primary">
          {{ due ? 'Reschedule' : 'Set reminder' }}
        </button>
      </div>
    </form>
  </Modal>
</template>
