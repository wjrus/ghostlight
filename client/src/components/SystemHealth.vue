<script setup lang="ts">
import { ClipboardList, HardDrive, Images, Monitor, RefreshCw, Server } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Network, SystemHealth } from '../../../contract.ts'
import { errorText, get, post } from '../api.ts'
import { streamStats } from '../live.ts'
import { performanceReport } from '../performance.ts'
import Modal from './Modal.vue'

const props = defineProps<{ networks: Network[]; connected: boolean }>()
const emit = defineEmits<{ close: []; manage: [view: 'uploads' | 'pastes' | 'backup'] }>()
const summary = computed(() => {
  if (!props.connected) return 'Reconnecting to the web service'
  const total = props.networks.length
  if (!total) return 'No networks configured'
  const online = props.networks.filter((network) => network.status === 'online').length
  if (total === 1) return online ? '1 network online' : '0 of 1 online'
  return online + ' of ' + total + ' networks online'
})
const report = shallowRef<SystemHealth>()
const stores = computed(() =>
  (
    [
      { name: 'Uploaded media', kind: 'uploads' },
      { name: 'Shared pastes', kind: 'pastes' },
    ] as const
  ).map((store) => ({ ...store, stats: report.value?.[store.kind] })),
)
const cleaning = ref(false)
const status = ref('')
async function clean() {
  if (cleaning.value || loading.value) return
  cleaning.value = true
  status.value = ''
  try {
    await post('prune-files')
    status.value = 'Cleanup complete.'
  } catch (e) {
    status.value = errorText(e)
  } finally {
    await refresh()
    cleaning.value = false
  }
}
const timing = shallowRef(performanceReport())
const elapsed = ref(0)
const rows = ref(0)
const loading = ref(false)
const error = ref('')
const lifetime = new AbortController()
const clock = new Intl.DateTimeFormat([], { timeStyle: 'medium' })
const date = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })
const build = document.querySelector<HTMLMetaElement>('meta[name="ghostlight-build"]')?.content

async function refresh() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  const started = performance.now()
  try {
    report.value = await get(
      'health',
      undefined,
      AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]),
    )
    elapsed.value = Math.round(performance.now() - started)
    timing.value = performanceReport()
    rows.value = document.querySelectorAll('[role="log"] [data-message-id]').length
  } catch (cause) {
    if (lifetime.signal.aborted) return
    report.value = undefined
    error.value = errorText(cause)
  } finally {
    loading.value = false
  }
}
onMounted(refresh)
onBeforeUnmount(() => lifetime.abort())

function bytes(value: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return Number(value.toFixed(1)) + ' ' + units[unit]
}

function duration(value: number) {
  const seconds = Math.max(0, Math.floor(value))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h'
  if (hours) return hours + 'h ' + (minutes % 60) + 'm'
  if (minutes) return minutes + 'm ' + (seconds % 60) + 's'
  return seconds + 's'
}
</script>

<template>
  <Modal title="System health" size="large" @close="emit('close')">
    <div class="stack health">
      <div class="row">
        <div class="grow" role="status">
          <h3>{{ summary }}</h3>
          <p class="small" v-if="loading">Checking services…</p>
          <p class="small" v-else-if="report">
            Checked {{ clock.format(report.checkedAt) }} · {{ elapsed }} ms round trip
          </p>
        </div>
        <button type="button" class="quiet" :disabled="loading || cleaning" @click="refresh">
          <RefreshCw /> Refresh
        </button>
      </div>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <p v-if="!connected" class="note">
        Network details show the last known state. IRC may still be connected.
      </p>
      <ul v-if="networks.length" aria-label="IRC connections">
        <li v-for="network in networks" :key="network.id">
          <div class="row">
            <span class="status" :class="connected ? network.status : ''"></span>
            <strong class="grow">{{ network.name }}</strong>
            <span class="state">{{ network.status }}</span>
          </div>
          <div class="small facts">
            <span v-if="network.connectedAt && report"
              >Up {{ duration((report.checkedAt - network.connectedAt) / 1000) }}</span
            >
            <span v-if="network.reconnectCount !== undefined"
              >{{ network.reconnectCount }}
              {{ network.reconnectCount === 1 ? 'reconnect' : 'reconnects' }}</span
            >
            <span v-if="network.lastDisconnectAt"
              >Last disconnect {{ date.format(network.lastDisconnectAt) }}</span
            >
          </div>
          <p class="small danger" v-if="network.historyPaused">
            History storage paused. New lines may be lost.
          </p>
          <p class="small danger" v-else-if="network.error">
            Review this connection in network settings.
          </p>
        </li>
      </ul>
      <div class="columns" v-if="report">
        <section>
          <h3 class="row"><Server /> Services</h3>
          <dl>
            <dt>Web service uptime</dt>
            <dd>{{ duration(report.uptimeSeconds) }}</dd>
            <dt>Web memory</dt>
            <dd>{{ bytes(report.memoryBytes) }}</dd>
            <dt>IRC session service</dt>
            <dd :class="report.sessionService ? 'success' : 'danger'">
              {{ report.sessionService ? 'Reachable' : 'Unavailable' }}
            </dd>
          </dl>
        </section>
        <section>
          <h3 class="row"><Monitor /> This tab</h3>
          <dl>
            <dt>Live updates</dt>
            <dd>
              {{
                connected
                  ? streamStats.shared
                    ? 'Shared stream'
                    : 'Direct stream'
                  : 'Reconnecting'
              }}
            </dd>
            <dt>Last event</dt>
            <dd>{{ streamStats.lastEvent ? clock.format(streamStats.lastEvent) : 'Waiting' }}</dd>
            <dt>Reconnects / resumed</dt>
            <dd>{{ streamStats.reconnects }} / {{ streamStats.resumes }}</dd>
          </dl>
        </section>
        <section>
          <h3 class="row"><HardDrive /> Storage</h3>
          <dl v-if="report.database">
            <dt>SQLite database</dt>
            <dd>{{ bytes(report.database.bytes) }}</dd>
            <dt>Reusable space</dt>
            <dd>{{ bytes(report.database.reusableBytes) }}</dd>
            <template v-if="report.database.walBytes !== undefined">
              <dt>Write-ahead log</dt>
              <dd>{{ bytes(report.database.walBytes) }}</dd>
            </template>
            <template v-if="report.database.availableBytes !== undefined">
              <dt>Volume available</dt>
              <dd :class="{ danger: report.database.availableBytes === 0 }">
                {{ bytes(report.database.availableBytes) }}
              </dd>
            </template>
          </dl>
          <p v-else class="small danger">SQLite read failed.</p>
          <dl>
            <dt>Last backup export</dt>
            <dd>
              {{
                report.backup?.exportedAt
                  ? date.format(report.backup.exportedAt)
                  : 'No export recorded'
              }}
            </dd>
            <template v-if="report.backup?.restoredAt"
              ><dt>Last restore</dt>
              <dd>{{ date.format(report.backup.restoredAt) }}</dd></template
            >
          </dl>
          <p class="small note">
            An export records when the file was created. Check your saved copy separately.
          </p>
          <button type="button" class="quiet" @click="emit('manage', 'backup')">
            Encrypted backup
          </button>
        </section>
        <section v-for="store in stores" :key="store.kind">
          <h3 class="row">
            <Images v-if="store.kind === 'uploads'" /><ClipboardList v-else /> {{ store.name }}
          </h3>
          <p v-if="!store.stats" class="small">Storage unavailable.</p>
          <p v-else-if="store.stats?.cleanupFailed" class="small danger">
            The last cleanup failed. Check storage.
          </p>
          <template v-else-if="store.stats?.usage">
            <dl>
              <dt>Space used</dt>
              <dd>
                {{ bytes(store.stats.usage.bytes) }} /
                {{ bytes(store.stats.maxBytes) }}
              </dd>
              <dt>Files</dt>
              <dd>{{ store.stats.usage.count }} / {{ store.stats.maxCount }}</dd>
              <dt>Due within 24 hours</dt>
              <dd>{{ store.stats.usage.expiring }}</dd>
              <template v-if="store.stats.usage.nextExpiry"
                ><dt>Next expiration</dt>
                <dd>{{ date.format(store.stats.usage.nextExpiry) }}</dd></template
              >
              <dt>Last cleanup</dt>
              <dd>{{ date.format(store.stats.usage.checkedAt) }}</dd>
              <dt>Removed at cleanup</dt>
              <dd>{{ store.stats.usage.removed }}</dd>
            </dl>
            <p
              v-if="
                store.stats.usage.count >= store.stats.maxCount ||
                store.stats.usage.bytes >= store.stats.maxBytes
              "
              class="small danger"
            >
              Storage full. Expire links to make room.
            </p>
          </template>
          <p v-else class="small">Waiting for the first cleanup.</p>
          <button class="quiet" type="button" @click="emit('manage', store.kind)">
            Manage {{ store.name.toLowerCase() }}
          </button>
        </section>
      </div>
      <div class="row" v-if="report?.uploads || report?.pastes">
        <button class="button" type="button" :disabled="cleaning || loading" @click="clean">
          Clean up expired files
        </button>
        <span class="small" role="status">{{ status }}</span>
      </div>
      <details v-if="report">
        <summary>Stream diagnostics</summary>
        <div class="columns">
          <dl v-if="report.streams">
            <dt>Web streams</dt>
            <dd>{{ report.streams.streams }}</dd>
            <dt>Waiting to resume</dt>
            <dd>{{ report.streams.detached }}</dd>
            <dt>Replay buffer</dt>
            <dd>{{ bytes(report.streams.replayBytes) }}</dd>
            <dt>Resumes / resets</dt>
            <dd>{{ report.streams.resumed }} / {{ report.streams.resets }}</dd>
          </dl>
          <dl>
            <dt>Rendered chat rows</dt>
            <dd>{{ rows }}</dd>
            <template v-if="timing.samples">
              <dt>Recent frame samples</dt>
              <dd>{{ timing.samples }}</dd>
              <dt>Time to frame, 95th percentile</dt>
              <dd>{{ Math.round(timing.p95) }} ms</dd>
              <dt>Longest wait</dt>
              <dd>{{ Math.round(timing.maximum) }} ms</dd>
            </template>
            <template v-if="build">
              <dt>Browser build</dt>
              <dd>
                <code>{{ build.slice(0, 12) }}</code>
              </dd>
            </template>
          </dl>
        </div>
        <p class="small note">
          Resumes and resets cover all tabs since the web service started. Frame samples measure the
          delay from receiving messages in this tab to a visible frame.
        </p>
      </details>
    </div>
  </Modal>
</template>

<style scoped>
.health {
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
h3 + p {
  margin-top: 4px;
}
ul {
  list-style: none;
  padding: 0 16px;
  border-radius: var(--round);
  background: var(--input);
}
li {
  padding: 12px 0;
}
li + li,
details {
  border-top: 1px solid var(--line);
}
strong {
  overflow-wrap: anywhere;
}
.state {
  text-transform: capitalize;
  font-size: 14px;
}
.facts {
  display: flex;
  flex-wrap: wrap;
  column-gap: 16px;
}
.facts,
li p {
  margin-left: 18px;
}
.columns {
  display: grid;
  align-items: start;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: 20px 32px;
}
h3 .lucide {
  color: var(--mint);
}
dl {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 5px 12px;
  font-size: 14px;
  margin-top: 10px;
}
dt {
  color: var(--subtle);
}
dd {
  text-align: right;
}
summary {
  font-weight: 500;
  padding-top: 12px;
}
.note {
  margin-top: 8px;
  font-size: 13px;
}
@media (max-width: 420px) {
  dl {
    font-size: 13px;
  }
  dd {
    max-width: 145px;
  }
}
</style>
