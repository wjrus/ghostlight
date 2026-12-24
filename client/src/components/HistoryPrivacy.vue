<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Chat, Message, Network } from '../../../contract.ts'
import { errorText, post } from '../api.ts'
import { plainText } from '../chat.ts'
import { useStage } from '../useStage.ts'
import Modal from './Modal.vue'
const hosted = useStage()
const props = defineProps<{ network: Network; chat: Chat; message?: Message }>()
const emit = defineEmits<{ close: [] }>()
const networkDays = ref(props.network.history?.days ?? 0)
const days = ref(props.chat.history?.days ?? 0)
const permanent = ref(!!props.chat.history?.permanent)
const sensitive = ref(!!props.chat.history?.sensitive)
const eraseExisting = ref(false)
const reviewed = {
  networkId: props.network.id,
  target: props.chat.target,
  revision: props.network.history?.revision ?? 0,
}
const messageId = props.message?.id
const limits = [1, 7, 30, 90, 365]
const action = ref<'save' | 'erase' | undefined>(props.message ? 'erase' : undefined)
const scope = ref<'message' | 'before' | 'since' | 'all'>(props.message ? 'message' : 'all')
const date = ref('')
const busy = ref(false)
const problem = ref('')
const changed = computed(
  () =>
    networkDays.value !== (props.network.history?.days ?? 0) ||
    permanent.value !== !!props.chat.history?.permanent ||
    (!permanent.value && days.value !== (props.chat.history?.days ?? 0)) ||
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
            days: permanent.value ? 0 : days.value,
            permanent: permanent.value,
            sensitive: sensitive.value,
            eraseExisting: sensitive.value && eraseExisting.value,
          }
        : {
            scope: scope.value,
            value:
              scope.value === 'message'
                ? messageId
                : scope.value === 'all'
                  ? undefined
                  : +new Date(date.value + 'T00:00:00'),
          }
    await post('privacy', {
      ...reviewed,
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
        <div v-if="chat.kind === 'channel'" class="logging">
          <label class="check">
            <input type="checkbox" v-model="permanent" :disabled="sensitive" />
            Permanent logging and statistics
          </label>
          <p class="small">
            <template v-if="sensitive">Turn off sensitive mode to enable logging.</template>
            <template v-else>
              Keep existing and future history for {{ target }} beyond the network’s time and
              message limits. View activity in Chat options → Channel statistics.
            </template>
          </p>
        </div>
        <label v-if="!permanent" class="field"
          >Keep history in this chat
          <select class="control" v-model="days">
            <option :value="0">Use network setting</option>
            <option v-for="n in limits" :key="n" :value="n">
              {{ n }} {{ n === 1 ? 'day' : 'days' }}
            </option>
          </select>
          <span class="small">
            The shorter time applies. The standard limit is about
            {{ hosted ? '1,000 lines across your chats' : '100,000 lines per network' }}.
          </span>
        </label>
        <template v-if="chat.kind !== 'server'">
          <label class="check"
            ><input type="checkbox" v-model="sensitive" :disabled="permanent" />Sensitive
            chat</label
          >
          <p v-if="permanent" class="small">Turn off permanent logging to use sensitive mode.</p>
          <p v-else class="small">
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
            Chat retention ·
            {{ permanent ? 'Permanent' : days ? days + ' days' : 'Use network setting' }}
          </p>
          <p v-if="permanent">
            Keep all available history for {{ target }} on this server, including messages received
            while your browser is closed. This overrides automatic cleanup for this channel and can
            increase disk use indefinitely. You can still delete messages manually.
          </p>
          <p v-else-if="chat.history?.permanent" class="alert">
            Turning off permanent logging disables statistics and reapplies normal limits. Older
            messages may be deleted immediately.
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
            Shorter limits can delete older messages immediately in chats without permanent logging.
          </p>
        </template>
        <template v-else>
          <p>{{ warning }}</p>
          <p v-if="message" class="excerpt">{{ plainText(message.text) }}</p>
        </template>
        <p class="small">
          Deleting local messages also deletes attached notes, bookmarks and reminders on all
          Ghostlight devices. It cannot be undone. Existing uploads, IRC logs elsewhere and previous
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
            :class="
              action === 'erase' ||
              (sensitive && eraseExisting) ||
              (chat.history?.permanent && !permanent)
                ? 'danger'
                : 'primary'
            "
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
.logging {
  display: grid;
  gap: 6px;
  padding: 14px;
  background: var(--raised);
  border: 1px solid var(--line);
  border-radius: var(--round);
}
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
