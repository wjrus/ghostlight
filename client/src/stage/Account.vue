<script setup lang="ts">
import { ref } from 'vue'
import Modal from '../components/Modal.vue'
import { problem } from './session.ts'

const props = defineProps<{
  mode: 'login' | 'signup'
  authenticate: (mode: 'login' | 'signup', name: string, password: string) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()
const signup = props.mode === 'signup'
const name = ref('')
const password = ref('')
const confirmation = ref('')
const error = ref('')
const saving = ref(false)

async function submit() {
  if (saving.value) return
  if (
    signup &&
    (!/^[a-z][a-z0-9_-]{2,23}$/i.test(name.value) || /^ghost[0-9a-f]{8}$/i.test(name.value))
  ) {
    error.value = 'Choose a valid nickname. Temporary guest names are reserved.'
    return
  }
  if (signup && password.value !== confirmation.value) {
    error.value = 'The passwords don’t match.'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await props.authenticate(props.mode, name.value, password.value)
    emit('close')
  } catch (reason) {
    error.value = problem(reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal size="small" :title="signup ? 'Sign up' : 'Sign in'" @close="!saving && emit('close')">
    <form class="stack" @submit.prevent="submit">
      <p v-if="signup" class="note">
        Choose a permanent Stage nickname. Ghostlight saves your channels, networks and the last 100
        messages across all chats, including direct messages. You can add up to three other IRC
        networks.
      </p>
      <p v-else class="note">
        Signing in replaces any previous browser session. Ghostlight stores your current IP address
        for the Stage IRC server and reconnects Stage if it changed. Your saved chats and networks
        will reopen.
      </p>
      <label class="field">
        <span>Account name</span>
        <input
          v-model.trim="name"
          aria-label="Account name"
          :aria-describedby="signup ? 'name-rules' : undefined"
          autofocus
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
          maxlength="24"
          :disabled="saving"
          required
        />
        <small v-if="signup" id="name-rules"
          >Use 3–24 letters, digits, underscores or hyphens. Start with a letter. This name will be
          public.</small
        >
      </label>
      <label class="field">
        <span>Password</span>
        <input
          v-model="password"
          aria-label="Password"
          :aria-describedby="signup ? 'password-rules' : undefined"
          type="password"
          :autocomplete="signup ? 'new-password' : 'current-password'"
          :minlength="signup ? 12 : undefined"
          :disabled="saving"
          required
        />
        <small v-if="signup" id="password-rules"
          >At least 12 characters. Use a unique password.</small
        >
      </label>
      <label v-if="signup" class="field">
        <span>Confirm password</span>
        <input
          v-model="confirmation"
          type="password"
          autocomplete="new-password"
          :disabled="saving"
          required
        />
      </label>
      <label v-if="signup" class="check">
        <input type="checkbox" required :disabled="saving" />
        <span
          >I agree to stay connected to IRC after signing out and to save my recent messages and
          last IP address. Ghostlight forwards that address to Stage on reconnect. I can disconnect
          when signing out.</span
        >
      </label>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <button class="button primary" :disabled="saving">
        {{ saving ? 'Please wait…' : signup ? 'Create account' : 'Sign in' }}
      </button>
    </form>
  </Modal>
</template>
