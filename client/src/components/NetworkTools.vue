<script setup lang="ts">
import { ChevronLeft, ChevronRight, Search } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, shallowRef, triggerRef, watch } from 'vue'
import { validChannel, type Chat, type Message, type Network } from '../../../contract.ts'
import {
  Reply,
  accessLists,
  channelModes,
  readModes,
  changeCommand,
  memberActions,
  switches,
  type AccessList,
  type Change,
  type MemberAction,
  type Query,
} from '../administration.ts'
import { errorText } from '../api.ts'
import { fold, plainText } from '../chat.ts'
import { sendInput } from '../send-input.ts'
import Modal from './Modal.vue'

const props = defineProps<{
  network: Network
  chat?: Chat
  initialNick?: string
  connected: boolean
}>()
const emit = defineEmits<{ close: []; choose: [channel: string] }>()
const directory = !props.chat
const target = props.chat?.target ?? '*'
const allowed = computed(
  () =>
    props.connected &&
    !!props.network.connectedAt &&
    props.network.status === 'online' &&
    (directory ||
      (props.chat?.joined &&
        props.chat.target === target &&
        !props.chat.history?.sensitive &&
        validChannel(target))),
)
const tabs = ['Topic & modes', 'Access lists', 'Members'] as const
const tab = ref<(typeof tabs)[number]>(props.initialNick ? 'Members' : 'Topic & modes')
const query = ref('')
const contains = ref('')
const sort = ref<'users' | 'name'>('users')
const page = ref(0)
const topic = ref(plainText(props.chat?.topic ?? ''))
const loadedTopic = ref(props.chat?.topic)
function resetTopic() {
  loadedTopic.value = props.chat?.topic
  topic.value = plainText(loadedTopic.value ?? '')
}
const mode = ref<(typeof switches)[number][0]>('m')
const enabled = ref(true)
const list = ref<AccessList>('b')
const mask = ref('')
const nick = ref(props.initialNick ?? '')
const action = ref<MemberAction>(props.initialNick ? '+v' : 'invite')
const reason = ref('')
const supported = computed(() => channelModes(props.network.features))
const problem = ref('')
const status = ref('')
const waiting = ref(false)
const sending = ref(false)
const review = shallowRef<{ text: string; change: Change; topic?: string }>()
const current = shallowRef<Reply>()
const busy = computed(() => waiting.value || sending.value)
const members = computed(() => props.chat?.members ?? [])
const pageSize = 40
const channels = computed(() => {
  const search = fold(query.value.trim())
  const entries = [...(current.value?.channels.values() ?? [])].filter(
    (item) => !search || fold(item.name + ' ' + item.topic).includes(search),
  )
  return entries.sort(
    (a, b) => (sort.value === 'users' && b.users - a.users) || a.name.localeCompare(b.name),
  )
})
const masks = computed(() => {
  const search = fold(query.value.trim())
  return [...(current.value?.masks.values() ?? [])].filter(
    (item) => !search || fold(item.value + ' ' + (item.by ?? '')).includes(search),
  )
})
const start = computed(() => page.value * pageSize)
const count = computed(() => (directory ? channels.value.length : masks.value.length))
let timer: number | undefined
let batch: number | undefined

function clear() {
  window.clearTimeout(timer)
  window.clearTimeout(batch)
  batch = undefined
  current.value = undefined
  waiting.value = false
  problem.value = ''
  status.value = ''
  review.value = undefined
  page.value = 0
}
watch([tab, list], () => {
  clear()
  query.value = ''
  mask.value = ''
})
watch([sort, query], () => {
  page.value = 0
})
watch([allowed, () => props.network.connectedAt, () => props.network.history?.revision], () =>
  emit('close'),
)
onBeforeUnmount(clear)

function finish() {
  window.clearTimeout(timer)
  waiting.value = false
  const reply = current.value
  if (!reply) return
  if (reply.query === 'action') status.value = 'Sent to EPIC5. Check the chat for the result.'
  else if (!reply.done)
    status.value = 'The reply may be incomplete. Check EPIC5 output for details.'
  else if (reply.truncated)
    status.value = directory
      ? 'List truncated. Request a narrower name match.'
      : 'Display limit reached. More lines may be in chat history.'
  else if (reply.conflict)
    status.value = 'The replies did not match the requested list. Review EPIC5 output and refresh.'
  else status.value = 'Reply received.'
  triggerRef(current)
}
function append(message: Message) {
  const reply = current.value
  if ((!waiting.value && reply?.query !== 'action') || !reply?.append(message)) return
  if (reply.done) return finish()
  // Large lists can arrive in one burst. Re-sort once per batch.
  batch ??= window.setTimeout(() => {
    batch = undefined
    triggerRef(current)
  }, 120)
}
defineExpose({ append })

async function run(kind: Query, text: string) {
  const connectedAt = props.network.connectedAt
  if (!allowed.value || !connectedAt || busy.value) return
  clear()
  query.value = ''
  const reply = new Reply(kind, props.network.id, target)
  current.value = reply
  sending.value = true
  waiting.value = kind !== 'action'
  status.value = waiting.value ? 'Waiting for EPIC5…' : 'Sending to EPIC5…'
  try {
    await sendInput({ networkId: props.network.id, target }, text, false, { connectedAt })
    if (reply !== current.value) return
    if (kind === 'action') {
      finish()
      timer = window.setTimeout(() => {
        reply.done = true
      }, 15000)
    } else if (!reply.done) timer = window.setTimeout(finish, directory ? 60000 : 15000)
  } catch (error) {
    if (current.value === reply) {
      status.value = ''
      problem.value = errorText(error)
      waiting.value = false
    }
  } finally {
    sending.value = false
  }
}
function request(kind: 'directory' | 'modes' | AccessList) {
  if (kind === 'directory') {
    const term = contains.value.trim()
    if (!/^[a-zA-Z0-9_-]{0,48}$/.test(term)) {
      problem.value = 'Use up to 48 letters, digits, dashes or underscores.'
      return
    }
    return void run(kind, term ? '//list *' + term + '*' : '//list')
  }
  if (props.chat?.target !== target) return
  try {
    void run(kind, readModes(target, kind, props.network.features))
  } catch (error) {
    problem.value = (error as Error).message
  }
}
function stage(change: Change) {
  problem.value = ''
  if (!allowed.value || busy.value) return
  try {
    if (
      (change.kind === 'topic' || change.kind === 'clear') &&
      loadedTopic.value !== props.chat?.topic
    )
      throw Error('The topic changed. Load the new topic before editing.')
    const text = changeCommand(target, change, props.network.features)
    if (
      change.kind === 'member' &&
      change.action !== 'invite' &&
      !members.value.some((item) => fold(item.nick) === fold(change.nick))
    )
      throw Error('That nickname is no longer in this channel.')
    review.value = { text, change, topic: props.chat?.topic }
  } catch (error) {
    problem.value = (error as Error).message
  }
}
function confirm() {
  const pending = review.value
  if (!pending || !allowed.value || busy.value) return
  if (
    (pending.change.kind === 'topic' || pending.change.kind === 'clear') &&
    pending.topic !== props.chat?.topic
  ) {
    review.value = undefined
    problem.value = 'The topic changed. Check the new topic before editing.'
    return
  }
  review.value = undefined
  stage(pending.change)
  if (review.value) void run('action', pending.text)
}
</script>

<template>
  <Modal
    :title="directory ? 'Browse channels' : 'Manage ' + target"
    size="large"
    @close="emit('close')"
  >
    <div class="stack admin">
      <h3>{{ network.name }}</h3>
      <p v-if="!allowed" role="alert" class="alert">
        Connect and join the channel before using these tools.
      </p>
      <template v-else-if="review">
        <h3>Confirm change in {{ target }}</h3>
        <pre dir="ltr">{{ review.text }}</pre>
        <p
          v-if="
            review.change.kind === 'mask' ||
            (review.change.kind === 'member' && ['ban', 'quiet'].includes(review.change.action))
          "
          class="note"
        >
          Check the mask carefully. Wildcards can match more than one person. The server decides how
          each mode works.
        </p>
        <p class="note">
          EPIC5 will run this command with your current aliases and hooks. The network may reject
          it.
        </p>
        <div class="actions">
          <button type="button" class="quiet" @click="review = undefined">Cancel</button>
          <button type="button" class="button primary" @click="confirm">Send command</button>
        </div>
      </template>
      <template v-else>
        <template v-if="directory">
          <p class="note">
            Ask EPIC5 for up to 1,000 matching channels. Results also appear in the server console.
          </p>
          <label class="field"
            ><span>Channel name contains</span>
            <input
              class="control"
              v-model="contains"
              placeholder="Optional, e.g. music"
              maxlength="48"
              :disabled="busy"
              @keydown.enter.prevent="request('directory')"
          /></label>
          <div class="controls row">
            <button
              type="button"
              class="button primary"
              :disabled="busy"
              @click="request('directory')"
            >
              Request channels
            </button>
            <select v-model="sort" class="control" aria-label="Sort channels">
              <option value="users">Most users</option>
              <option value="name">Name</option>
            </select>
          </div>
        </template>
        <template v-else>
          <nav class="controls row" aria-label="Channel controls">
            <button
              v-for="label in tabs"
              :key="label"
              :aria-pressed="tab === label"
              class="quiet"
              type="button"
              :disabled="busy"
              @click="tab = label"
            >
              {{ label }}
            </button>
          </nav>
          <template v-if="tab === 'Topic & modes'">
            <div v-if="loadedTopic !== chat?.topic" class="row controls">
              <p role="status" class="note grow">The topic changed in this channel.</p>
              <button class="button" type="button" @click="resetTopic">Load new topic</button>
            </div>
            <label class="field"
              >Topic<input v-model="topic" maxlength="500" class="control" autocomplete="off"
            /></label>
            <div class="controls row">
              <button
                class="button"
                type="button"
                :disabled="busy || !topic.trim()"
                @click="stage({ kind: 'topic', text: topic })"
              >
                Review topic
              </button>
              <button
                class="quiet danger"
                type="button"
                :disabled="busy"
                @click="stage({ kind: 'clear' })"
              >
                Clear topic
              </button>
            </div>
            <div class="controls row">
              <button type="button" class="button" :disabled="busy" @click="request('modes')">
                Read channel modes
              </button>
              <code v-if="current?.modes">{{ current.modes }}</code>
            </div>
            <div class="controls row mode">
              <select v-model="mode" class="control grow" aria-label="Channel mode">
                <option
                  v-for="[letter, label] in switches"
                  :key="letter"
                  :value="letter"
                  :disabled="!supported.flag(letter)"
                >
                  {{ label }} ({{ letter }})
                </option>
              </select>
              <select v-model="enabled" class="control" aria-label="Mode setting">
                <option :value="true">Enable</option>
                <option :value="false">Disable</option>
              </select>
              <button
                type="button"
                class="button"
                :disabled="busy || !supported.flag(mode)"
                @click="stage({ kind: 'switch', mode, enable: enabled })"
              >
                Review mode
              </button>
            </div>
          </template>
          <template v-else-if="tab === 'Access lists'">
            <div class="controls row">
              <select v-model="list" class="control grow" :disabled="busy" aria-label="Access list">
                <option
                  v-for="[letter, label] in accessLists"
                  :key="letter"
                  :value="letter"
                  :disabled="!supported.list(letter)"
                >
                  {{ label }} (+{{ letter }})
                </option>
              </select>
              <button
                type="button"
                :disabled="busy || !supported.list(list)"
                class="button"
                @click="request(list)"
              >
                Read list
              </button>
            </div>
            <p v-if="list === 'q'" class="note">
              Use +q only on networks where it means quiet. Some networks use it for owners.
            </p>
            <div class="controls row">
              <input
                v-model="mask"
                type="text"
                class="control grow"
                aria-label="Host mask"
                placeholder="*!*@host.example.org"
                autocomplete="off"
                spellcheck="false"
                maxlength="256"
              />
              <div class="row controls">
                <button
                  type="button"
                  class="button"
                  :disabled="busy || !mask || !supported.list(list)"
                  @click="stage({ kind: 'mask', mode: list, mask, add: true })"
                >
                  Add mask
                </button>
                <button
                  type="button"
                  class="quiet danger"
                  :disabled="busy || !mask || !supported.list(list)"
                  @click="stage({ kind: 'mask', mode: list, mask, add: false })"
                >
                  Remove mask
                </button>
              </div>
            </div>
          </template>
          <template v-else>
            <label class="field"
              >Nickname
              <input
                v-model="nick"
                class="control"
                list="admin-nicknames"
                maxlength="30"
                autocomplete="off"
                spellcheck="false"
              />
              <datalist id="admin-nicknames">
                <option v-for="member in members.slice(0, 500)" :key="member.nick">
                  {{ member.nick }}
                </option>
              </datalist>
            </label>
            <label class="field"
              >Action
              <select class="control" v-model="action">
                <option
                  v-for="[token, label] in memberActions"
                  :key="token"
                  :value="token"
                  :disabled="!supported.member(token)"
                >
                  {{ label }}
                </option>
              </select>
            </label>
            <label v-if="action === 'kick'" class="field"
              >Reason (optional)<input
                class="control"
                v-model="reason"
                maxlength="450"
                autocomplete="off"
            /></label>
            <p v-if="action === 'quiet'" class="note">
              Only use this if +q means quiet on this network.
            </p>
            <button
              type="button"
              class="button"
              :disabled="busy || !nick || !supported.member(action)"
              @click="stage({ kind: 'member', action, nick, reason })"
            >
              Review action
            </button>
          </template>
          <p
            v-if="
              tab === 'Members'
                ? !supported.member(action)
                : tab === 'Access lists'
                  ? !supported.list(list)
                  : !supported.flag(mode)
            "
            class="note"
          >
            The network has not clearly identified this mode. Choose another option.
          </p>
        </template>
        <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
        <div v-if="status" class="controls row">
          <p class="note grow" role="status">{{ status }}</p>
          <button type="button" v-if="waiting" class="quiet" @click="finish">Stop waiting</button>
        </div>
        <template
          v-if="
            current &&
            !current.conflict &&
            (current.query === 'directory' || current.query === list)
          "
        >
          <label class="filter row"
            ><Search /><input
              class="control grow"
              type="search"
              aria-label="Filter results"
              autocomplete="off"
              v-model="query"
              :placeholder="
                directory ? 'Filter by channel or topic…' : 'Filter by mask or setter…'
              "
          /></label>
          <div v-if="count" class="records">
            <template v-if="directory">
              <div
                v-for="item in channels.slice(start, start + pageSize)"
                :key="item.name"
                class="row record"
              >
                <div class="grow">
                  <strong>{{ item.name }}</strong> · {{ item.users.toLocaleString() }}
                  {{ item.users === 1 ? 'user' : 'users' }}
                  <p class="note" dir="auto">{{ item.topic }}</p>
                </div>
                <button type="button" class="quiet" @click="emit('choose', item.name)">
                  Join…
                </button>
              </div>
            </template>
            <template v-else>
              <div
                v-for="item in masks.slice(start, start + pageSize)"
                :key="item.value"
                class="row record"
              >
                <div class="grow">
                  <code>{{ item.value }}</code>
                  <p v-if="item.by" class="note">{{ item.by }} · {{ item.age }}</p>
                </div>
                <button
                  type="button"
                  class="quiet danger"
                  :disabled="busy || !current.done || current.truncated || !supported.list(list)"
                  @click="stage({ kind: 'mask', mode: list, mask: item.value, add: false })"
                >
                  Remove
                </button>
              </div>
            </template>
          </div>
          <div class="row controls">
            <span class="small grow">{{
              count
                ? start + 1 + '–' + Math.min(start + pageSize, count) + ' of ' + count
                : 'No matching entries'
            }}</span>
            <button
              v-if="count > pageSize"
              class="icon"
              type="button"
              aria-label="Previous page"
              :disabled="!page"
              @click="page--"
            >
              <ChevronLeft />
            </button>
            <button
              v-if="count > pageSize"
              class="icon"
              type="button"
              aria-label="Next page"
              :disabled="start + pageSize >= count"
              @click="page++"
            >
              <ChevronRight />
            </button>
          </div>
        </template>
        <details
          v-if="current"
          :open="current.conflict || (!current.done && !waiting && current.output.length > 0)"
        >
          <summary>EPIC5 output</summary>
          <p class="small">
            Latest 80 output lines in this chat and the server console. Other commands and custom
            hooks can change the replies.
          </p>
          <pre v-if="current.output.length">{{ current.output.join('\n') }}</pre>
          <p class="small" v-else>No output yet.</p>
        </details>
      </template>
    </div>
  </Modal>
</template>

<style scoped>
.admin {
  gap: 14px;
  overflow-wrap: anywhere;
}
.controls {
  flex-wrap: wrap;
  gap: 8px;
}
.controls select,
.controls input {
  width: auto;
  min-width: 0;
  max-width: 100%;
}
.controls input {
  flex-basis: 215px;
}
.controls select.grow {
  flex-basis: max-content;
}
.controls .quiet[aria-pressed='true'] {
  color: var(--mint);
  background: var(--highlight);
}
.controls .button {
  flex-shrink: 1;
}
.records {
  max-height: 38dvh;
  overflow: auto;
  overscroll-behavior: contain;
}
.record {
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.record strong,
.record .quiet:not(.danger) {
  color: var(--mint);
}
pre {
  background: var(--input);
  padding: 12px;
  border-radius: var(--round);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 25dvh;
  overflow: auto;
}
summary {
  cursor: pointer;
  color: var(--subtle);
  font-weight: 500;
}
details[open] summary,
details[open] p:first-of-type {
  margin-bottom: 10px;
}
@media (max-width: 560px) {
  .controls {
    gap: 5px;
  }
  .mode select.grow {
    flex-basis: 100%;
  }
  .mode select:not(.grow) {
    flex: 1;
  }
  nav.controls .quiet {
    padding-inline: 6px;
    font-size: 13px;
  }
}
</style>
