<script setup lang="ts">
import { computed, watch, ref } from 'vue'
import { Activity } from '@lucide/vue'
import type { Network } from '../../../contract.ts'
import Modal from './Modal.vue'

const props = defineProps<{ network: Network; compact?: boolean }>()
const open = ref(false)
const current = computed(() => props.network.connections?.[0])
const now = ref(Date.now())
watch(open, (visible, _, cleanup) => {
  if (!visible) return
  const timer = window.setInterval(() => {
    now.value = Date.now()
  }, 15000)
  cleanup(() => clearInterval(timer))
})
function show() {
  now.value = Date.now()
  open.value = true
}
const labels: Record<string, string> = {
  CASEMAPPING: 'Name comparison',
  PREFIX: 'Member ranks',
  CHANTYPES: 'Channel prefixes',
  CHANMODES: 'Channel mode groups',
  CHANLIMIT: 'Channel limits',
  MAXLIST: 'Mask limits',
  NICKLEN: 'Nickname length',
  CHANNELLEN: 'Channel name length',
  MAXCHANNELS: 'Joined channels',
  TOPICLEN: 'Topic length',
  KICKLEN: 'Kick reason length',
  AWAYLEN: 'Away message length',
  MODES: 'Modes per command',
  MAXTARGETS: 'Targets per command',
  SAFELIST: 'Safe channel list',
  WHOX: 'Extended WHO',
  KNOCK: 'Channel knock',
  UTF8ONLY: 'UTF-8 only',
}
const date = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'medium' })
function duration(start: number, end = now.value) {
  const seconds = Math.max(0, Math.floor((end - start) / 1000))
  if (seconds < 60) return seconds + 's'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + 'm'
  const hours = Math.floor(minutes / 60)
  return (
    (hours >= 24 ? Math.floor(hours / 24) + 'd ' : '') + (hours % 24) + 'h ' + (minutes % 60) + 'm'
  )
}
</script>
<template>
  <button
    type="button"
    :class="compact ? 'small-status' : 'quiet'"
    :title="network.name + ' · ' + network.status"
    :aria-label="'Connection details for ' + network.name"
    @click="show"
  >
    <span v-if="compact" :class="['status', network.status]"></span>
    <template v-else><Activity />Connection details</template>
  </button>
  <Modal v-if="open" :title="network.name + ' · Connection details'" @close="open = false">
    <div class="stack connection-info">
      <div class="row">
        <span :class="['status', network.status]"></span><strong>{{ network.status }}</strong
        ><span v-if="network.id === 'stage'" class="small">Local IRC</span>
        <span v-else class="small truncate">{{ network.host }} · {{ network.port }}</span>
      </div>
      <dl>
        <template v-if="network.connectedAt"
          ><dt>Connected for</dt>
          <dd>{{ duration(network.connectedAt) }}</dd></template
        >
        <dt>Reconnects</dt>
        <dd>{{ network.reconnectCount ?? 0 }}</dd>
        <dt>Transport</dt>
        <dd>
          {{
            !network.tls
              ? 'Plaintext'
              : network.skipCertificateVerification
                ? 'Unverified TLS'
                : network.tlsFingerprint
                  ? 'Pinned TLS'
                  : 'TLS'
          }}
        </dd>
        <dt>Last heartbeat</dt>
        <dd v-if="current?.latencyMs !== undefined && current.measuredAt">
          {{ current.latencyMs }} ms · {{ duration(current.measuredAt) }} ago
        </dd>
        <dd v-else>No sample</dd>
      </dl>
      <p class="small">
        Ghostlight measures round trips during its existing idle checks. Busy networks may have no
        recent sample.
      </p>
      <details open>
        <summary>Server features and limits</summary>
        <dl v-if="network.features?.length">
          <template v-for="f in network.features" :key="f.name">
            <dt>
              {{ labels[f.name] ?? f.name }}<small>{{ f.name }}</small>
            </dt>
            <dd>
              <code>{{ f.value ?? 'Supported' }}</code>
            </dd>
          </template>
        </dl>
        <p class="small" v-else>No advertised details on this connection.</p>
      </details>
      <details>
        <summary>Connection history</summary>
        <p class="small">Last 20 successful connections since the IRC service started.</p>
        <div v-for="period in network.connections" :key="period.connectedAt" class="period">
          <strong>{{ date.format(period.connectedAt) }}</strong>
          <p class="small">
            Registered in {{ period.registrationMs }} ms ·
            {{ duration(period.connectedAt, period.disconnectedAt) }}
            {{ period.disconnectedAt ? 'online' : 'and counting' }}
          </p>
          <p class="small" v-if="period.disconnectedAt">
            Disconnected {{ date.format(period.disconnectedAt) }}
          </p>
        </div>
      </details>
    </div>
  </Modal>
</template>
<style scoped>
.small-status {
  border-radius: 50%;
  display: inline-flex;
  flex: none;
  justify-content: center;
  align-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
}
.small-status:hover {
  background: var(--line);
}
.small-status .status {
  margin: 0;
}
.connection-info {
  text-align: left;
  font-weight: 400;
  white-space: normal;
  font-size: 14px;
}
dl {
  display: grid;
  grid-template-columns: 1fr minmax(0, 1fr);
  gap: 10px;
  align-items: center;
}
dt {
  color: var(--muted);
}
small {
  display: block;
  font-size: 10px;
  letter-spacing: 0.05em;
}
dd {
  margin: 0;
  text-align: right;
  overflow-wrap: anywhere;
}
summary {
  font-weight: 600;
  cursor: pointer;
  margin-bottom: 8px;
}
.period {
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
p + .period {
  margin-top: 10px;
}
.period:last-child {
  padding-bottom: 0;
}
</style>
