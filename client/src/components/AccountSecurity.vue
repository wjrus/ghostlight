<script setup lang="ts">
import { Fingerprint, History, Laptop, RefreshCw, Timer } from '@lucide/vue'
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import type { SecurityInfo } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { canUsePasskeys, registerPasskey } from '../passkeys.ts'
import Modal from './Modal.vue'
import SecretField from './SecretField.vue'

const emit = defineEmits<{ close: [] }>()
type Change =
  { revoke: string } | { revokeOthers: true } | { removePasskey: number } | { lockMinutes: number }
const profile = shallowRef<SecurityInfo>()
const confirmation = shallowRef<{ title: string; detail: string; change?: Change }>()
const form = ref<HTMLFormElement>()
const id = useId()
const password = ref('')
const minutes = ref(0)
const busy = ref(false)
const failure = ref('')
const note = ref('')
const date = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })
const clock = (value: number) => (value ? date.format(value) : 'Unknown')
const duration = (minutes: number) =>
  minutes === 0 ? 'Off' : minutes === 1 ? '1 minute' : minutes + ' minutes'

function show(value: SecurityInfo) {
  profile.value = value
  minutes.value = value.lockMinutes
}

async function load() {
  if (confirmation.value || busy.value) return
  busy.value = true
  failure.value = ''
  try {
    show(await get('security'))
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function confirmAction(title: string, detail: string, change?: Change) {
  if (busy.value) return
  password.value = failure.value = note.value = ''
  confirmation.value = { title, detail, change }
  await nextTick()
  form.value?.querySelector('input')?.focus()
}

function cancel() {
  password.value = failure.value = ''
  confirmation.value = undefined
}

async function submit() {
  if (!confirmation.value || busy.value) return
  busy.value = true
  failure.value = ''
  const { change } = confirmation.value
  try {
    const result = change
      ? post('security', { ...change, password: password.value })
      : registerPasskey(password.value)
    password.value = ''
    show(await result)
    confirmation.value = undefined
    note.value = change ? 'Security settings updated.' : 'Passkey added.'
    window.dispatchEvent(new Event('ghostlight-security'))
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  window.addEventListener('ghostlight-security', load)
  void load()
})
onBeforeUnmount(() => {
  window.removeEventListener('ghostlight-security', load)
  password.value = ''
})
</script>

<template>
  <Modal title="Account security" @close="emit('close')">
    <div class="stack security">
      <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
      <p v-if="note" class="success" role="status">{{ note }}</p>
      <form v-if="confirmation" ref="form" class="stack" @submit.prevent="submit">
        <div :id="id + '-confirmation'">
          <h3>{{ confirmation.title }}</h3>
          <p class="note">{{ confirmation.detail }}</p>
        </div>
        <SecretField
          v-model="password"
          label="Current password"
          :aria-describedby="id + '-confirmation'"
          autocomplete="current-password"
          required
          :disabled="busy"
        />
        <div class="actions">
          <button type="button" class="button" :disabled="busy" @click="cancel">Cancel</button>
          <button class="button primary" :disabled="busy">
            {{ busy ? 'Checking…' : 'Confirm' }}
          </button>
        </div>
      </form>
      <template v-else-if="profile">
        <section>
          <div class="row">
            <h3 class="row grow"><Fingerprint />Passkeys</h3>
            <button
              v-if="canUsePasskeys && profile.passkeysEnabled"
              class="button"
              type="button"
              :disabled="busy"
              @click="
                confirmAction(
                  'Add a passkey',
                  'Confirm your password, then follow your device’s instructions.',
                )
              "
            >
              Add passkey
            </button>
          </div>
          <p v-if="!canUsePasskeys || !profile.passkeysEnabled" class="note">
            Use a compatible browser with HTTPS or localhost to add a passkey.
          </p>
          <p v-else class="note">Use your device to sign in. Your password remains available.</p>
          <ul v-if="profile.passkeys.length">
            <li v-for="(key, index) in profile.passkeys" :key="key.id" class="row">
              <div :id="id + '-passkey-' + index" class="grow">
                <strong>{{ key.device }}</strong>
                <span v-if="key.current" class="current">In use</span>
                <p class="small">Added {{ clock(key.createdAt) }}</p>
                <p class="small">
                  {{ key.lastUsed ? 'Last used ' + clock(key.lastUsed) : 'Not yet used' }}
                </p>
              </div>
              <button
                type="button"
                class="quiet danger"
                :aria-describedby="id + '-passkey-' + index"
                :disabled="busy"
                @click="
                  confirmAction(
                    'Remove passkey',
                    'Remove the passkey for ' +
                      key.device +
                      ' added ' +
                      clock(key.createdAt) +
                      '? Other sessions opened with this passkey will sign out. This device will stay signed in.',
                    { removePasskey: key.id },
                  )
                "
              >
                Remove
              </button>
            </li>
          </ul>
        </section>
        <section>
          <div class="row">
            <h3 class="row grow"><Laptop />Signed-in devices</h3>
            <button
              type="button"
              class="icon"
              aria-label="Refresh security details"
              :disabled="busy"
              @click="load"
            >
              <RefreshCw />
            </button>
          </div>
          <ul>
            <li v-for="(device, index) in profile.devices" :key="device.id" class="row">
              <div :id="id + '-device-' + index" class="grow">
                <strong>{{ device.device }}</strong>
                <span v-if="device.current" class="current">This session</span>
                <p class="small">
                  Active {{ clock(device.lastActive) }} · Push {{ device.push ? 'on' : 'off' }}
                </p>
                <p class="small">
                  Signed in {{ clock(device.createdAt)
                  }}{{ device.passkey ? ' with a passkey' : '' }}
                </p>
              </div>
              <button
                v-if="!device.current"
                class="quiet danger"
                :aria-describedby="id + '-device-' + index"
                type="button"
                :disabled="busy"
                @click="
                  confirmAction(
                    'Revoke session',
                    'Sign out ' +
                      device.device +
                      ' (signed in ' +
                      clock(device.createdAt) +
                      ') and disable its push subscription.',
                    { revoke: device.id },
                  )
                "
              >
                Revoke
              </button>
            </li>
          </ul>
          <button
            v-if="profile.devices.length > 1"
            type="button"
            class="quiet danger"
            :disabled="busy"
            @click="
              confirmAction(
                'Sign out other devices',
                'Only this browser session will remain signed in.',
                { revokeOthers: true },
              )
            "
          >
            Sign out other devices
          </button>
        </section>
        <section>
          <h3 class="row"><Timer />Automatic sign-out</h3>
          <p class="note">
            Applies to every device. Inactivity ends that session, clears drafts and stops push
            alerts. IRC stays connected.
          </p>
          <div class="row limit">
            <label class="grow"
              >Idle timeout
              <select v-model.number="minutes" class="control" :disabled="busy">
                <option v-for="limit in [0, 1, 5, 15, 30, 60]" :key="limit" :value="limit">
                  {{ duration(limit) }}
                </option>
              </select>
            </label>
            <button
              type="button"
              class="button"
              :disabled="busy || minutes === profile.lockMinutes"
              @click="
                confirmAction(
                  'Change idle timeout',
                  minutes
                    ? 'Sign out each device after ' + duration(minutes) + ' of inactivity.'
                    : 'Keep sessions active for up to 30 days from sign-in.',
                  { lockMinutes: minutes },
                )
              "
            >
              Apply
            </button>
          </div>
        </section>
        <details>
          <summary class="row"><History />Recent account activity</summary>
          <p class="note">Sign-ins and administrative changes from the last 90 days.</p>
          <ul v-if="profile.log.length">
            <li v-for="(item, index) in profile.log" :key="index">
              <strong>{{ item.event }}</strong>
              <p class="small">{{ clock(item.time) }} · {{ item.device }}</p>
            </li>
          </ul>
        </details>
      </template>
      <p v-else-if="busy" role="status">Checking account security…</p>
      <button v-else type="button" class="button" @click="load">Retry</button>
    </div>
  </Modal>
</template>
<style scoped>
.security {
  gap: 22px;
}
h3,
summary {
  font-size: 16px;
  font-weight: 600;
}
h3 .lucide,
summary .lucide,
.current {
  color: var(--mint);
}
summary::-webkit-details-marker {
  display: none;
}
summary::after {
  content: '+';
  margin-left: auto;
}
details[open] summary::after {
  content: '−';
}
.note {
  font-size: 14px;
  margin-top: 7px;
}
ul {
  list-style: none;
  margin: 10px 0 0;
  padding: 0 14px;
  border-radius: var(--round);
  background: var(--input);
}
li {
  padding: 12px 0;
}
li + li {
  border-top: 1px solid var(--line);
}
li p {
  margin-top: 4px;
}
.current {
  font-size: 12px;
  margin-left: 8px;
  display: inline-block;
}
.limit {
  margin-top: 12px;
}
.limit label {
  display: flex;
  gap: 12px;
  align-items: center;
  font-size: 14px;
}
select {
  flex: 1;
  width: auto;
}
section > .quiet {
  margin-top: 12px;
}
@media (max-width: 410px) {
  .limit label {
    display: grid;
    gap: 6px;
  }
  .limit {
    align-items: end;
  }
}
</style>
