<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { defaultServerIdentity, type Hosting, type Network } from '../../../contract.ts'
import { get, errorText } from '../api.ts'
import NetworkForm from './NetworkForm.vue'
import GuideLink from './GuideLink.vue'

const props = defineProps<{
  networks: Network[]
  hosting?: boolean
  initial?: boolean
  paused?: boolean
}>()
const emit = defineEmits<{ saved: [network: Network]; close: []; manage: [] }>()
const form = ref<InstanceType<typeof NetworkForm>>()
const local = computed(() => props.networks.find(({ id }) => id === 'stage'))
const saved = computed(() => props.networks.filter(({ id }) => id !== 'stage'))
const profile = ref(props.hosting || local.value ? 'stage' : '')
const selected = computed(() => props.networks.find(({ id }) => id === profile.value))
const newLocal = computed(() => props.hosting && profile.value === 'stage' && !selected.value)
const status = ref<Hosting>()
const channel = computed(() => (status.value?.identity ?? defaultServerIdentity).channel)
const failure = ref('')
const offline = ref(false)
const refresh = ref(0)
watch(
  [newLocal, () => props.paused, refresh],
  async ([local, paused], _, onCleanup) => {
    if (!local) {
      status.value = undefined
      offline.value = false
      return
    }
    if (paused) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    failure.value = ''
    try {
      const result = await get(
        'hosting',
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )
      if (!controller.signal.aborted) status.value = result
    } catch (error) {
      if (controller.signal.aborted) return
      status.value = undefined
      failure.value = errorText(error)
    }
  },
  { immediate: true },
)
const localLabel = computed(() => {
  const server = local.value
  if (!server) return status.value ? 'Local IRC · ' + channel.value : 'Local IRC'
  const name = server.name === 'Local IRC' ? server.nick : server.name
  return 'Local IRC · ' + name + ' · ' + server.status
})
</script>

<template>
  <div class="stack">
    <label v-if="!initial && (hosting || networks.length)" class="field">
      <span>Profile</span>
      <select aria-label="Profile" v-model="profile" :disabled="form?.busy || form?.removing">
        <option v-if="hosting || local" value="stage">{{ localLabel }}</option>
        <option value="">Custom network</option>
        <optgroup v-if="saved.length" label="Saved profiles">
          <option v-for="item in saved" :key="item.id" :value="item.id">
            {{ item.name }} · {{ item.nick }} · {{ item.status }}
          </option>
        </optgroup>
      </select>
      <small v-if="selected">Changes apply to this saved network.</small>
    </label>
    <p v-if="profile && !selected && !(hosting && profile === 'stage')" role="status" class="note">
      This network was removed. Choose another profile.
    </p>
    <div v-else-if="newLocal" class="stack">
      <template v-if="failure">
        <p role="alert" class="alert">{{ failure }}</p>
        <GuideLink topic="host">Check the community services</GuideLink>
        <button class="button" type="button" @click="refresh++">Check again</button>
      </template>
      <p v-else-if="!status" role="status" class="note">Checking Local IRC…</p>
      <template v-else-if="!status.enabled">
        <p class="note">
          Local IRC is off. Enable it in Server hosting, then choose your nickname to join guests in
          <strong>{{ channel }}</strong>.
        </p>
        <button class="button primary" type="button" @click="emit('manage')">
          Open Server hosting
        </button>
        <button v-if="!offline" class="quiet" type="button" @click="offline = true">
          Save a profile for later
        </button>
      </template>
      <p v-else class="success" role="status">
        Local IRC is enabled<span v-if="status.serverName"> on {{ status.serverName }}</span
        >.
      </p>
    </div>
    <!-- A fresh form per selection keeps unsaved passwords and the baseline
         for concurrent edits bound to the network that opened them. -->
    <NetworkForm
      v-if="selected || !profile || (newLocal && status && (status.enabled || offline))"
      ref="form"
      :key="selected?.id ?? (newLocal ? (status?.enabled ? 'new-local' : 'offline') : 'new')"
      :network="selected"
      :local="profile === 'stage'"
      :local-channel="channel"
      :offline-only="newLocal && !status?.enabled"
      :initial="initial"
      @saved="emit('saved', $event)"
      @close="emit('close')"
    />
  </div>
</template>
