<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { validNick, type Network } from '../../../contract.ts'
import { usePresenceControls } from '../usePresence.ts'
import { useStage } from '../useStage.ts'

const props = defineProps<{ network: Network }>()
const { direct } = usePresenceControls()
const hosted = useStage()
const id = useId()
const current = computed(() => props.network.currentNick || props.network.nick)
const ready = computed(() => props.network.status === 'online')
const nick = ref(current.value)
const busy = ref(false)
const error = ref('')
const requested = ref('')

watch(current, (value, before) => {
  if (nick.value === before || nick.value === value) nick.value = value
  error.value = requested.value = ''
})

async function change() {
  if (busy.value || !ready.value || nick.value === current.value) return
  error.value = requested.value = ''
  if (!validNick(nick.value)) {
    error.value = 'Use up to 30 characters. Start with a letter or IRC symbol.'
    return
  }
  const next = nick.value
  busy.value = true
  try {
    error.value = await direct(props.network, '/nick ' + next)
    if (!error.value && current.value !== next) requested.value = next
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="field">
    <label :for="id" class="label">Nickname</label>
    <div class="row">
      <input
        :id="id"
        v-model.trim="nick"
        :aria-describedby="id + '-hint'"
        maxlength="30"
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
        :disabled="busy || !ready"
        @keydown.enter.prevent="change"
      />
      <button
        class="button"
        type="button"
        :disabled="busy || !ready || !nick || nick === current"
        @click="change"
      >
        Change nickname
      </button>
    </div>
    <small :id="id + '-hint'">
      <template v-if="ready">You can also type <code>/nick newname</code> in chat.</template>
      <template v-else>Connect to IRC to change your nickname.</template>
      <template v-if="hosted?.account">
        Your sign-in name stays <strong>{{ hosted.account }}</strong>.</template
      >
      <template v-else> Guest nicknames are temporary.</template>
    </small>
    <p v-if="error" role="alert" class="alert">{{ error }}</p>
    <p v-else-if="requested && requested === nick" role="status" class="small">
      Requested {{ requested }}. Check the {{ network.name }} window for the server’s reply.
    </p>
    <p v-else-if="ready" class="small" role="status">Current nickname · {{ current }}</p>
  </div>
</template>

<style scoped>
.row {
  flex-wrap: wrap;
}
.field input {
  flex: 1 1 12rem;
}
</style>
