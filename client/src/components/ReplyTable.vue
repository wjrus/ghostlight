<script setup lang="ts">
import type { TableLine } from '../replies.ts'
import { colorClass } from '../lounge/helpers.ts'
import Formatted from './Formatted.vue'

defineProps<{ line: TableLine; heading?: boolean }>()
const emit = defineEmits<{ channel: [name: string] }>()
const headings = {
  who: ['Nick', 'Flags', 'User@host', 'Real name'],
  list: ['Channel', 'Users', 'Topic'],
  links: ['Server', 'Uplink', 'Hops', 'Description'],
}
</script>

<template>
  <div v-if="heading" class="columns labels" :class="line.type" aria-hidden="true">
    <span v-for="label in headings[line.type]" :key="label">{{ label }}</span>
  </div>
  <div v-if="line.type === 'who'" class="columns who">
    <bdi class="nick" :class="colorClass(line.nick)">{{ line.nick }}</bdi>
    <span class="number" :title="line.flags.startsWith('G') ? 'Away' : 'Here'">
      <span class="sr-only">{{ line.flags.startsWith('G') ? 'Away' : 'Here' }} </span>{{
        line.flags
      }}
    </span>
    <bdi class="address">{{ line.address }}</bdi>
    <span><Formatted :text="line.name" @channel="emit('channel', $event)" /></span>
  </div>
  <div v-else-if="line.type === 'links'" class="columns links">
    <bdi class="server">{{ line.server }}</bdi>
    <bdi class="address"><span class="sr-only prefix">via </span>{{ line.uplink }}</bdi>
    <span class="number"
      >{{ line.hops
      }}<span class="sr-only unit"> {{ line.hops === '1' ? ' hop' : ' hops' }}</span></span
    >
    <span><Formatted :text="line.description" @channel="emit('channel', $event)" /></span>
  </div>
  <div v-else-if="line.channel" class="columns list">
    <span v-if="line.channel.name === 'Prv'">Private</span>
    <button
      v-else
      type="button"
      :title="'Open ' + line.channel.name"
      @click="emit('channel', line.channel.name)"
    >
      {{ line.channel.name }}
    </button>
    <span class="number"
      >{{ line.channel.users
      }}<span class="sr-only unit"> {{ line.channel.users === 1 ? ' user' : ' users' }}</span></span
    >
    <span><Formatted :text="line.channel.topic" @channel="emit('channel', $event)" /></span>
  </div>
  <strong v-else-if="line.truncated">Channel list truncated. Request a narrower match.</strong>
</template>

<style scoped>
.columns {
  display: grid;
  align-items: start;
  column-gap: 1.5ch;
  line-height: max(24px, 1.5em);
  color: var(--text);
}
.columns > * {
  min-width: 0;
}
.who {
  grid-template-columns: 16% 6ch 38% 1fr;
}
.list {
  grid-template-columns: 25% 7ch 1fr;
}
.links {
  grid-template-columns: 28% 28% 5ch 1fr;
}
.labels {
  color: var(--mint);
  border-bottom: 1px solid var(--edge);
  padding-bottom: 2px;
}
.nick,
.server {
  font-weight: bold;
}
.address {
  color: var(--output);
}
.number,
.who.labels :nth-child(2),
.list.labels :nth-child(2),
.links.labels :nth-child(3) {
  text-align: right;
}
.number {
  color: var(--mint);
}
.columns > :last-child {
  align-self: stretch;
  padding-left: 1.5ch;
  border-left: 1px solid var(--edge);
}
button {
  width: fit-content;
  min-height: 24px;
  max-width: 100%;
  color: var(--blue);
  overflow-wrap: anywhere;
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 2px;
}
button:hover {
  text-decoration-thickness: 2px;
}
@container transcript (max-width: 680px) {
  .columns {
    grid-template-columns: 1fr minmax(0, auto);
    line-height: 1.45;
    padding-block: 4px;
  }
  .labels:not(.list),
  .labels.list > :last-child {
    display: none;
  }
  .columns > :last-child,
  .address {
    grid-column: 1 / -1;
    border: 0;
    padding: 0;
  }
  .number {
    grid-area: 1 / 2;
  }
  .prefix,
  .unit {
    position: static;
    clip-path: none;
    margin: 0;
    white-space: normal;
  }
  .address {
    font-size: 0.94em;
  }
}
</style>
