<script setup lang="ts">
import { Smartphone } from '@lucide/vue'
import AlertSettings from './AlertSettings.vue'
import { ref } from 'vue'
import { ApiError } from '../api.ts'
import { available, publicKey, pushEnabled, setPush } from '../push.ts'
import { useStage } from '../useStage.ts'
const hosted = useStage()
const problem = ref('')
const busy = ref(false)
async function change() {
  busy.value = true
  problem.value = ''
  try {
    if (!(await setPush(!pushEnabled.value, !!hosted.value)))
      problem.value = 'Allow notifications for this site in your browser first.'
  } catch (error) {
    problem.value =
      error instanceof ApiError
        ? error.message
        : 'Couldn’t update push notifications. Check this device’s notification settings.'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div v-if="available && publicKey" class="row">
    <Smartphone />
    <div class="grow">
      <div class="label">Background notifications</div>
      <p class="small">
        Use this browser’s push service for alerts and reminders, even when Ghostlight is closed. No
        names or message text. Ends when you sign out.
        <template v-if="hosted">Up to four browsers per account.</template>
      </p>
      <p v-if="problem" role="alert">{{ problem }}</p>
    </div>
    <button
      type="button"
      class="button"
      :aria-pressed="pushEnabled"
      :disabled="busy"
      @click="change"
    >
      {{ pushEnabled ? 'Disable' : 'Enable' }}
    </button>
  </div>
  <AlertSettings />
</template>
