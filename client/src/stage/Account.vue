<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Session } from '../../../contract.ts'
import { ApiError, errorText, post } from '../api.ts'
import { useStage } from '../useStage.ts'
import { signupName } from './nickname.ts'
import Modal from '../components/Modal.vue'
import SecretField from '../components/SecretField.vue'

const props = defineProps<{ mode: 'login' | 'signup'; nick?: string }>()
const emit = defineEmits<{ close: []; session: [value: Session] }>()
const hosted = useStage()
const mode = ref(props.mode)
const signup = computed(() => mode.value === 'signup')
const paused = ref(false)
const canSignup = computed(() => hosted.value?.signup && !paused.value)
const name = ref(signup.value ? signupName(props.nick) : '')
const password = ref('')
const confirmation = ref('')
const error = ref('')
const saving = ref(false)

function switchMode() {
  if (saving.value || (!signup.value && !canSignup.value)) return
  mode.value = signup.value ? 'login' : 'signup'
  name.value = signup.value ? signupName(props.nick) : ''
  password.value = confirmation.value = error.value = ''
}

async function submit() {
  if (saving.value || (signup.value && !canSignup.value)) return
  if (signup.value && !signupName(name.value)) {
    error.value = 'Choose a valid account name. Generated guest names are reserved.'
    return
  }
  if (signup.value && password.value !== confirmation.value) {
    error.value = 'The passwords don’t match.'
    return
  }
  saving.value = true
  error.value = ''
  try {
    const endpoint = signup.value && !hosted.value?.identity ? 'register' : mode.value
    emit('session', await post(endpoint, { name: name.value, password: password.value }))
    emit('close')
  } catch (reason) {
    if (signup.value && reason instanceof ApiError && reason.status === 403) {
      paused.value = true
      password.value = confirmation.value = ''
    } else error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <!-- Remount on switch to reset focus, password visibility and consent. -->
  <Modal
    :key="mode"
    size="small"
    :title="signup ? 'Sign up' : 'Sign in'"
    @close="!saving && emit('close')"
  >
    <p v-if="signup && !canSignup" class="alert" role="alert">
      Signups are paused. You can still sign in or chat as a guest.
    </p>
    <form v-else class="stack" @submit.prevent="submit">
      <p v-if="signup" class="note">
        Your account name becomes your IRC nickname. You can change your nickname later with
        <code>/nick</code>. Ghostlight saves your settings, channels and recent messages, including
        direct messages.
      </p>
      <p v-else class="note">
        Signing in replaces your previous browser session and reopens your saved chats. Ghostlight
        saves your latest IP address. The Stage IRC server sees your previous address until IRC
        reconnects.
      </p>
      <p v-if="!signup && hosted?.identity" class="note">
        Signing in successfully ends this guest session and discards its chat history and unsent
        drafts.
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
          >I agree to save my recent messages and latest IP address and to stay connected after
          signing out. Joining shares my IP address with the Stage IRC server. If it changes, Stage
          sees my previous address until IRC reconnects. I can disconnect when signing out.</span
        >
      </label>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <button class="button primary" :disabled="saving">
        {{ saving ? 'Please wait…' : signup ? 'Create account' : 'Sign in' }}
      </button>
    </form>
    <p v-if="signup || canSignup" class="note switch">
      {{ signup ? 'Already have an account?' : 'New to Ghostlight?' }}
      <button class="quiet" type="button" :disabled="saving" @click="switchMode">
        {{ signup ? 'Sign in' : 'Sign up' }}
      </button>
    </p>
  </Modal>
</template>

<style scoped>
.switch {
  margin-top: 12px;
  text-align: center;
}
.switch button {
  color: var(--mint);
}
</style>
