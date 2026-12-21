<script setup lang="ts">
import { Check, Plus, Trash2 } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { Message, Network, SavedSearch, Watch, WatchAlert } from '../../../contract.ts'
import { errorText, get } from '../api.ts'
import { chatKey, type Address } from '../chat.ts'
import { useConfirm } from '../useConfirm.ts'
import { watchAddress, watchTitle } from '../watch-ui.ts'
import type { WatchSource, WatchView } from '../useWatches.ts'
import Modal from './Modal.vue'
import SavedChannel from './SavedChannel.vue'
import WatchForm from './WatchForm.vue'

const ask = useConfirm()
const props = defineProps<{
  source: WatchSource
  networks: Network[]
  active?: Address
  view?: WatchView
}>()
const emit = defineEmits<{ close: []; choose: [address: Address]; jump: [item: Message] }>()
const channel = ref<InstanceType<typeof SavedChannel>>()
defineExpose({ append: (item: Message) => channel.value?.append(item) })

const data = computed(() => props.source.data)
const names = computed(() => new Map(props.networks.map((item) => [item.id, item.name])))
const date = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const tabs = { alerts: 'Alerts', watches: 'Watches', searches: 'Searches' }
const tab = ref<keyof typeof tabs>(
  props.view?.searchId || props.view?.search
    ? 'searches'
    : props.view?.createWatch
      ? 'watches'
      : props.view?.alertId || data.value.alerts.length
        ? 'alerts'
        : 'watches',
)
const form = ref(props.view?.search || (props.view?.createWatch ? true : undefined))
const selected = ref(props.view?.searchId)
const search = computed(() => data.value.searches.find((item) => item.id === selected.value))
const problem = ref('')
const focusAlert = ref<HTMLElement>()
const requested = computed(() =>
  data.value.alerts.find((alert) => alert.id === props.view?.alertId),
)
const opening = ref<number>()
let lookup: AbortController | undefined

watch(
  () => !!requested.value,
  async (alert) => {
    if (!alert) return
    await nextTick()
    focusAlert.value?.querySelector<HTMLButtonElement>('.highlight button')?.focus()
  },
  { immediate: true },
)

function scope(item: { networkId?: string; target?: string }) {
  if (!item.networkId) return 'All networks'
  return [item.target, names.value.get(item.networkId) ?? 'Network unavailable']
    .filter(Boolean)
    .join(' · ')
}

function show(value: keyof typeof tabs) {
  lookup?.abort()
  tab.value = value
  selected.value = undefined
  form.value = undefined
  problem.value = ''
}
function saved(item?: SavedSearch) {
  form.value = undefined
  selected.value = item?.id
}

async function open(alert: WatchAlert) {
  lookup?.abort()
  const task = (lookup = new AbortController())
  opening.value = alert.id
  problem.value = ''
  try {
    const reply =
      alert.messageId &&
      (await get(
        'search',
        { ids: String(alert.messageId) },
        AbortSignal.any([task.signal, AbortSignal.timeout(15000)]),
      ))
    if (task.signal.aborted) return
    const address = watchAddress(props.networks, alert)
    if (!address) {
      problem.value = 'That conversation is closed.'
      return
    }
    const match =
      reply &&
      reply.messages.find((item) => item.id === alert.messageId && chatKey(item) === chatKey(alert))
    if (match) emit('jump', match)
    else emit('choose', address)
  } catch (error) {
    if (!task.signal.aborted) problem.value = errorText(error)
  } finally {
    if (lookup === task) {
      lookup = undefined
      opening.value = undefined
    }
  }
}

async function remove(item: Watch | SavedSearch) {
  const rule = 'kind' in item
  const approved = await ask({
    title: rule ? 'Stop watch?' : 'Remove saved search?',
    message: rule
      ? 'You’ll stop receiving alerts from this watch. Previous alerts will remain.'
      : 'This removes “' + item.name + '” from all devices.',
    action: rule ? 'Stop watch' : 'Remove search',
    danger: true,
  })
  const list = rule ? data.value.watches : data.value.searches
  if (!approved || !list.some((entry) => entry.id === item.id)) return
  await props.source.change(rule ? { removeWatch: item.id } : { removeSearch: item.id })
}

onBeforeUnmount(() => lookup?.abort())
</script>
<template>
  <Modal title="Watches and searches" :size="search ? 'large' : 'medium'" @close="emit('close')">
    <div class="stack">
      <div v-if="source.problem" class="alert row" role="alert">
        <span class="grow">{{ source.problem }}</span>
        <button class="quiet" type="button" @click="source.refresh()" :disabled="source.saving">
          Retry
        </button>
      </div>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
      <p v-if="source.loading" role="status" class="small">Loading…</p>
      <WatchForm
        v-else-if="form"
        :source="source"
        :networks="networks"
        :active="active"
        :search="form === true ? undefined : form"
        @cancel="form = undefined"
        @saved="saved"
      />
      <SavedChannel
        v-else-if="search"
        :key="search.id"
        ref="channel"
        :search="search"
        :networks="networks"
        :revision="source.revision"
        @jump="emit('jump', $event)"
        @back="show('searches')"
      />
      <template v-else>
        <div class="tabs" role="group" aria-label="Watch views">
          <button
            v-for="(label, key) of tabs"
            :key="key"
            type="button"
            :aria-pressed="tab === key"
            @click="show(key)"
          >
            {{ label }} <span>{{ data[key].length }}</span>
          </button>
        </div>
        <template v-if="tab === 'alerts'">
          <p v-if="view?.alertId && !requested" class="small" role="status">
            That alert is no longer available.
          </p>
          <p v-else-if="!data.alerts.length" class="small">
            No alerts. Add a watch to get notified when something happens.
          </p>
          <p v-else class="small">
            Open an alert to go to its conversation. Up to 100 recent alerts are kept.
          </p>
          <div ref="focusAlert">
            <div
              v-for="alert in data.alerts"
              :key="alert.id"
              class="item row"
              :class="{ highlight: alert.id === view?.alertId }"
            >
              <button
                type="button"
                class="grow detail"
                @click="open(alert)"
                :disabled="!!opening"
                :aria-busy="opening === alert.id"
              >
                <strong>{{ watchTitle(alert.watch) }}</strong>
                <span class="small">{{ scope(alert) }} · {{ date.format(alert.time) }}</span>
              </button>
              <button
                type="button"
                class="icon"
                title="Dismiss alert"
                aria-label="Dismiss alert"
                :disabled="source.saving"
                @click="source.change({ dismiss: alert.id })"
              >
                <Check />
              </button>
            </div>
          </div>
        </template>
        <template v-else-if="tab === 'watches'">
          <div class="row">
            <span class="small grow">Watch for nicknames, phrases or channel changes.</span>
            <button
              type="button"
              class="button primary"
              :disabled="source.saving || data.watches.length >= 32"
              @click="form = true"
            >
              <Plus /> New watch
            </button>
          </div>
          <p v-if="data.watches.length >= 32" class="small">Stop a watch to add another.</p>
          <div v-if="data.watches.length">
            <div class="item row" v-for="rule in data.watches" :key="rule.id">
              <div class="detail grow">
                <strong>{{ watchTitle(rule) }}</strong><span class="small"
                  >{{ scope(rule) }} · {{ rule.once ? 'Once' : 'Repeats' }} ·
                  {{ rule.expiresAt ? 'Until ' + date.format(rule.expiresAt) : 'No expiry' }}</span
                >
              </div>
              <button
                type="button"
                class="icon"
                title="Stop watch"
                aria-label="Stop watch"
                :disabled="source.saving"
                @click="remove(rule)"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="row">
            <span class="small grow">Follow live matches in a saved search.</span>
            <button
              type="button"
              class="button primary"
              :disabled="source.saving || data.searches.length >= 24"
              @click="form = { query: '' }"
            >
              <Plus /> New search
            </button>
          </div>
          <p v-if="data.searches.length >= 24" class="small">
            Remove a saved search to add another.
          </p>
          <div v-if="data.searches.length">
            <div class="item row" v-for="item in data.searches" :key="item.id">
              <button type="button" class="detail grow" @click="selected = item.id">
                <strong>{{ item.name }}</strong><span class="small"
                  >{{ scope(item) }} · {{ item.query }}</span
                >
              </button>
              <button
                type="button"
                class="icon"
                title="Remove saved search"
                aria-label="Remove saved search"
                :disabled="source.saving"
                @click="remove(item)"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        </template>
      </template>
    </div>
  </Modal>
</template>
<style scoped>
.tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--chat-bg);
  padding: 4px;
  border-radius: var(--round);
}
.tabs button {
  padding: 9px 0;
  font-weight: 600;
  font-size: 14px;
  border-radius: var(--round);
  color: var(--subtle);
}
.tabs button:hover,
.tabs [aria-pressed='true'] {
  color: var(--mint);
  background: var(--raised);
}
.tabs span {
  margin-left: 3px;
  font-size: 12px;
}
.item {
  padding-inline: 6px;
  border-top: 1px solid var(--line);
}
.detail {
  text-align: left;
  padding: 10px 4px;
  overflow-wrap: anywhere;
  min-width: 0;
}
.detail strong {
  display: block;
  color: var(--ink);
  font-size: 15px;
  margin-bottom: 3px;
}
button.detail:hover strong {
  color: var(--mint);
}
.highlight {
  background: var(--highlight);
}
@media (max-width: 410px) {
  .tabs button {
    font-size: 13px;
  }
  .tabs span {
    display: block;
    margin: 2px 0 0;
  }
}
</style>
