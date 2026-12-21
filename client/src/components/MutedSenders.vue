<script setup lang="ts">
import { BellOff, Plus } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { validNick, type Network } from '../../../contract.ts'
import { nickMuted } from '../preferences.ts'

const props = defineProps<{
  networks: Network[]
  initial?: string
  mutedNicks: Record<string, string[]>
}>()
const emit = defineEmits<{ mute: [networkId: string, nick: string, muted: boolean] }>()
const selected = ref(props.initial ?? props.networks[0]?.id ?? '')
const nick = ref('')
const list = computed(() => props.mutedNicks[selected.value] ?? [])
const count = computed(() =>
  Object.values(props.mutedNicks).reduce((n, names) => n + names.length, 0),
)
const issue = computed(() => {
  if (list.value.length >= 128) return 'This network already has 128 muted senders.'
  if (!nick.value) return ''
  if (!validNick(nick.value)) return 'Enter one IRC nickname, up to 30 characters.'
  if (nickMuted(list.value, nick.value)) return 'Already muted on this network.'
  return ''
})
watch(
  () => props.networks,
  (items) => {
    if (!items.some((item) => item.id === selected.value)) selected.value = items[0]?.id ?? ''
  },
)
watch(selected, () => {
  nick.value = ''
})
function add() {
  if (!selected.value || !nick.value || issue.value) return
  emit('mute', selected.value, nick.value, true)
  nick.value = ''
}
</script>

<template>
  <details>
    <summary>
      <BellOff /> Muted senders <span v-if="count" class="small">{{ count }}</span>
    </summary>
    <div class="stack">
      <p class="small">
        Mute alerts, highlights and unread badges for new messages from a nickname on one network.
        Messages stay in chat and search. Mutes sync across devices.
      </p>
      <label class="field">
        <span>Network</span>
        <select v-model="selected">
          <option v-for="item in networks" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </label>
      <form @submit.prevent="add">
        <div class="row add">
          <label class="field grow">
            <span>Nickname to mute</span>
            <input
              v-model.trim="nick"
              placeholder="e.g. ChanServ"
              maxlength="30"
              required
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
            />
          </label>
          <button type="submit" class="button" :disabled="!nick || !!issue"><Plus /> Mute</button>
        </div>
        <p v-if="issue" class="small" role="status">{{ issue }}</p>
      </form>
      <ul v-if="list.length" aria-label="Muted on this network">
        <li class="row" v-for="name in list" :key="name">
          <bdi class="grow truncate">{{ name }}</bdi>
          <button
            type="button"
            class="quiet"
            :aria-label="'Unmute ' + name"
            @click="emit('mute', selected, name, false)"
          >
            Unmute
          </button>
        </li>
      </ul>
    </div>
  </details>
</template>

<style scoped>
.stack {
  gap: 12px;
}
.add {
  align-items: end;
}
.add .button {
  min-height: 42px;
}
form p {
  margin-top: 6px;
}
ul {
  padding: 0;
  margin: 0;
}
li {
  border-top: 1px solid var(--line);
  font-size: 15px;
  padding: 4px 0;
}
li button {
  color: var(--mint);
}
</style>
