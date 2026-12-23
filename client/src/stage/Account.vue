<script setup lang="ts">
import { ref } from 'vue'
import type { Session } from '../../../contract.ts'
import { ApiError, errorText, post } from '../api.ts'
import { useStage } from '../useStage.ts'
import Modal from '../components/Modal.vue'
import SecretField from '../components/SecretField.vue'

const props = defineProps<{ mode: 'login' | 'signup' }>()
const emit = defineEmits<{ close: []; session: [value: Session] }>()
const signup = props.mode === 'signup'
const hosted = useStage()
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
    emit('session', await post(props.mode, { name: name.value, password: password.value }))
    emit('close')
  } catch (reason) {
    error.value =
      signup && reason instanceof ApiError && reason.status === 403
        ? 'Signups are currently unavailable. You can keep chatting as a guest.'
        : errorText(reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal size="small" :title="signup ? 'Sign up' : 'Sign in'" @close="!saving && emit('close')">
    <form class="stack" @submit.prevent="submit">
      <p v-if="signup" class="note">
        Choose a permanent Stage nickname. Ghostlight saves your settings, channels and recent
        messages, including direct messages. You can keep chatting where you left off.
      </p>
      <p v-else class="note">
        Signing in replaces your previous browser session. Ghostlight saves your current IP address
        for the Stage IRC server and reconnects if it changed. Your saved chats will reopen.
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
      <SecretField
        v-model="password"
        label="Password"
        :aria-describedby="signup ? 'password-rules' : undefined"
        :autocomplete="signup ? 'new-password' : 'current-password'"
        :minlength="signup ? 12 : undefined"
        :disabled="saving"
        required
      >
        <small v-if="signup" id="password-rules"
          >At least 12 characters. Use a unique password.</small
        >
      </SecretField>
      <SecretField
        v-if="signup"
        v-model="confirmation"
        label="Confirm password"
        autocomplete="new-password"
        :disabled="saving"
        required
      />
      <label v-if="signup" class="check">
        <input type="checkbox" required :disabled="saving" />
        <span
          >I agree to stay connected to IRC after signing out and to save my recent messages and
          last IP address. Ghostlight forwards that address to Stage on reconnect. I can disconnect
          when signing out.</span
        >
      </label>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <p v-else-if="signup && !hosted?.signup" class="alert" role="alert">
        Signups are paused. You can keep chatting as a guest.
      </p>
      <button class="button primary" :disabled="saving || (signup && !hosted?.signup)">
        {{ saving ? 'Please wait…' : signup ? 'Create account' : 'Sign in' }}
      </button>
    </form>
  </Modal>
</template>
