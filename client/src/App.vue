<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import type { Session } from '../../contract.ts'
import { get, errorText } from './api.ts'
import { clearReloadDrafts } from './draftReload.ts'
import { useActivity } from './session-activity.ts'
import SignIn from './components/SignIn.vue'
import Wordmark from './components/Wordmark.vue'
import Workspace from './components/Workspace.vue'

function takeSetupCode() {
  const fragment = new URLSearchParams(location.hash.slice(1))
  if (!fragment.has('setup')) return ''
  history.replaceState(null, '', location.pathname + location.search)
  return fragment.get('setup') ?? ''
}

const setupCode = ref(takeSetupCode())
const session = ref<Session>()
const failure = ref('')
const navigation = performance.getEntriesByType('navigation')[0]
if (!navigation || !('type' in navigation) || navigation.type !== 'reload') clearReloadDrafts()

function accept(next: Session) {
  session.value = next
  if (!next.needsSetup) setupCode.value = ''
  if (!next.authenticated) {
    clearReloadDrafts()
    document.title = 'Ghostlight · IRC'
  }
}

async function check() {
  failure.value = ''
  try {
    accept(await get('session'))
  } catch (error) {
    failure.value = errorText(error)
  }
}

function expired() {
  accept({ authenticated: false, needsSetup: false })
}

useActivity(session, expired)

function handleFragment() {
  const code = takeSetupCode()
  if (code && (!session.value || session.value.needsSetup)) setupCode.value = code
}

window.addEventListener('hashchange', handleFragment)
window.addEventListener('ghostlight:expired', expired)
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', handleFragment)
  window.removeEventListener('ghostlight:expired', expired)
})
void check()
</script>

<template>
  <Workspace v-if="session?.authenticated" @session="accept" @expired="expired" />
  <SignIn
    v-else-if="session"
    :needs-setup="session.needsSetup"
    :code="setupCode"
    @session="accept"
  />
  <div v-else class="center" role="status">
    <Wordmark />
    <template v-if="failure">
      <p>{{ failure }}</p>
      <button type="button" class="button" @click="check">Try again</button>
    </template>
    <span v-else class="muted">Connecting…</span>
  </div>
</template>
