<script setup lang="ts">
import { ArrowRight, Copy, Fingerprint, KeyRound, Radio, RefreshCw } from '@lucide/vue'
import { onMounted, ref, watch } from 'vue'
import type { Session } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { canUsePasskeys, signInWithPasskey } from '../passkeys.ts'
import GuideLink from './GuideLink.vue'
import SecretField from './SecretField.vue'
import Wordmark from './Wordmark.vue'

const props = defineProps<{ needsSetup: boolean; code: string }>()
const emit = defineEmits<{ session: [value: Session] }>()
const command = 'docker compose exec web node server/owner.ts --create'
const method = ref<'terminal' | 'link' | 'code'>(props.code ? 'link' : 'terminal')
const code = ref(props.code)
const password = ref('')
const confirm = ref('')
const busy = ref(false)
const failure = ref('')
const status = ref('')
const form = ref<HTMLFormElement>()
const checkButton = ref<HTMLButtonElement>()

watch(
  () => props.code,
  (value) => {
    code.value = value
    method.value = value ? 'link' : 'terminal'
    failure.value = ''
  },
)

function focusField() {
  form.value?.querySelector<HTMLInputElement>('input:enabled:not([type=hidden])')?.focus()
}
onMounted(focusField)
watch(
  [method, () => props.needsSetup],
  () => {
    if (checkButton.value) checkButton.value.focus()
    else focusField()
  },
  { flush: 'post' },
)

function chooseMethod(next: 'terminal' | 'code') {
  method.value = next
  code.value = password.value = confirm.value = ''
  failure.value = status.value = ''
}

async function copyCommand() {
  try {
    await navigator.clipboard.writeText(command)
    status.value = 'Command copied.'
  } catch {
    status.value = 'Select the command and copy it manually.'
  }
}

async function checkSetup() {
  if (busy.value) return
  busy.value = true
  failure.value = status.value = ''
  try {
    const current = await get('session')
    if (current.needsSetup)
      status.value =
        'Still waiting for the owner password. Finish setup in the terminal and try again.'
    else emit('session', current)
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}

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
</script>

<template>
  <main class="welcome">
    <div class="gateway">
      <div class="landscape">
        <Wordmark />
        <div class="caption"><Radio /> Internet Relay Chat</div>
      </div>
      <section v-if="needsSetup && method === 'terminal'" class="auth">
        <div>
          <h1>Set up Ghostlight</h1>
          <p class="note">Create the owner account to sign in on this device and others.</p>
        </div>
        <div>
          <p>
            Open a private terminal in the folder where you started Docker Compose. Run this command
            once.
          </p>
          <div class="command">
            <code>{{ command }}</code>
            <button
              type="button"
              class="icon"
              aria-label="Copy command"
              title="Copy command"
              @click="copyCommand"
            >
              <Copy />
            </button>
          </div>
        </div>
        <div>
          <p>
            Enter the same password twice (at least 12 characters). Your typing stays hidden. Then
            return here and select <strong>Check again</strong>.
          </p>
          <p role="status">{{ status }}</p>
        </div>
        <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
        <button
          ref="checkButton"
          type="button"
          class="button primary wide"
          :disabled="busy"
          @click="checkSetup"
        >
          <RefreshCw /> {{ busy ? 'Checking…' : 'Check again' }}
        </button>
        <div class="alternatives">
          <button type="button" class="quiet" :disabled="busy" @click="chooseMethod('code')">
            <KeyRound /> Use a setup code
          </button>
          <GuideLink topic="install">Install guide</GuideLink>
        </div>
      </section>
      <form v-else ref="form" class="auth" @submit.prevent="submit">
        <input type="hidden" name="username" value="Ghostlight" autocomplete="username" />
        <div>
          <h1>{{ needsSetup ? 'Set up Ghostlight' : 'Sign in' }}</h1>
          <p class="note">
            {{
              needsSetup ? 'Choose a password for this IRC client.' : 'Return to your IRC session.'
            }}
          </p>
        </div>
        <SecretField
          v-if="needsSetup && method === 'code'"
          v-model="code"
          label="Setup code"
          autocomplete="one-time-code"
          aria-describedby="setup-code-help"
          required
        >
          <p id="setup-code-help" class="note">
            Find the one-time code in your private setup file.
          </p>
        </SecretField>
        <div v-else-if="needsSetup" class="code row">
          <KeyRound /> Setup code from your link
          <button type="button" class="quiet" :disabled="busy" @click="chooseMethod('code')">
            Change
          </button>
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
          v-if="needsSetup"
          type="button"
          class="quiet"
          :disabled="busy"
          @click="chooseMethod('terminal')"
        >
          Set up in the terminal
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
.command {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 12px 8px 12px 14px;
  background: var(--page);
  border-radius: var(--round);
}
.command code {
  color: var(--mint);
  font-size: 14px;
  user-select: all;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
[role='status']:not(:empty) {
  margin-top: 12px;
  color: var(--gold);
}
.alternatives {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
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
