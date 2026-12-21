<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Chat, Message, Network } from '../../../contract.ts'
import { errorText, post } from '../api.ts'
import { plainText } from '../chat.ts'
import Modal from './Modal.vue'
const props = defineProps<{ network: Network; chat: Chat; message?: Message }>()
const emit = defineEmits<{ close: [] }>()
const networkDays = ref(props.network.history?.days ?? 0)
const days = ref(props.chat.history?.days ?? 0)
const sensitive = ref(!!props.chat.history?.sensitive)
const eraseExisting = ref(false)
const revision = props.network.history?.revision ?? 0
const limits = [1, 7, 30, 90, 365]
const action = ref<'save' | 'erase' | undefined>(props.message ? 'erase' : undefined)
const scope = ref<'message' | 'before' | 'since' | 'all'>(props.message ? 'message' : 'all')
const date = ref('')
const busy = ref(false)
const problem = ref('')
const changed = computed(
  () =>
    networkDays.value !== (props.network.history?.days ?? 0) ||
    days.value !== (props.chat.history?.days ?? 0) ||
    sensitive.value !== !!props.chat.history?.sensitive ||
    (sensitive.value && eraseExisting.value),
)
const target = computed(() => (props.chat.kind === 'server' ? 'Server console' : props.chat.target))
const warning = computed(() => {
  if (scope.value === 'message') return 'Delete this message from ' + target.value + '?'
  if (scope.value === 'all') return 'Delete all retained history for ' + target.value + '?'
  return (
    'Delete messages in ' +
    target.value +
    ' ' +
    scope.value +
    ' ' +
    date.value +
    ' at local midnight?'
  )
})
async function save() {
  if (busy.value || !action.value) return
  busy.value = true
  problem.value = ''
  try {
    const details =
      action.value === 'save'
        ? {
            networkDays: networkDays.value,
            days: days.value,
            sensitive: sensitive.value,
            eraseExisting: sensitive.value && eraseExisting.value,
          }
        : {
            scope: scope.value,
            value:
              scope.value === 'message'
                ? props.message?.id
                : scope.value === 'all'
                  ? undefined
                  : +new Date(date.value + 'T00:00:00'),
          }
    await post('privacy', {
      networkId: props.network.id,
      target: props.chat.target,
      revision,
      action: action.value,
      confirm: true,
      ...details,
    })
    emit('close')
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="History &amp; privacy" @close="!busy && emit('close')">
    <div class="stack">
      <strong class="truncate">{{ network.name }} · {{ target }}</strong>
      <template v-if="!action">
        <label class="field"
          >Keep history on {{ network.name }}
          <select class="control" v-model="networkDays">
            <option :value="0">Standard limit</option>
            <option v-for="n in limits" :key="n" :value="n">
              {{ n }} {{ n === 1 ? 'day' : 'days' }}
            </option>
          </select>
        </label>
        <label class="field"
          >Keep history in this chat
          <select class="control" v-model="days">
            <option :value="0">Use network setting</option>
            <option v-for="n in limits" :key="n" :value="n">
              {{ n }} {{ n === 1 ? 'day' : 'days' }}
            </option>
          </select>
          <span class="small"
            >The shorter time applies. Each network also keeps at most about 100,000 lines.</span
          >
        </label>
        <template v-if="chat.kind !== 'server'">
          <label class="check"><input type="checkbox" v-model="sensitive" />Sensitive chat</label>
          <p class="small">
            Receive messages only while viewing this chat. Disables history, alerts, watches,
            previews, uploads and draft recovery on your devices. IRC servers and other people can
            still log messages.
          </p>
          <label v-if="sensitive" class="check"
            ><input type="checkbox" v-model="eraseExisting" />Also erase existing chat
            history</label
          >
        </template>
        <button type="button" class="button primary" :disabled="!changed" @click="action = 'save'">
          Review changes
        </button>
        <hr />
        <label class="field"
          >Delete local history
          <select class="control" v-model="scope">
            <option value="all">All messages in this chat</option>
            <option value="before">Before a date</option>
            <option value="since">From a date onward</option>
          </select>
        </label>
        <label v-if="scope !== 'all'" class="field"
          >Date in local time<input class="control" type="date" v-model="date"
        /></label>
        <button
          type="button"
          class="button danger"
          :disabled="scope !== 'all' && !date"
          @click="action = 'erase'"
        >
          Review deletion
        </button>
      </template>
      <template v-else>
        <template v-if="action === 'save'">
          <p>
            Network retention · {{ networkDays ? networkDays + ' days' : 'Standard limit' }}<br />
            Chat retention · {{ days ? days + ' days' : 'Use network setting' }}
          </p>
          <p v-if="sensitive">
            Enable sensitive mode on all devices.
            {{
              eraseExisting
                ? 'Erase existing local history.'
                : 'Hide earlier history until you disable sensitive mode.'
            }}
            Clear queued images and reminders.
          </p>
          <p v-else-if="chat.history?.sensitive">
            Resume saving new messages on all devices. Messages received during sensitive mode
            cannot be recovered.
          </p>
          <p>
            Shorter limits delete older messages immediately, including in other chats when changing
            the network limit.
          </p>
        </template>
        <template v-else>
          <p>{{ warning }}</p>
          <p v-if="message" class="excerpt">{{ plainText(message.text) }}</p>
        </template>
        <p class="small">
          Deleting local messages also deletes attached notes, bookmarks and reminders on all EPIC
          Web devices. It cannot be undone. Existing uploads, IRC logs elsewhere and previous
          backups are unaffected.
        </p>
        <p v-if="problem" role="alert" class="alert">{{ problem }}</p>
        <div class="actions">
          <button
            type="button"
            class="quiet"
            :disabled="busy"
            @click="message ? emit('close') : (action = undefined)"
          >
            Cancel
          </button>
          <button
            type="button"
            class="button"
            :class="action === 'erase' || (sensitive && eraseExisting) ? 'danger' : 'primary'"
            :disabled="busy"
            @click="save"
          >
            {{ action === 'erase' ? 'Delete locally' : 'Apply changes' }}
          </button>
        </div>
      </template>
    </div>
  </Modal>
</template>
<style scoped>
hr {
  margin: 0;
  border: none;
  border-top: 1px solid var(--line);
}
.excerpt {
  max-height: 96px;
  overflow: auto;
  overflow-wrap: anywhere;
  color: var(--subtle);
}
</style>
