<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, Dices, Radio, ShieldCheck, Shuffle } from '@lucide/vue'
import { defaultServerIdentity, validNick, type Session } from '../../../contract.ts'
import { signoffs } from '../../../signoffs.ts'
import { post, errorText } from '../api.ts'
import { ownerPage } from '../routes.ts'
import { useStage } from '../useStage.ts'
import Account from './Account.vue'

const emit = defineEmits<{ session: [value: Session] }>()
const hosted = useStage()
const identity = computed(() => hosted.value?.serverIdentity ?? defaultServerIdentity)
const channel = computed(() => identity.value.channel)
const stage = computed(() => channel.value === defaultServerIdentity.channel)
const canSignIn = computed(() => ownerPage || hosted.value?.enabled || hosted.value?.ownerLogin)
const params = new URLSearchParams(location.search)
const account = ref<'login' | 'signup' | undefined>(
  ownerPage
    ? 'login'
    : hosted.value?.signup && params.get('signup') === '1'
      ? 'signup'
      : params.get('signin') === '1'
        ? 'login'
        : undefined,
)
const busy = ref(false)
const error = ref('')
const nick = ref('')
const first = ['Velvet', 'Moonlit', 'Lucky', 'Midnight', 'Pocket', 'Quiet', 'Silver', 'Dusty']
const last = ['Echo', 'Comet', 'Moth', 'Sparrow', 'Owl', 'Phantom', 'Cricket', 'Lynx']
function roll() {
  const pick = (values: string[]) => values[Math.floor(Math.random() * values.length)]!
  const next = pick(first) + pick(last)
  nick.value = next === nick.value ? next + 'Encore' : next
  error.value = ''
}
async function join() {
  if (busy.value) return
  if (nick.value && !validNick(nick.value)) {
    error.value = 'Try a nickname without spaces, starting with a letter and up to 30 characters.'
    return
  }
  busy.value = true
  error.value = ''
  try {
    emit('session', await post('guest', { nick: nick.value || undefined }))
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}

const selected = ref(0)
const farewell = ref(0)
const examples = computed(() => [
  ['nick', 'VelvetEcho', 'Change your nickname without leaving the conversation.'],
  ['join', '#backstage', 'Join another channel or create it if it doesn’t exist yet.'],
  [
    'me',
    'takes a bow',
    'Send an action. People in the room will see your nickname followed by “takes a bow”.',
  ],
  ['whois', 'VelvetEcho', 'Look up a nickname. The reply appears in your current chat.'],
  [
    'quit',
    signoffs[farewell.value],
    'Disconnect with a parting line. Leave off the message for a surprise.',
  ],
])
const example = computed(() => examples.value[selected.value]!)
</script>

<template>
  <div class="entrance">
    <a class="skip" href="#main">Skip to content</a>
    <div class="opening">
      <header class="wrap">
        <a class="brand" :href="hosted?.website ? '/' : undefined"
          ><img src="/ghostlight.svg" width="44" height="44" alt="" />Ghostlight</a
        >
        <nav v-if="hosted?.website || canSignIn" aria-label="Main">
          <template v-if="hosted?.website">
            <a href="/#tour">Tour</a>
            <a href="/#features">Features</a>
            <a href="/guides.html">Guides</a>
            <a class="github" href="https://github.com/wjrus/ghostlight" aria-label="GitHub">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="none">
                <path
                  d="M12 1C5.9 1 1 6 1 12.1c0 4.9 3.1 9 7.5 10.5.55.1.75-.24.75-.54v-2.08c-3.05.67-3.7-1.3-3.7-1.3-.5-1.28-1.22-1.62-1.22-1.62-1-.7.08-.68.08-.68 1.1.08 1.68 1.15 1.68 1.15.98 1.7 2.57 1.2 3.2.92.1-.72.39-1.2.7-1.48-2.44-.28-5-1.23-5-5.49 0-1.2.43-2.2 1.13-2.98-.1-.28-.49-1.41.11-2.94 0 0 .92-.3 3.03 1.14 1.75-.5 3.74-.5 5.5 0 2.1-1.44 3.02-1.14 3.02-1.14.6 1.53.22 2.66.11 2.94.71.78 1.14 1.78 1.14 2.98 0 4.27-2.58 5.2-5.03 5.48.4.35.75 1.02.75 2.06v3.04c0 .3.2.65.76.54A11.1 11.1 0 0 0 23 12.1C23 6 18.08 1 12 1Z"
                />
              </svg>
              <span>GitHub</span>
            </a>
          </template>
          <button
            v-if="canSignIn"
            type="button"
            class="sign-in"
            :disabled="busy"
            @click="account = 'login'"
          >
            Sign in
          </button>
        </nav>
      </header>
    </div>
    <main id="main">
      <section class="hero" aria-labelledby="headline">
        <div class="stage" aria-hidden="true"></div>
        <div class="wrap">
          <p class="eyebrow"><Radio aria-hidden="true" /> {{ identity.networkName }} IRC</p>
          <template v-if="ownerPage">
            <h1 id="headline">Welcome<br /><em>back.</em></h1>
            <p class="intro">Sign in to manage this server and open your private IRC networks.</p>
            <div class="actions">
              <button type="button" class="cta primary" @click="account = 'login'">
                Sign in <ArrowRight aria-hidden="true" />
              </button>
              <a class="cta" href="/chat">Public chat</a>
            </div>
          </template>
          <template v-else-if="!hosted?.enabled">
            <h1 id="headline">{{ stage ? 'Stage' : 'Chat' }} is<br /><em>closed.</em></h1>
            <p class="intro">
              The host has turned off public IRC. You can join again when the server reopens.
            </p>
            <div class="actions">
              <a class="cta primary" href="/chat">Check again</a>
              <a v-if="hosted?.website" class="cta" href="/"
                >Back to Ghostlight <ArrowRight aria-hidden="true"
              /></a>
            </div>
          </template>
          <template v-else>
            <h1 id="headline" :class="{ long: channel.length > 12 }">
              {{ stage ? 'Step onto' : 'Join' }}<br /><em>{{ stage ? channel + '.' : channel }}</em>
            </h1>
            <p v-if="identity.welcome" class="intro welcome">{{ identity.welcome }}</p>
            <p class="intro">
              Join as a guest. Pick a nickname or roll the dice.
              <template v-if="hosted.signup"
                ><button
                  class="register"
                  type="button"
                  :disabled="busy"
                  @click="account = 'signup'"
                >
                  Sign up
                </button>
                to stay connected between visits.</template
              >
              <template v-else
                >New signups are paused. Existing members can still sign in.</template
              >
            </p>
            <form @submit.prevent="join">
              <div class="actions">
                <div class="nickname">
                  <input
                    v-model.trim="nick"
                    aria-label="Guest nickname"
                    placeholder="Nickname (optional)"
                    autocomplete="off"
                    maxlength="30"
                    autocapitalize="none"
                    spellcheck="false"
                    :disabled="busy"
                    @input="error = ''"
                  />
                  <button
                    type="button"
                    aria-label="Suggest a nickname"
                    title="Suggest a nickname"
                    :disabled="busy"
                    @click="roll"
                  >
                    <Dices aria-hidden="true" />
                  </button>
                </div>
                <button class="cta primary" :disabled="busy" aria-describedby="terms">
                  {{ busy ? 'Joining…' : 'Join ' + channel }} <ArrowRight aria-hidden="true" />
                </button>
              </div>
              <p v-if="error" class="alert" role="alert">{{ error }}</p>
              <div class="terms" id="terms">
                <ShieldCheck aria-hidden="true" />
                <p>
                  This channel is public.
                  <template v-if="hosted.friends">
                    Joining shares your IP address with this server and other servers on the linked
                    IRC network.
                  </template>
                  <template v-else>Joining shares your IP address with the IRC server.</template>
                  Guest sessions end 30 seconds after the last tab closes.
                  <a v-if="hosted.website" href="/#questions">Learn more</a>
                </p>
              </div>
            </form>
          </template>
        </div>
      </section>
      <section class="guide wrap" aria-labelledby="guide-heading">
        <div>
          <h2 id="guide-heading">A few IRC commands</h2>
          <div class="commands" role="group" aria-label="Command examples">
            <button
              v-for="([name], index) in examples"
              :key="name"
              type="button"
              :aria-pressed="index === selected"
              @click="selected = index"
            >
              /{{ name }}
            </button>
          </div>
        </div>
        <div class="sample" aria-live="polite" aria-atomic="true">
          <div class="line">
            <code
              ><span>/{{ example[0] }}</span> {{ example[1] }}</code
            >
            <button
              v-if="example[0] === 'quit'"
              type="button"
              title="Another signoff"
              aria-label="Another signoff"
              @click="farewell = (farewell + 1) % signoffs.length"
            >
              <Shuffle aria-hidden="true" />
            </button>
          </div>
          <p>{{ example[2] }}</p>
        </div>
      </section>
    </main>
    <footer v-if="hosted?.website" class="wrap">
      <div>
        <a class="brand" href="/"
          ><img src="/ghostlight.svg" width="34" height="34" alt="" />Ghostlight</a
        >
        <p>A ghost light is the lamp left burning on an empty stage.</p>
      </div>
      <nav aria-label="More resources">
        <a href="/#questions">Questions</a>
        <a href="/guides.html#install">Install Ghostlight</a>
        <a href="https://www.epicsol.org/">EPIC</a>
        <a href="https://github.com/wjrus/ghostlight">GitHub</a>
      </nav>
    </footer>
    <Account
      v-if="canSignIn && account"
      :mode="account"
      :nick="nick"
      @session="emit('session', $event)"
      @close="account = undefined"
    />
  </div>
</template>

<style scoped src="../../../site/brand.css"></style>
<style scoped>
:global(html:has(.entrance)) {
  font-size: 100%;
  background: #0e0f17;
}
.entrance {
  --amber: #ffbf61;
  --night: #0e0f17;
  --paper: #fcf8ef;
  --muted: #bdc0cf;
  --ink: var(--paper);
  --mint: var(--amber);
  --accent-hover: #ffcf85;
  --mint-dark: #211609;
  --panel: #191a24;
  --input: #10111a;
  --edge: #454755;
  --line: #303441;
  --text: #e0dee2;
  -webkit-font-smoothing: auto;
  overflow-wrap: anywhere;
  min-height: 100dvh;
  color: var(--paper);
  background: var(--night);
  line-height: normal;
}
a {
  color: inherit;
  text-decoration: none;
}
img {
  display: block;
  height: auto;
}
header nav:has(> .sign-in:only-child) {
  width: auto;
}
:focus-visible {
  outline: 3px solid #7ff1d5;
  outline-offset: 4px;
}
form {
  max-width: min(32rem, 52%);
}
.hero h1.long {
  font-size: clamp(2rem, 4.5vw, 4rem);
  max-width: min(32rem, 100%);
}
.welcome {
  margin-bottom: 0.75rem;
  color: var(--paper);
}
form .cta {
  max-width: 100%;
  min-width: 0;
  white-space: normal;
}
.nickname {
  display: flex;
  align-items: center;
  background: #14151fea;
  border: 1px solid #848190;
  border-radius: 0.63rem;
  flex: 1 1 15rem;
  min-width: 0;
}
.nickname:focus-within {
  border-color: var(--amber);
}
.nickname input {
  width: 100%;
  padding: 0.9rem 0 0.9rem 1rem;
  background: none;
  border: 0;
  border-radius: inherit;
  min-height: 3.125rem;
}
.nickname input::placeholder {
  color: var(--muted);
}
.nickname button,
.line button {
  display: grid;
  flex: none;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  color: var(--amber);
  border-radius: 0.46rem;
  margin-right: 0.22rem;
}
.nickname svg,
.cta svg {
  width: 1.31rem;
  height: 1.31rem;
}
.nickname button:hover,
.line button:hover,
.commands button:hover {
  background: #ffbf6114;
}
.terms {
  display: flex;
  gap: 0.58rem;
  line-height: 1.55;
  color: var(--muted);
  margin-top: 1.18rem;
  font-size: 0.935rem;
  text-wrap: pretty;
}
.terms svg {
  margin-top: 0.13rem;
}
.register {
  color: var(--amber);
  font-weight: 500;
}
.register:hover,
.terms a {
  text-decoration: underline;
  text-underline-offset: 0.18em;
}
.terms a:hover {
  color: var(--amber);
}
.alert {
  margin-top: 0.8rem;
}
.guide {
  position: relative;
  display: grid;
  grid-template-columns: 0.88fr 1.12fr;
  align-items: center;
  gap: 2rem;
  border-block: 1px solid var(--line);
  padding-block: 2.85rem;
}
h2 {
  font-size: clamp(1.6rem, 2.25vw, 2.15rem);
  letter-spacing: -0.04em;
  margin-bottom: 1rem;
}
.commands,
.line {
  display: flex;
  align-items: center;
}
.commands {
  gap: 0.5rem;
  flex-wrap: wrap;
}
.commands button {
  font: 0.96rem var(--mono);
  padding: 0.48rem 0.66rem;
  color: var(--muted);
  border: 1px solid #444652;
  border-radius: 0.46rem;
}
.commands button[aria-pressed='true'] {
  color: var(--amber);
  border-color: #ffbf6177;
  background: #ffbf6112;
}
.sample {
  min-width: 0;
}
.line {
  justify-content: space-between;
  min-height: 3.3rem;
  padding-left: 1.14rem;
  background: #171923;
  border: 1px solid #393b47;
  border-radius: 0.58rem;
}
.line code {
  padding: 0.7rem 0.85rem 0.7rem 0;
  line-height: 1.5;
}
.line span {
  color: var(--amber);
}
.sample p {
  color: var(--muted);
  line-height: 1.55;
  margin-top: 0.85rem;
}
@media (max-width: 65rem) {
  .guide {
    grid-template-columns: 1fr;
    gap: 1.4rem;
  }
  form {
    max-width: min(30rem, 61%);
  }
}
@media (max-width: 53rem) {
  .cta {
    padding-inline: 1rem;
  }
  .nickname {
    flex-basis: 13rem;
  }
}
@media (max-width: 43rem) {
  form {
    max-width: 29rem;
  }
  .nickname {
    flex-basis: 12.75rem;
  }
  .cta {
    flex: 1 0 auto;
  }
  .guide {
    padding-block: 2rem;
  }
  .commands {
    gap: 0.45rem;
  }
  .commands button {
    font-size: 0.875rem;
    padding: 0.52rem 0.45rem;
  }
}
</style>
