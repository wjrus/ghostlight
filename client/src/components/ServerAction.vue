<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { defaultServerIdentity, type Hosting, type ServerIdentity } from '../../../contract.ts'
import { announcementError, identityError } from '../../../irc-rules.ts'
import { errorText, post } from '../api.ts'
import Modal from './Modal.vue'
import MotdEditor from './MotdEditor.vue'

const props = defineProps<{ hosting: Hosting; action: 'identity' | 'announce' }>()
const emit = defineEmits<{ close: []; saved: [status: Hosting] }>()
const original = props.hosting.identity ?? defaultServerIdentity
const draft = ref<ServerIdentity>({ ...original })
const identity = computed(() => ({
  networkName: draft.value.networkName.trim(),
  channel: draft.value.channel.trim(),
  welcome: draft.value.welcome.trim(),
  motd: draft.value.motd,
}))
function matches(actual: ServerIdentity) {
  const { networkName, channel, welcome, motd } = identity.value
  return (
    actual.networkName === networkName &&
    actual.channel === channel &&
    actual.welcome === welcome &&
    actual.motd === motd
  )
}
const changed = computed(() => !matches(original))
const message = ref('')
const announcement = computed(() => message.value.trim())
const size = computed(() => new TextEncoder().encode(announcement.value).length)
const issue = computed(() =>
  props.action === 'identity'
    ? identityError(identity.value)
    : announcementError(announcement.value),
)
const review = ref(false)
const form = ref<HTMLFormElement>()
const busy = ref(false)
const failure = ref('')
const hint = useId()
function close() {
  if (!busy.value) emit('close')
}
async function preview(show: boolean) {
  failure.value = ''
  review.value = show
  await nextTick()
  form.value?.querySelector<HTMLElement>(show ? 'button[type=button]' : 'input')?.focus()
}
async function submit() {
  if (busy.value || issue.value) return
  if (props.action === 'announce') {
    if (!props.hosting.enabled || !props.hosting.announcements) return
    if (!review.value) return preview(true)
  } else if (!props.hosting.identity || !changed.value) return
  busy.value = true
  failure.value = ''
  try {
    const result = await post('hosting', {
      action: props.action,
      ...(props.action === 'identity'
        ? { identity: identity.value }
        : { message: announcement.value }),
    })
    if (props.action === 'identity') {
      if (!result.identity || !matches(result.identity)) {
        failure.value =
          'The server did not confirm this identity. Refresh the server status before retrying.'
        return
      }
    } else if (!result.announcements) {
      failure.value = 'The server did not confirm the announcement. Check IRC before retrying.'
      return
    }
    emit('saved', result)
  } catch (error) {
    failure.value = errorText(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to=".workspace">
    <Modal
      :title="action === 'identity' ? 'Server identity' : 'Server announcement'"
      :size="action === 'identity' ? 'large' : 'medium'"
      @close="close"
    >
      <form ref="form" class="stack" @submit.prevent="!review && submit()">
        <template v-if="action === 'identity'">
          <div class="names">
            <label class="field">
              <span>Network name</span>
              <input
                v-model="draft.networkName"
                :disabled="busy"
                autocomplete="off"
                autocapitalize="off"
                :spellcheck="false"
                required
                :aria-describedby="hint"
              />
            </label>
            <label class="field">
              <span>Welcome channel</span>
              <input
                v-model="draft.channel"
                :disabled="busy"
                autocomplete="off"
                autocapitalize="off"
                :spellcheck="false"
                required
                :aria-describedby="hint"
              />
            </label>
          </div>
          <p class="small" :id="hint">
            New workspaces and native IRC guests join this channel. Saved channel lists and your
            server address stay the same.
          </p>
          <label class="field">
            <span>Welcome message</span>
            <input
              v-model="draft.welcome"
              :disabled="busy"
              placeholder="Chat entrance · Up to 240 characters"
              autocomplete="off"
            />
          </label>
          <fieldset :disabled="busy" class="motd"><MotdEditor v-model="draft.motd" /></fieldset>
        </template>
        <template v-else>
          <p class="note" :id="hint">
            This sends a notice to everyone on this IRC network, including native IRC guests{{
              hosting.friends ? ' and users on linked servers' : ''
            }}.
          </p>
          <template v-if="review">
            <h3>Review your announcement</h3>
            <p :id="hint + '-review'" class="message">{{ announcement }}</p>
          </template>
          <div v-else class="field">
            <label class="label" :for="hint + '-message'">Announcement</label>
            <input
              :id="hint + '-message'"
              v-model="message"
              autocomplete="off"
              required
              :aria-describedby="hint + ' ' + hint + '-size'"
            />
            <small :id="hint + '-size'">{{ size }} / 300 UTF-8 bytes · One notice per minute</small>
          </div>
        </template>
        <p v-if="issue && (action === 'identity' || message)" class="alert" role="alert">
          {{ issue }}
        </p>
        <p v-if="failure" class="alert" role="alert">{{ failure }}</p>
        <div class="actions">
          <button
            v-if="review"
            type="button"
            class="button"
            :disabled="busy"
            :aria-describedby="hint + ' ' + hint + '-review'"
            @click="preview(false)"
          >
            Edit
          </button>
          <button v-else type="button" class="button" :disabled="busy" @click="close">
            Cancel
          </button>
          <button
            v-if="review"
            class="button primary"
            type="button"
            :disabled="busy"
            :aria-describedby="hint + ' ' + hint + '-review'"
            @click="submit"
          >
            Send announcement
          </button>
          <button
            v-else
            class="button primary"
            type="submit"
            :disabled="busy || !!issue || (action === 'identity' && !changed)"
          >
            {{ action === 'identity' ? 'Save identity' : 'Review announcement' }}
          </button>
        </div>
      </form>
    </Modal>
  </Teleport>
</template>

<style scoped>
.stack {
  gap: 10px;
}
.names {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13em), 1fr));
  gap: 12px;
}
.motd {
  border: 0;
  min-width: 0;
  margin: 0;
  padding: 0;
}
.message {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--round);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
