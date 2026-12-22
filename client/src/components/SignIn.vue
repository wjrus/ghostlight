<script setup lang="ts">
import { ArrowRight, Fingerprint, KeyRound, Radio } from '@lucide/vue'
import { onMounted, ref, watch } from 'vue'
import type { Session } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { canUsePasskeys, signInWithPasskey } from '../passkeys.ts'
import SecretField from './SecretField.vue'
import Wordmark from './Wordmark.vue'

const props = defineProps<{ needsSetup: boolean; code: string }>()
const emit = defineEmits<{ session: [value: Session] }>()
const code = ref(props.code)
const manualCode = ref(!props.code)
const password = ref('')
const confirm = ref('')
const busy = ref(false)
const failure = ref('')
const form = ref<HTMLFormElement>()

watch(
  () => props.code,
  (value) => {
    code.value = value
    manualCode.value = !value
    failure.value = ''
  },
)

onMounted(() =>
  form.value?.querySelector<HTMLInputElement>('input:enabled:not([type=hidden])')?.focus(),
)

async function submit() {
  if (busy.value) return
  failure.value = ''
  if (props.needsSetup && password.value !== confirm.value) {
    failure.value = 'The passwords don’t match.'
    return
  }
  busy.value = true
  try {
    emit(
      'session',
      props.needsSetup
        ? await post('setup', { code: code.value.trim(), password: password.value })
        : await post('login', { password: password.value }),
    )
  } catch (error) {
    failure.value = errorText(error)
    if (props.needsSetup) {
      const current = await get('session').catch(() => undefined)
      if (current && !current.needsSetup) {
        password.value = confirm.value = ''
        failure.value = current.authenticated
          ? ''
          : 'Setup is complete. Sign in with your password.'
        emit('session', current)
      }
    }
  } finally {
    busy.value = false
  }
}

async function passkey() {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  password.value = ''
  try {
    emit('session', await signInWithPasskey())
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}

function enterSetupCode() {
  manualCode.value = true
  code.value = ''
}
</script>

<template>
  <main class="welcome">
    <div class="gateway">
      <div class="landscape">
        <Wordmark />
        <div class="caption"><Radio /> Internet Relay Chat</div>
      </div>
      <form ref="form" class="auth" @submit.prevent="submit">
        <input type="hidden" name="username" value="Ghostlight" autocomplete="username" />
        <div>
          <h1>{{ needsSetup ? 'Set up Ghostlight' : 'Sign in' }}</h1>
          <p class="note">
            {{
              needsSetup ? 'Choose a password for this IRC client.' : 'Return to your IRC session.'
            }}
          </p>
        </div>
        <template v-if="needsSetup && manualCode">
          <details class="setup-help">
            <summary>Setting up your own server?</summary>
            <p>Run this in the Compose directory on your server to choose a password privately.</p>
            <code>docker compose exec web node server/owner.ts --create</code>
            <p>Then reload this page to sign in. You can also use a private setup link.</p>
          </details>
          <SecretField v-model="code" label="Setup code" autocomplete="one-time-code" required />
        </template>
        <div v-else-if="needsSetup" class="code row">
          <KeyRound /> Setup code from your link
          <button type="button" class="quiet" @click="enterSetupCode">Change</button>
        </div>
        <SecretField
          v-model="password"
          :label="needsSetup ? 'New password' : 'Password'"
          :autocomplete="needsSetup ? 'new-password' : 'current-password'"
          :minlength="needsSetup ? 12 : undefined"
          :placeholder="needsSetup ? 'At least 12 characters' : 'Enter your password'"
          name="password"
          required
        />
        <SecretField
          v-if="needsSetup"
          v-model="confirm"
          label="Confirm password"
          autocomplete="new-password"
          required
        />
        <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
        <button class="button primary wide" :disabled="busy">
          {{ busy ? 'Connecting…' : needsSetup ? 'Create password' : 'Sign in' }}
          <ArrowRight />
        </button>
        <button
          v-if="!needsSetup && canUsePasskeys"
          class="button wide"
          type="button"
          :disabled="busy"
          @click="passkey"
        >
          <Fingerprint /> Sign in with a passkey
        </button>
      </form>
    </div>
  </main>
</template>

<style scoped>
.welcome {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  min-height: 100dvh;
  padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom));
  background: radial-gradient(ellipse 85% 72% at 40% 42%, #192333 0%, #10151e 56%, #0d1016);
}
.gateway {
  display: grid;
  grid-template-columns: 46% minmax(0, 1fr);
  width: min(100%, 866px);
  background-color: #161c26;
  box-shadow: var(--shadow);
  border: 1px solid #323d4d;
  border-radius: 19px;
  overflow: hidden;
}
.landscape {
  min-height: 470px;
  padding: 38px;
  background:
    linear-gradient(#080b16b3, transparent 36% 64%, #080b16ce),
    #11131e url('/stage.webp') 58% 50% / cover no-repeat;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.caption {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #c0d2e5;
  letter-spacing: 0.065em;
  font: 12px var(--mono);
  text-transform: uppercase;
}
.caption .lucide {
  color: #ffc05c;
}
.landscape .wordmark {
  color: #fff8e8;
  font-size: 31px;
}
.auth {
  min-width: 0;
  align-self: center;
  display: grid;
  gap: 21px;
  padding: 48px clamp(32px, 5vw, 64px);
}
h1 {
  font-size: 31px;
  letter-spacing: -0.035em;
  margin-bottom: 8px;
}
.note {
  font-size: 16px;
  margin-bottom: 7px;
}
.code {
  font-size: 14px;
  color: var(--mint);
}
.setup-help {
  font-size: 14px;
  color: #c0d2e5;
  min-width: 0;
}
.setup-help summary {
  cursor: pointer;
  color: var(--mint);
}
.setup-help p {
  margin-top: 10px;
}
.setup-help code {
  display: block;
  margin-top: 10px;
  padding: 10px;
  background: #0d1016;
  border-radius: 6px;
  user-select: all;
  overflow-wrap: anywhere;
}
.button {
  margin-top: 5px;
  min-height: 45px;
  font-size: 15px;
}
@media (max-width: 740px) {
  .welcome {
    padding-inline: 17px;
  }
  .gateway {
    grid-template-columns: 1fr;
    max-width: 435px;
  }
  .landscape {
    min-height: clamp(160px, 48vw, 190px);
    padding: 19px;
    background-position: center 51%;
    background-image: linear-gradient(#080b16bd, transparent 70%), url('/stage.webp');
  }
  .landscape .wordmark {
    font-size: 23px;
  }
  .caption {
    display: none;
  }
  .auth {
    padding: 27px 25px 33px;
    gap: 16px;
  }
  h1 {
    font-size: 26px;
    margin-bottom: 6px;
  }
  .note {
    font-size: 15px;
  }
}
</style>
