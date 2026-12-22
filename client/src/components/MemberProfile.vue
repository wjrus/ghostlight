<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { validNick, type Network, type Message } from '../../../contract.ts'
import { chatAt, fold, plainText, type Address } from '../chat.ts'
import { commonChannels, whoisLine } from '../profile.ts'
import { errorText, get } from '../api.ts'
import { sendInput } from '../send-input.ts'
import WhoisFields from './WhoisFields.vue'

const props = defineProps<{
  network: Network
  nick: string
  active?: Address
  connected: boolean
}>()
const emit = defineEmits<{
  choose: [value: Address]
  jump: [message: Message]
  channel: [name: string]
}>()
const shared = computed(() => commonChannels(props.network, props.nick))
const away = computed(() => shared.value.some((row) => row.member.away))
const problem = ref('')
const pending = ref(false)
const account = ref('')
const lines = ref<string[]>([])
const context = shallowRef<Address>()
let group: string | undefined
let timer: number | undefined
function reset() {
  clearTimeout(timer)
  context.value = undefined
  group = undefined
  pending.value = false
  problem.value = ''
  lines.value = []
  account.value = ''
}
watch([() => props.network.id, () => props.nick, () => props.network.connectedAt], reset)
onBeforeUnmount(reset)
async function lookup() {
  if (
    !props.connected ||
    pending.value ||
    !validNick(props.nick) ||
    props.network.status !== 'online'
  )
    return
  reset()
  const owner = props.network
  const chat = props.active?.networkId === owner.id && chatAt(owner, props.active.target)
  const address = (context.value = { networkId: owner.id, target: chat ? chat.target : '*' })
  pending.value = true
  timer = window.setTimeout(() => {
    pending.value = false
    if (!lines.value.length && !account.value)
      problem.value = 'No matching WHOIS display yet. Check the conversation in Ghostlight.'
  }, 20000)
  try {
    await sendInput(address, '//whois ' + props.nick, !!(chat && chat.history?.sensitive), {
      connectedAt: owner.connectedAt,
    })
  } catch (error) {
    if (context.value !== address) return
    clearTimeout(timer)
    pending.value = false
    problem.value = errorText(error)
  }
}
function append(message: Message) {
  if (!context.value || !pending.value || lines.value.length >= 64) return
  const row = whoisLine(props.nick, context.value, message, group)
  if (!row) return
  group = row.id
  if (row.account) account.value = row.account
  else if (!row.end || (!lines.value.length && !account.value)) lines.value.push(row.text)
  if (row.end) {
    clearTimeout(timer)
    pending.value = false
  }
}
defineExpose({ append })

const recent = shallowRef<Message[]>([])
const showRecent = ref(false)
const searching = ref(false)
const searchError = ref('')
const stamp = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
watch(
  [showRecent, () => props.network.id, () => props.nick],
  async ([show, id, nick], _, cleanup) => {
    recent.value = []
    searchError.value = ''
    if (!show || !validNick(nick)) return
    const request = new AbortController()
    cleanup(() => request.abort())
    searching.value = true
    try {
      const page = await get(
        'search',
        { networkId: id, q: 'from:' + nick },
        AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
      )
      if (!request.signal.aborted)
        recent.value = page.messages
          .filter(
            (item) =>
              item.networkId === id &&
              fold(item.nick) === fold(nick) &&
              ['message', 'notice', 'action'].includes(item.kind),
          )
          .slice(0, 10)
    } catch (error) {
      if (!request.signal.aborted) searchError.value = errorText(error)
    } finally {
      if (!request.signal.aborted) searching.value = false
    }
  },
)
const visible = computed(() =>
  recent.value.filter((item) => {
    const room = chatAt(props.network, item.target)
    return room && !room.history?.sensitive
  }),
)
</script>
<template>
  <div class="profile stack">
    <div class="row">
      <span class="avatar large">{{ nick.charAt(0) }}</span>
      <div class="grow">
        <b>{{ network.name }}</b>
        <p class="small">
          {{
            away
              ? 'Away'
              : shared.length
                ? 'In ' +
                  shared.length +
                  ' shared ' +
                  (shared.length === 1 ? 'channel' : 'channels')
                : 'No shared channels'
          }}
        </p>
      </div>
      <button
        type="button"
        class="button"
        :disabled="!connected || network.status !== 'online' || !validNick(nick) || pending"
        @click="lookup"
      >
        WHOIS
      </button>
    </div>
    <div v-if="shared.length" class="channels" aria-label="Shared channels">
      <button
        type="button"
        v-for="room in shared"
        :key="room.target"
        class="quiet"
        @click="emit('choose', { networkId: network.id, target: room.target })"
      >
        <span v-if="room.member.prefix">{{ room.member.prefix }}</span>{{ room.target }}
      </button>
    </div>
    <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
    <p v-else-if="pending && !lines.length && !account" class="small" role="status">
      Waiting for EPIC5…
    </p>
    <div v-if="lines.length || account">
      <p role="status" class="account">
        <template v-if="account"
          >Account reported by EPIC5 · <bdi>{{ account }}</bdi></template
        >
      </p>
      <div v-if="lines.length" role="log" tabindex="0" aria-label="WHOIS replies" class="whois">
        <WhoisFields
          v-for="(line, index) in lines"
          :key="index"
          :nick="nick"
          :text="line"
          @channel="emit('channel', $event)"
        />
      </div>
    </div>
    <details
      v-if="validNick(nick)"
      @toggle="showRecent = ($event.target as HTMLDetailsElement).open"
    >
      <summary>Recent messages from {{ nick }}</summary>
      <p class="small">Matched by nickname on this network. Nicknames can change hands.</p>
      <p v-if="searchError" role="alert" class="alert">{{ searchError }}</p>
      <p v-else-if="searching || !visible.length" class="small" role="status">
        {{ searching ? 'Searching…' : 'No recent messages in open chats.' }}
      </p>
      <div v-else class="recent">
        <button type="button" v-for="item in visible" :key="item.id" @click="emit('jump', item)">
          <div class="small">{{ item.target }} · {{ stamp.format(item.time) }}</div>
          <span>{{ plainText(item.text) }}</span>
        </button>
      </div>
    </details>
    <slot />
  </div>
</template>
<style scoped>
.profile {
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 13px;
  overflow-wrap: anywhere;
}
.channels {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  max-height: 118px;
  overflow: auto;
}
.channels button {
  color: var(--mint);
  background: var(--raised);
  max-width: 100%;
  white-space: normal;
}
.whois,
.recent {
  overflow: auto;
  max-height: min(210px, 28dvh);
  background: var(--input);
  border-radius: var(--round);
  overscroll-behavior: contain;
}
.whois {
  padding: 10px 12px;
  font: 13px/1.5 var(--mono);
  border: 3px double color-mix(in srgb, var(--mint) 62%, var(--input));
  border-radius: 0;
}
.account:not(:empty) {
  font-size: 14px;
  margin-bottom: 8px;
}
.account bdi {
  color: var(--mint);
}
summary {
  cursor: pointer;
  color: var(--ink);
  font-size: 15px;
}
details p {
  margin: 7px 0;
}
.recent button {
  display: block;
  width: 100%;
  padding: 10px;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
.recent button + button {
  border-top: 1px solid var(--line);
}
.recent button:hover {
  background: var(--raised);
}
.recent span {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
