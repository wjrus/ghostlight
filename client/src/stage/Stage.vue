<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowRight, Radio } from '@lucide/vue'
import Account from './Account.vue'
import Workspace from './Workspace.vue'
import { useStage } from './session.ts'

const {
  state,
  workspace,
  active,
  busy,
  available,
  reconnecting,
  error,
  notice,
  authenticate,
  join,
  leave,
} = useStage()
const account = ref<'login' | 'signup'>()
watch(active, () => {
  account.value = undefined
})
</script>

<template>
  <main v-if="!active" class="entrance">
    <div class="landing">
      <div class="brand row">
        <img src="/ghostlight.svg" alt="" width="40" height="40" />Ghostlight
      </div>
      <section>
        <p class="eyebrow row"><Radio aria-hidden="true" /> Live IRC</p>
        <h1>Step onto<br /><span>#stage.</span></h1>
        <p class="intro">
          Join as a guest with a temporary nickname. Sign up from chat to keep your rooms and recent
          messages.
        </p>
        <div class="consent" id="terms">
          <p>
            Joining shares your IP address with the Stage IRC server. Everyone in a public channel
            can read what you send.
          </p>
          <p>
            Your guest session ends if you leave, your IP address changes, or all tabs stay closed
            for 30 seconds.
          </p>
        </div>
        <div class="row entry-actions">
          <button
            class="button primary join"
            :disabled="!!busy"
            aria-describedby="terms"
            @click="join"
          >
            {{
              reconnecting
                ? 'Retrying…'
                : busy === 'checking'
                  ? 'Checking session…'
                  : busy === 'joining'
                    ? 'Joining…'
                    : 'Join #stage'
            }}
            <ArrowRight aria-hidden="true" />
          </button>
          <button class="button join" :disabled="!!busy" @click="account = 'login'">Sign in</button>
        </div>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <p v-if="notice" class="note" role="status">{{ notice }}</p>
      </section>
    </div>
  </main>
  <Workspace
    v-else-if="state"
    :key="workspace"
    :state="state"
    :available="available"
    :leaving="busy === 'leaving'"
    :error="error"
    @signup="account = 'signup'"
    @leave="leave"
  />
  <main v-else class="center">
    <p role="status">{{ reconnecting ? 'Reconnecting…' : 'Connecting to Stage…' }}</p>
    <button class="button" :disabled="!!busy" @click="leave()">Leave</button>
  </main>
  <Account
    v-if="account"
    :mode="account"
    :authenticate="authenticate"
    @close="account = undefined"
  />
</template>
