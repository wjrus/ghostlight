<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Network } from '../../../contract.ts'
import NetworkForm from './NetworkForm.vue'

const props = defineProps<{ networks: Network[]; hosting?: boolean; initial?: boolean }>()
const emit = defineEmits<{ saved: [network: Network]; close: [] }>()
const form = ref<InstanceType<typeof NetworkForm>>()
const local = computed(() => props.networks.find(({ id }) => id === 'stage'))
const saved = computed(() => props.networks.filter(({ id }) => id !== 'stage'))
const profile = ref(props.hosting || local.value ? 'stage' : '')
const selected = computed(() => props.networks.find(({ id }) => id === profile.value))
const localLabel = computed(() => {
  const server = local.value
  if (!server) return 'Local IRC · #stage'
  const name = server.name === 'Local IRC' ? server.nick : server.name
  return 'Local IRC · ' + name + ' · ' + server.status
})
</script>

<template>
  <div class="stack">
    <label v-if="hosting || networks.length" class="field">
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
    <!-- A fresh form per selection keeps unsaved passwords and the baseline
         for concurrent edits bound to the network that opened them. -->
    <NetworkForm
      v-else
      ref="form"
      :key="selected?.id ?? (profile ? 'new-local' : 'new')"
      :network="selected"
      :local="profile === 'stage'"
      :initial="initial"
      @saved="emit('saved', $event)"
      @close="emit('close')"
    />
  </div>
</template>
