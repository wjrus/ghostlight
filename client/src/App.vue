<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { defaultServerIdentity, type Session } from '../../contract.ts'
import { get, errorText, setRequestIdentity } from './api.ts'
import { clearReloadDrafts } from './draftReload.ts'
import { clearReading } from './reading.ts'
import { useActivity } from './session-activity.ts'
import { ownerPage } from './routes.ts'
import { provideStage } from './useStage.ts'
import Stage from './stage/Stage.vue'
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
const promptAccount = ref<'login' | 'signup'>()
provideStage(session)
const failure = ref('')
const navigation = performance.getEntriesByType('navigation')[0]
if (!navigation || !('type' in navigation) || navigation.type !== 'reload') clearReloadDrafts()

function accept(next: Session) {
  const identity = next.stage?.identity
  setRequestIdentity(identity)
  promptAccount.value = undefined
  if (next.stage || ownerPage) {
    // Same-tab reload recovery is for the same workspace only. Another tab
    // can replace the HttpOnly cookie while this tab is closed.
    try {
      const key = 'ghostlight-workspace'
      const workspace = ownerPage && next.authenticated ? 'owner' : identity
      if (!workspace || sessionStorage.getItem(key) !== workspace) {
        clearReloadDrafts()
        clearReading()
        sessionStorage.removeItem('ghostlight-active-chat')
        sessionStorage.removeItem('ghostlight-watch')
      }
      if (workspace) sessionStorage.setItem(key, workspace)
      else sessionStorage.removeItem(key)
    } catch {
      clearReloadDrafts()
    }
    const url = new URL(location.href)
    if (
      next.stage &&
      next.authenticated &&
      (url.searchParams.has('signin') || url.searchParams.has('signup'))
    ) {
      if (
        !session.value &&
        next.stage.account &&
        next.stage.ownerLogin &&
        url.searchParams.get('signin') === '1'
      ) {
        promptAccount.value = 'login'
      } else if (!session.value && !next.stage.account) {
        if (next.stage.signup && url.searchParams.get('signup') === '1')
          promptAccount.value = 'signup'
        else if (url.searchParams.get('signin') === '1') promptAccount.value = 'login'
      }
      url.searchParams.delete('signin')
      url.searchParams.delete('signup')
      history.replaceState(history.state, '', url)
    }
  }
  session.value = next
  if (!next.needsSetup) setupCode.value = ''
  if (!next.authenticated) {
    clearReloadDrafts()
    document.title = (next.stage?.serverIdentity ?? defaultServerIdentity).networkName + ' · IRC'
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
  const stage = session.value?.stage
  accept({
    authenticated: false,
    needsSetup: false,
    stage: stage && {
      networkId: stage.networkId,
      localOnly: stage.localOnly,
      enabled: stage.enabled,
      signup: stage.signup,
      ownerLogin: stage.ownerLogin,
      website: stage.website,
      friends: stage.friends,
      serverIdentity: stage.serverIdentity,
    },
  })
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
  <Workspace
    v-if="session?.authenticated"
    :key="session.stage?.identity"
    :hosting="session.hosting"
    :prompt-account="promptAccount"
    @session="accept"
    @expired="expired"
  />
  <Stage
    v-else-if="session?.stage || (session && ownerPage && !session.needsSetup)"
    @session="accept"
  />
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
