<script setup lang="ts">
import { ref } from 'vue'
import type { StageNetwork } from '../../../demo/contract.ts'
import { ircPorts } from '../../../irc-rules.ts'
import Modal from '../components/Modal.vue'
import { post, problem } from './session.ts'

const props = defineProps<{ network?: StageNetwork; nick: string }>()
const emit = defineEmits<{ close: [] }>()
const host = ref('')
const port = ref(6697)
const nick = ref(props.nick)
const confirming = ref(false)
const busy = ref(false)
const error = ref('')

async function submit(action: 'add' | 'connect' | 'disconnect' | 'remove') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await post(
      'network',
      action === 'add'
        ? { action, host: host.value, port: port.value, nick: nick.value }
        : { action, networkId: props.network?.id },
    )
    emit('close')
  } catch (reason) {
    error.value = problem(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal
    size="small"
    :title="network ? 'Network settings' : 'Add network'"
    @close="!busy && emit('close')"
  >
    <div class="stack">
      <template v-if="network">
        <div>
          <h3>{{ network.name }}</h3>
          <p class="note">{{ network.nick }} · {{ network.host }}:{{ network.port }} · TLS</p>
          <p v-if="network.error" class="danger">{{ network.error }}</p>
        </div>
        <template v-if="confirming">
          <p>Remove this network and delete its chats and saved messages? This cannot be undone.</p>
          <div class="actions">
            <button class="quiet" :disabled="busy" @click="confirming = false">Cancel</button>
            <button class="button danger" :disabled="busy" @click="submit('remove')">
              Remove network
            </button>
          </div>
        </template>
        <div v-else class="actions">
          <button class="quiet danger" :disabled="busy" @click="confirming = true">Remove…</button>
          <button
            v-if="network.online || network.connecting"
            class="button"
            :disabled="busy"
            @click="submit('disconnect')"
          >
            Disconnect
          </button>
          <button v-else class="button primary" :disabled="busy" @click="submit('connect')">
            Connect
          </button>
        </div>
      </template>
      <form v-else class="stack" @submit.prevent="submit('add')">
        <p class="note">
          Connect to a public IRC server over TLS. Ghostlight saves this network with your account.
          Only networks that allow passwordless connections are supported.
        </p>
        <label class="field">
          <span>Server hostname</span>
          <input
            v-model.trim="host"
            placeholder="irc.example.org"
            maxlength="253"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            autofocus
            required
          />
        </label>
        <label class="field">
          <span>TLS port</span>
          <select v-model="port">
            <option v-for="item in ircPorts" :key="item" :value="item">{{ item }}</option>
          </select>
        </label>
        <label class="field">
          <span>Nickname</span>
          <input
            v-model.trim="nick"
            maxlength="30"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            required
          />
        </label>
        <button class="button primary" :disabled="busy">
          {{ busy ? 'Adding…' : 'Add and connect' }}
        </button>
      </form>
      <p v-if="error" role="alert" class="alert">{{ error }}</p>
    </div>
  </Modal>
</template>
