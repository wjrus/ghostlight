<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDown, ArrowRight, LogOut, Radio, Send, Users } from '@lucide/vue'
import { useStage } from './session.ts'

const {
  state,
  active,
  busy,
  online,
  reconnecting,
  sending,
  draft,
  error,
  notice,
  join,
  leave,
  send,
} = useStage()
const transcript = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const showMembers = ref(false)
const following = ref(true)
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' })
const bytes = computed(() => new TextEncoder().encode(draft.value).length)
const invalid = computed(() => {
  if (bytes.value > 400) return 'Shorten your message to 400 bytes.'
  const text = draft.value.trim()
  if (text.startsWith('/') && !text.startsWith('/me ')) return 'Send plain text or try /me waves.'
  return ''
})
const status = computed(() => {
  if (busy.value === 'leaving') return 'Leaving…'
  if (reconnecting.value) return 'Reconnecting…'
  return online.value ? 'Live' : 'Connecting…'
})

function color(nick: string) {
  if (nick === state.value?.nick) return 'self'
  let value = 0
  for (const char of nick) value = (value * 31 + char.charCodeAt(0)) >>> 0
  return 'tone-' + (value % 5)
}

function scrolled() {
  const log = transcript.value
  if (log) following.value = log.scrollHeight - log.clientHeight - log.scrollTop < 24
}
function latest() {
  const log = transcript.value
  if (log) log.scrollTop = log.scrollHeight
}
watch(
  () => state.value?.messages.at(-1)?.id,
  () => {
    if (following.value) void nextTick(latest)
  },
)
watch(active, () => {
  showMembers.value = false
  following.value = true
})
function submit() {
  if (!draft.value.trim() || invalid.value || sending.value || !online.value) return
  following.value = true
  latest()
  input.value?.focus()
  void send()
}
</script>

<template>
  <main v-if="!active" class="entrance">
    <div class="landing">
      <div class="brand row">
        <img src="/ghostlight.svg" alt="" width="40" height="40" />Ghostlight
      </div>
      <section>
        <p class="eyebrow row"><Radio aria-hidden="true" /> Live IRC demo</p>
        <h1>Step onto<br /><span>#stage.</span></h1>
        <p class="intro">
          Join a public channel with other guests. We’ll give you a temporary nickname and a live
          EPIC5 session.
        </p>
        <div class="consent" id="terms">
          <p>
            Joining shares your IP address with this demo’s IRC server. Everyone in #stage can read
            your messages.
          </p>
          <p>
            Your session ends if you leave, your IP address changes, or all demo tabs stay closed
            for 30 seconds.
          </p>
        </div>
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
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <p v-if="notice" class="note" role="status">{{ notice }}</p>
      </section>
    </div>
  </main>
  <main v-else class="room" @keydown.esc="showMembers = false">
    <header class="row">
      <div class="brand row">
        <img src="/ghostlight.svg" alt="" width="34" height="34" />
        <span>Ghostlight</span>
      </div>
      <h1>#stage</h1>
      <span class="live row" :class="{ ready: online }" role="status">{{ status }}</span>
      <button
        class="quiet roster-toggle"
        aria-controls="members"
        :aria-expanded="showMembers"
        :aria-label="'People in #stage, ' + (state?.members.length ?? 0)"
        @click="showMembers = !showMembers"
      >
        <Users aria-hidden="true" />{{ state?.members.length ?? 0 }}
      </button>
      <button
        class="quiet leave"
        :disabled="!!busy"
        title="Leave #stage in all tabs"
        @click="leave"
      >
        <LogOut aria-hidden="true" />Leave
      </button>
    </header>
    <aside id="members" :class="{ open: showMembers }" aria-label="People in #stage">
      <h2 class="row">
        <Users aria-hidden="true" />In #stage <span>{{ state?.members.length ?? 0 }}</span>
      </h2>
      <ul tabindex="0" aria-label="Members">
        <li v-for="name in state?.members" :key="name" :class="color(name)">
          <bdi>{{ name }}</bdi><small v-if="name === state?.nick">you</small>
        </li>
      </ul>
    </aside>
    <section class="conversation" aria-label="Chat">
      <div class="feed">
        <div
          class="log"
          ref="transcript"
          role="log"
          aria-label="Messages in #stage"
          tabindex="0"
          @scroll.passive="scrolled"
        >
          <div class="welcome">
            <h2>Welcome to #stage</h2>
            <p v-if="state?.nick">
              You’re <bdi class="self">{{ state.nick }}</bdi>. This channel is public.
            </p>
            <p v-else>Connecting to IRC…</p>
          </div>
          <div
            v-for="item in state?.messages"
            :key="item.id"
            class="line"
            :class="{ action: item.action }"
          >
            <time :datetime="new Date(item.at).toISOString()">{{ clock.format(item.at) }}</time>
            <p>
              <bdi class="nick" :class="color(item.nick)"
                >{{ item.action ? '* ' : '' }}{{ item.nick }}</bdi
              >
              <bdi>{{ item.text }}</bdi>
            </p>
          </div>
        </div>
        <button v-if="!following" class="button jump" @click="latest">
          <ArrowDown aria-hidden="true" />Latest messages
        </button>
      </div>
      <form @submit.prevent="submit">
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <div class="composer row">
          <input
            class="control"
            ref="input"
            v-model="draft"
            autocomplete="off"
            aria-label="Message #stage"
            aria-describedby="hint"
            :aria-invalid="!!invalid"
            placeholder="Message #stage"
          />
          <button
            class="button primary"
            aria-label="Send message"
            :disabled="!online || sending || !draft.trim() || !!invalid"
          >
            <Send aria-hidden="true" />
          </button>
        </div>
        <div id="hint" class="small row" :class="{ invalid }">
          <span v-if="invalid" role="status">{{ invalid }}</span>
          <span v-else>Plain text or <code>/me waves</code></span>
          <span>{{ bytes }} / 400 bytes</span>
        </div>
      </form>
    </section>
  </main>
</template>
