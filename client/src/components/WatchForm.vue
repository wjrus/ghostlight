<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Network, Watch, SavedSearch } from '../../../contract.ts'
import type { Address } from '../chat.ts'
import { channelEvent, searchIssue, watchIssue, watchKinds } from '../watch-ui.ts'
import type { WatchSource, WatchView } from '../useWatches.ts'

const props = defineProps<{
  source: WatchSource
  networks: Network[]
  active?: Address
  search?: WatchView['search']
}>()
const emit = defineEmits<{ saved: [search?: SavedSearch]; cancel: [] }>()
const name = ref('')
const value = ref('')
const query = ref(props.search?.query ?? '')
const kind = ref<Watch['kind']>('speaker')
const networkId = ref(
  props.search ? (props.search.networkId ?? '') : (props.active?.networkId ?? ''),
)
const target = ref(
  !props.search && props.active?.target !== '*' ? (props.active?.target ?? '') : '',
)
const once = ref(true)
const hours = ref(24)
const channel = computed(() => channelEvent(kind.value))
const owner = computed(() => props.networks.find((item) => item.id === networkId.value))
const chats = computed(
  () =>
    owner.value?.chats.filter((chat) =>
      channel.value ? chat.kind === 'channel' : chat.kind !== 'server',
    ) ?? [],
)
const needsValue = computed(() => kind.value !== 'op' && kind.value !== 'topic')
const phrase = computed(() => kind.value === 'phrase')
const searchInput = computed(() => ({
  name: name.value.trim(),
  query: query.value.trim(),
  networkId: networkId.value || undefined,
}))
const watchInput = computed(() => ({
  kind: kind.value,
  value: needsValue.value ? value.value.trim() : '',
  networkId: networkId.value || undefined,
  target: target.value || undefined,
  once: once.value,
  expiresAt: 0,
}))
watch(channel, (required) => {
  if (required && !chats.value.some((row) => row.target === target.value)) target.value = ''
})
watch(phrase, () => {
  value.value = ''
})
const issue = computed(() => {
  if (networkId.value && !owner.value) return 'Choose an available network.'
  if (props.search) return searchIssue(searchInput.value, props.source.data.searches)
  if (target.value && !chats.value.some((room) => room.target === target.value))
    return 'Choose an available chat.'
  return watchIssue(watchInput.value)
})
async function submit() {
  if (props.source.saving || issue.value) return
  if (props.search) {
    const search = searchInput.value
    const data = await props.source.change({ search })
    if (data)
      emit(
        'saved',
        data.searches.find((item) => item.name === search.name),
      )
  } else {
    const expiresAt = hours.value ? Date.now() + hours.value * 3600000 : 0
    if (await props.source.change({ watch: { ...watchInput.value, expiresAt } })) emit('saved')
  }
}
</script>
<template>
  <form class="stack" autocomplete="off" @submit.prevent="submit">
    <h3>{{ search ? 'Save a search' : 'New watch' }}</h3>
    <template v-if="search">
      <label class="field"
        ><span>Search name</span
        ><input v-model="name" maxlength="64" placeholder="Release news" autofocus required
      /></label>
      <label class="field"
        ><span>Search query</span
        ><input v-model="query" maxlength="256" placeholder="release from:bob" required
      /></label>
      <p class="small">
        Open the search from the sidebar to follow matches live across chats. Search filters work
        here too.
      </p>
    </template>
    <template v-else>
      <label class="field"
        ><span>Watch for</span>
        <select v-model="kind">
          <option v-for="(label, event) of watchKinds" :key="event" :value="event">
            {{ label }}
          </option>
        </select>
      </label>
      <label v-if="needsValue" class="field"
        ><span>{{ phrase ? 'Phrase' : 'Nickname' }}</span>
        <input
          v-model="value"
          :maxlength="phrase ? 128 : 30"
          :placeholder="phrase ? 'Release ready' : 'bob'"
          autocapitalize="none"
          spellcheck="false"
          required
        />
      </label>
    </template>
    <div class="scope">
      <label class="field"
        ><span>Network</span>
        <select v-model="networkId" @change="target = ''">
          <option value="" :disabled="channel">
            {{ channel ? 'Choose a network' : 'All networks' }}
          </option>
          <option v-for="network in networks" :key="network.id" :value="network.id">
            {{ network.name }}
          </option>
        </select>
      </label>
      <label v-if="!search && networkId" class="field"
        ><span>{{ channel ? 'Channel' : 'Chat' }}</span>
        <select v-model="target">
          <option value="" :disabled="channel">
            {{ channel ? 'Choose a channel' : 'All chats' }}
          </option>
          <option v-for="room in chats" :key="room.target" :value="room.target">
            {{ room.target }}
          </option>
        </select>
      </label>
    </div>
    <template v-if="!search">
      <label class="field"
        ><span>Expires</span>
        <select v-model="hours">
          <option :value="1">In one hour</option>
          <option :value="24">In one day</option>
          <option :value="168">In one week</option>
          <option :value="720">In 30 days</option>
          <option :value="0">Never</option>
        </select>
      </label>
      <label class="check"
        ><input type="checkbox" v-model="once" />Stop after the first match</label
      >
      <p class="small">
        Watches run while Ghostlight is connected, even with your browser closed. Review matches
        under Alerts.
      </p>
    </template>
    <p class="alert" v-if="issue && (search ? name && query : value || channel)" role="alert">
      {{ issue }}
    </p>
    <div class="actions">
      <button type="button" class="quiet" @click="emit('cancel')" :disabled="source.saving">
        Cancel
      </button>
      <button type="submit" class="button primary" :disabled="!!issue || source.saving">
        {{ search ? 'Save search' : 'Create watch' }}
      </button>
    </div>
  </form>
</template>
<style scoped>
.scope {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.scope label {
  flex: 1 0 150px;
}
h3 {
  font-size: 16px;
}
</style>
