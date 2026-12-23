<script setup lang="ts">
import { ref } from 'vue'
import { ArrowRight, Radio } from '@lucide/vue'
import type { Session } from '../../../contract.ts'
import { post, errorText } from '../api.ts'
import { useStage } from '../useStage.ts'
import Account from './Account.vue'

const emit = defineEmits<{ session: [value: Session] }>()
const hosted = useStage()
const signin = ref(new URLSearchParams(location.search).get('signin') === '1')
const busy = ref(false)
const error = ref('')

async function join() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    emit('session', await post('guest'))
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="entrance">
    <div class="landing">
      <div class="brand row">
        <img src="/ghostlight.svg" alt="" width="40" height="40" />Ghostlight
      </div>
      <section v-if="!hosted?.enabled">
        <p class="eyebrow row"><Radio aria-hidden="true" /> Public IRC</p>
        <h1>Stage is<br /><span>closed.</span></h1>
        <p class="intro">
          The host has turned off public IRC. You can join again when the server reopens.
        </p>
        <a class="button join" href="https://ghostlight.chat/" rel="noreferrer"
          >Visit Ghostlight <ArrowRight aria-hidden="true"
        /></a>
      </section>
      <section v-else>
        <p class="eyebrow row"><Radio aria-hidden="true" /> Live IRC</p>
        <h1>Step onto<br /><span>#stage.</span></h1>
        <p class="intro">
          Join as a guest with a temporary nickname.
          <template v-if="hosted.signup">
            Sign up from chat to keep your rooms and recent messages.</template
          >
          <template v-else>
            New signups are paused. Already have an account? Sign in below.</template
          >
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
            :disabled="busy"
            aria-describedby="terms"
            @click="join"
          >
            {{ busy ? 'Joining…' : 'Join #stage' }}
            <ArrowRight aria-hidden="true" />
          </button>
          <button class="button join" :disabled="busy" @click="signin = true">Sign in</button>
        </div>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
      </section>
    </div>
  </main>
  <Account
    v-if="hosted?.enabled && signin"
    mode="login"
    @session="emit('session', $event)"
    @close="signin = false"
  />
</template>

<style scoped>
.brand {
  font-size: 1.7rem;
  font-weight: 650;
  letter-spacing: -0.045em;
  color: var(--paper);
}
.entrance {
  --amber: #ffbf61;
  --night: #0e0f17;
  --paper: #fcf8ef;
  --mint: var(--amber);
  --accent-hover: #ffcf85;
  --mint-dark: #211609;
  min-height: 100dvh;
  display: grid;
  background:
    linear-gradient(90deg, var(--night) 8%, #0e0f17ea 30%, transparent 65%),
    url('/stage.webp') no-repeat left calc(50% + min(15vw, 14rem)) center /
      clamp(60rem, 85vw, 86rem) var(--night);
}
.landing {
  width: min(84%, 73rem);
  margin-inline: auto;
  padding: max(2rem, env(safe-area-inset-top)) 0 var(--bottom);
  display: grid;
  grid-template-rows: auto 1fr;
}
.landing section {
  align-self: center;
  max-width: min(30rem, 48%);
  padding-block: 3.5rem;
  text-wrap: pretty;
}
.landing .eyebrow {
  color: var(--amber);
  font-size: 0.95rem;
}
.landing h1 {
  font-size: clamp(4.1rem, 7vw, 6.25rem);
  color: var(--paper);
  line-height: 1.03;
  letter-spacing: -0.05em;
  margin: 1.1rem 0 1.5rem;
}
.landing h1 span {
  color: var(--amber);
}
.intro {
  font-size: clamp(1.15rem, 1.5vw, 1.35rem);
  color: #d2d5de;
}
.consent {
  color: #bdc0cf;
  line-height: 1.55;
  margin-block: 1.45rem;
}
.consent p + p {
  margin-top: 0.6rem;
}
.join {
  font-size: 1.11rem;
  padding: 0.87rem 1.55rem;
  min-height: 52px;
  gap: 1.15rem;
}
.entry-actions {
  flex-wrap: wrap;
}
.entry-actions + p {
  margin-top: 1rem;
}
.landing a.join {
  margin-top: 1.5rem;
  text-decoration: none;
}
@media (max-width: 800px) {
  .entrance {
    background:
      linear-gradient(90deg, #0e0f17c9, transparent 74%),
      linear-gradient(transparent 9rem, #0e0f1755 16rem, var(--night) 26rem),
      url('/stage.webp') no-repeat left calc(85% + 10.2rem) top -13.5rem / 52rem var(--night);
  }
  .landing {
    width: min(88%, 34rem);
    padding-top: max(1.3rem, env(safe-area-inset-top));
  }
  .landing section {
    max-width: none;
    padding-block: clamp(6rem, 19dvh, 12rem) 1.5rem;
  }
  .landing h1 {
    font-size: clamp(3rem, 13vw, 4.75rem);
    margin-block: 0.6rem 1rem;
  }
  .consent {
    margin-block: 1rem;
  }

  .entry-actions .join {
    padding: 10px 16px;
    min-height: 46px;
  }
}
@media (max-width: 365px) {
  .entry-actions .join {
    font-size: 1rem;
    padding: 10px 12px;
  }
}
</style>
