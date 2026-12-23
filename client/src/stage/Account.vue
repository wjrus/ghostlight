<script setup lang="ts">
import { computed, ref } from 'vue'
import { Fingerprint } from '@lucide/vue'
import { canUsePasskeys, signInWithPasskey } from '../passkeys.ts'
import { ownerPage } from '../routes.ts'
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

async function submit(passkey = false) {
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
    if (ownerPage) {
      if (passkey) password.value = ''
      emit(
        'session',
        passkey ? await signInWithPasskey() : await post('login', { password: password.value }),
      )
      return
    }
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
    <nav v-if="!signup && (ownerPage || hosted?.ownerLogin)" class="roles" aria-label="Sign in as">
      <a href="/chat?signin=1" :aria-current="!ownerPage ? 'page' : undefined">Public account</a>
      <a href="/owner" :aria-current="ownerPage ? 'page' : undefined">Server owner</a>
    </nav>
    <form v-if="ownerPage" class="stack" @submit.prevent="submit()">
      <input type="hidden" name="username" value="Ghostlight" autocomplete="username" />
      <p class="note">Use your owner password or a passkey saved on this site.</p>
      <SecretField
        v-model="password"
        label="Owner password"
        name="password"
        autocomplete="current-password"
        autofocus
        required
        :disabled="saving"
      />
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <button class="button primary" :disabled="saving">
        {{ saving ? 'Please wait…' : 'Sign in' }}
      </button>
      <button
        v-if="canUsePasskeys"
        type="button"
        class="button"
        :disabled="saving"
        @click="submit(true)"
      >
        <Fingerprint aria-hidden="true" />Sign in with a passkey
      </button>
    </form>
    <p v-else-if="hosted?.account" class="note">
      Signed in as <strong>{{ hosted.account }}</strong>. Close this window to return to chat.
    </p>
    <p v-else-if="!hosted?.enabled" class="note">
      Public IRC is closed. The server owner can still sign in.
    </p>
    <p v-else-if="signup && !canSignup" class="alert" role="alert">
      Signups are paused. You can still sign in or chat as a guest.
    </p>
    <form v-else class="stack" @submit.prevent="submit()">
      <p v-if="hosted.friends" class="note">
        This IRC network includes other servers. Their operators can see your IP address and
        moderate shared channels. Your Ghostlight account stays on this site.
      </p>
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
    <p v-if="ownerPage" class="note switch">
      <a href="/chat">Back to public chat</a>
    </p>
    <p v-else-if="!hosted?.account && hosted?.enabled && (signup || canSignup)" class="note switch">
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
.roles {
  display: flex;
  margin: 0 0 18px;
  padding: 4px;
  border-radius: 10px;
  background: var(--input);
  border: 1px solid var(--edge);
}
.roles a {
  flex: 1;
  padding: 10px 4px;
  border-radius: 7px;
  text-align: center;
  text-decoration: none;
  color: var(--muted);
  font-weight: 500;
}
.roles a:hover {
  color: var(--text);
}
.roles a[aria-current] {
  color: var(--mint);
  background: var(--panel);
  box-shadow: inset 0 0 0 1px var(--edge);
}
.switch a,
.switch button {
  color: var(--mint);
}
</style>
