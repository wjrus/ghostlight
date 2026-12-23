<script setup lang="ts">
import { ArrowLeft, ArchiveRestore, ChevronRight, MessagesSquare, Server } from '@lucide/vue'
import { nextTick, ref, useId } from 'vue'
import type { Network } from '../../../contract.ts'
import GuideLink from './GuideLink.vue'
import NetworkProfiles from './NetworkProfiles.vue'

defineProps<{ networks: Network[]; hosting?: boolean; paused: boolean }>()
const emit = defineEmits<{ saved: [network: Network]; manage: []; restore: [] }>()
const choices = [
  {
    id: 'join',
    name: 'Join an IRC network',
    description: 'Use a server address and nickname to join existing channels.',
    icon: MessagesSquare,
  },
  {
    id: 'host',
    name: 'Host a community',
    description: 'Run your own IRC server and invite people to chat in their browsers.',
    icon: Server,
  },
  {
    id: 'restore',
    name: 'Restore a backup',
    description: 'Import your networks and settings from an encrypted backup.',
    icon: ArchiveRestore,
  },
] as const
const prefix = useId()
const step = ref<'join' | 'host'>()
const heading = ref<HTMLHeadingElement>()
async function choose(id?: (typeof choices)[number]['id']) {
  if (id === 'restore') return emit('restore')
  step.value = id
  await nextTick()
  heading.value?.focus()
}
</script>

<template>
  <button v-if="step" class="quiet back" type="button" @click="choose()">
    <ArrowLeft aria-hidden="true" /> Back to options
  </button>
  <h1 ref="heading" tabindex="-1">
    {{
      step === 'join'
        ? 'Join an IRC network'
        : step === 'host'
          ? 'Host a community'
          : 'Welcome to Ghostlight'
    }}
  </h1>
  <template v-if="!step">
    <p class="lead">What would you like to do first?</p>
    <div class="choices">
      <div v-for="{ id, name, description, icon } in choices" :key="id" class="choice">
        <component :is="icon" aria-hidden="true" />
        <div>
          <button type="button" :aria-describedby="prefix + id" @click="choose(id)">
            {{ name }}
          </button>
          <p :id="prefix + id" class="note">{{ description }}</p>
        </div>
        <ChevronRight aria-hidden="true" />
      </div>
      <GuideLink topic="first-run">Which option should I choose?</GuideLink>
    </div>
  </template>
  <template v-else-if="step === 'host' && !hosting">
    <p class="lead">
      This installation runs your private IRC client. To welcome guests, add the optional community
      services in Docker.
    </p>
    <ol>
      <li>Set <code>HOSTING=1</code> in the owner's <code>.env</code> file.</li>
      <li>
        Follow the guide to update the owner services and start the public gateway and IRC server.
      </li>
      <li>
        Sign back in and choose <strong>Host a community</strong> to enable Local IRC and join
        <strong>#stage</strong>.
      </li>
    </ol>
    <p class="note">Updating the owner services reconnects any active networks.</p>
    <GuideLink topic="host">Set up community hosting</GuideLink>
  </template>
  <template v-else>
    <p v-if="step === 'join'" class="lead">
      Ghostlight stays online when you close this tab.
      <GuideLink topic="join">Find your server details</GuideLink>
    </p>
    <NetworkProfiles
      :key="step"
      initial
      :networks="networks"
      :hosting="step === 'host'"
      :paused="paused"
      @saved="emit('saved', $event)"
      @manage="emit('manage')"
    />
  </template>
</template>

<style scoped>
h1 {
  margin-bottom: 6px;
}
.lead {
  color: var(--subtle);
  margin-bottom: 14px;
}
.lead a {
  display: inline-block;
}
.back {
  margin: -6px 0 8px -9px;
}
.choices {
  display: grid;
  gap: 12px;
}
.choice {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 12px;
  align-items: center;
  text-align: left;
  padding: 14px;
  border-radius: var(--round);
  border: 1px solid var(--edge);
  background: var(--raised);
}
.choice:hover,
.choice:focus-within {
  background: var(--hover);
  border-color: var(--mint);
}
.choices svg:first-child {
  color: var(--mint);
  width: 22px;
  height: 22px;
}
.choices svg:last-child {
  color: var(--subtle);
}
.choice button {
  color: var(--ink);
  font-size: 16px;
  font-weight: 600;
  text-align: left;
}
.choice button::after {
  content: '';
  position: absolute;
  inset: 0;
}
.choices .note {
  margin-top: 3px;
  margin-bottom: 0;
}
ol {
  padding-left: 1.4em;
  margin-bottom: 16px;
}
li + li {
  margin-top: 9px;
}
.lead ~ p.note {
  margin-bottom: 12px;
}
</style>
