<script setup lang="ts">
import { computed } from 'vue'
import { whoisChannels, whoisFields } from '../whois.ts'
import Formatted from './Formatted.vue'

const props = defineProps<{ nick: string; text: string }>()
const emit = defineEmits<{ channel: [name: string] }>()
const fields = computed(() => whoisFields(props.nick, props.text))
</script>

<template>
  <dl v-if="fields.length">
    <template v-for="{ label, value } in fields" :key="label">
      <dt>{{ label }}</dt>
      <dd v-if="label === 'Channels'" class="channels">
        <template v-for="({ token, channel }, i) in whoisChannels(value)" :key="i">
          <button
            v-if="channel"
            type="button"
            :title="'Open ' + channel"
            @click="emit('channel', channel)"
          >
            {{ token }}
          </button>
          <bdi v-else>{{ token }}</bdi>
        </template>
      </dd>
      <dd v-else><Formatted :text="value" @channel="emit('channel', $event)" /></dd>
    </template>
  </dl>
  <div v-else><Formatted :text="text" @channel="emit('channel', $event)" /></div>
</template>

<style scoped>
dl {
  display: grid;
  grid-template-columns: min(11ch, 36%) minmax(0, 1fr);
  line-height: max(24px, 1.5em);
}
dt {
  padding-right: 1.3ch;
  color: var(--mint);
  text-align: right;
}
dd {
  padding-left: 1.3ch;
  border-left: 1px solid var(--edge);
  color: var(--text);
}
.channels {
  display: flex;
  flex-wrap: wrap;
  column-gap: 1ch;
}
.channels button {
  min-height: 24px;
  min-width: min(24px, 100%);
  color: var(--blue);
  overflow-wrap: anywhere;
  text-decoration: underline;
  text-underline-offset: 2px;
  text-align: start;
}
.channels button:hover {
  text-decoration-thickness: 2px;
}
</style>
