<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ExternalLink, RefreshCw } from '@lucide/vue'
import { errorText, get, post, type Hosting } from '../api.ts'
import SecretField from './SecretField.vue'

const current = ref<Hosting>()
const enabled = ref(false)
const signup = ref(false)
const password = ref('')
const busy = ref(false)
const failure = ref('')
const saved = ref(false)
const changed = computed(
  () =>
    current.value &&
    (current.value.enabled !== enabled.value || current.value.signup !== signup.value),
)

async function update(save: boolean) {
  if (busy.value || (save && !changed.value)) return
  busy.value = true
  failure.value = ''
  saved.value = false
  try {
    const status = save
      ? await post('hosting', {
          enabled: enabled.value,
          signup: signup.value,
          password: password.value,
        })
      : await get('hosting')
    current.value = status
    enabled.value = status.enabled
    signup.value = status.signup
    saved.value = save
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    password.value = ''
    busy.value = false
  }
}
onMounted(() => update(false))
</script>

<template>
  <form class="stack" @submit.prevent="update(true)">
    <div v-if="current" class="stack">
      <div class="row">
        <span class="status" :class="{ online: current.enabled }" aria-hidden="true"></span>
        <strong class="grow">{{
          current.enabled ? 'Public IRC enabled' : 'Public IRC disabled'
        }}</strong>
        <span v-if="current.enabled" class="small">{{ current.clients }} connected</span>
        <button
          class="icon"
          type="button"
          aria-label="Refresh server status"
          :disabled="busy || changed"
          @click="update(false)"
        >
          <RefreshCw />
        </button>
      </div>
      <a
        v-if="/^https?:\/\//.test(current.url)"
        class="row"
        :href="current.url"
        target="_blank"
        rel="noreferrer"
      >
        <span>{{ current.url }}</span> <ExternalLink aria-hidden="true" />
      </a>
      <div>
        <label class="check">
          <input type="checkbox" v-model="enabled" :disabled="busy" />
          Enable local UnrealIRCd
        </label>
        <p class="small">
          Anyone with the public link can join #stage as a guest. The IRC server receives their IP
          address.
        </p>
      </div>
      <div>
        <label class="check">
          <input type="checkbox" v-model="signup" :disabled="busy || !enabled" />
          Allow public signups
        </label>
        <p class="small">
          Members can save their chats and stay connected when away. Pausing signups keeps existing
          accounts and guest access.
        </p>
      </div>
      <p v-if="current.enabled && !enabled" role="alert" class="alert">
        Turning off public IRC disconnects all clients on this server. Saved accounts are preserved.
      </p>
      <SecretField
        v-model="password"
        label="Password"
        autocomplete="current-password"
        :disabled="busy"
        required
      >
        <small>Confirm with your Ghostlight owner password.</small>
      </SecretField>
    </div>
    <p v-else-if="busy" role="status">Checking server status…</p>
    <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
    <p v-if="saved && !changed" role="status" class="success">Server settings saved.</p>
    <div class="actions">
      <button v-if="current" class="button primary" :disabled="busy || !changed">
        {{ busy ? 'Saving…' : 'Save changes' }}
      </button>
      <button v-else-if="!busy" class="button" type="button" @click="update(false)">
        Try again
      </button>
    </div>
  </form>
</template>
