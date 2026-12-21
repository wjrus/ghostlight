<script setup lang="ts">
import { FileCode2, FilePlus2, History, Play, Save, Trash2, Upload } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  validScriptName,
  type Network,
  type ScriptFile,
  type ScriptInfo,
} from '../../../contract.ts'
import { ApiError, errorText, get, post } from '../api.ts'
import Modal from './Modal.vue'
import ScriptSource from './ScriptSource.vue'

const props = defineProps<{ scripts: ScriptInfo[]; networks: Network[]; networkId?: string }>()
const emit = defineEmits<{ close: [] }>()
const blank = { name: '', content: '', autoload: false, updatedAt: 0 }
const saved = ref<ScriptFile>({ ...blank })
const draft = ref<ScriptFile>({ ...blank })
const fileInput = ref<HTMLInputElement>()
const source = ref<InstanceType<typeof ScriptSource>>()
const versions = ref<ScriptInfo[]>()
const revision = ref<number>()
const wrap = ref(false)
const issues = {
  alias: 'Invalid alias definition',
  brace: 'Unmatched brace',
  command: 'Unknown command',
  comment: 'Unterminated comment',
  depth: 'Too many nested loads',
  file: 'Could not open a script',
  nested: 'Error in another script loaded here',
}
const selected = ref(props.networkId ?? props.networks[0]?.id ?? '')
const network = computed(() => props.networks.find((entry) => entry.id === selected.value))
const busy = ref(false)
const problem = ref('')
const outcome = ref('')
const sent = ref('')
const bytes = computed(() => new TextEncoder().encode(draft.value.content).byteLength)
const dirty = computed(
  () =>
    saved.value.name !== draft.value.name ||
    saved.value.autoload !== draft.value.autoload ||
    saved.value.content !== draft.value.content,
)
const latest = computed(() => props.scripts.find((item) => item.name === saved.value.name))
const listed = ref(false)
watch(latest, (item) => {
  if (item) listed.value = true
})
const stale = computed(
  () =>
    saved.value.updatedAt &&
    (latest.value ? latest.value.updatedAt > saved.value.updatedAt : listed.value),
)
const report = computed(() =>
  network.value?.epic?.loads.find((entry) => entry.name === saved.value.name),
)
const currentReport = computed(
  () => report.value && report.value.updatedAt === saved.value.updatedAt && !stale.value,
)
const errorLine = computed(() =>
  currentReport.value && !dirty.value ? report.value?.line : undefined,
)
watch([selected, () => report.value?.reportedAt, () => network.value?.status], () => {
  sent.value = ''
})

async function jump(line: number) {
  wrap.value = false
  await nextTick()
  source.value?.goTo(line)
}

function stamp(time: number) {
  return new Date(time).toLocaleString()
}

function mayDiscard() {
  return !busy.value && (!dirty.value || window.confirm('Discard your unsaved script edits?'))
}

function close() {
  if (mayDiscard()) emit('close')
}

function reset(script: ScriptFile = blank) {
  listed.value = props.scripts.some((item) => item.name === script.name)
  saved.value = { ...script }
  draft.value = { ...script }
  versions.value = undefined
  revision.value = undefined
  sent.value = outcome.value = problem.value = ''
}

async function history() {
  if (busy.value || !saved.value.updatedAt) return
  if (versions.value) {
    versions.value = undefined
    return
  }
  busy.value = true
  problem.value = ''
  try {
    versions.value = (await get('script-versions', { name: saved.value.name })).versions
    revision.value = versions.value[0]?.updatedAt
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function restore() {
  const time = revision.value
  if (!time || stale.value || !mayDiscard()) return
  busy.value = true
  problem.value = outcome.value = ''
  try {
    const older = await get('script', { name: saved.value.name, updatedAt: String(time) })
    // Keep the current base revision for conflict checks. Restoring text
    // never changes startup behaviour or touches a running interpreter.
    draft.value = { ...saved.value, content: older.content }
    versions.value = undefined
    outcome.value = dirty.value
      ? 'Restored ' + stamp(time) + ' to your draft. Save to keep these changes.'
      : 'This revision matches the saved text.'
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

function create(example = false) {
  if (!mayDiscard()) return
  reset()
  if (example) {
    let name = 'hello.epic'
    for (let i = 2; props.scripts.some((item) => item.name === name); i++)
      name = 'hello-' + i + '.epic'
    draft.value.name = name
    draft.value.content = 'alias webhello { echo Hello from $J! }\necho Loaded /webhello\n'
  }
}

async function open(name: string) {
  if (!mayDiscard()) return
  busy.value = true
  try {
    reset(await get('script', { name }))
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function importFile(file?: File) {
  if (fileInput.value) fileInput.value.value = ''
  if (!file || !mayDiscard()) return
  if (file.size > 128 * 1024) {
    problem.value = 'Choose a text file up to 128 KiB.'
    return
  }
  busy.value = true
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (content.includes('\0')) throw new Error('Binary file')
    const existing = props.scripts.find((item) => item.name === file.name)
    if (existing) {
      if (
        !window.confirm('Edit ' + file.name + ' with the imported text? Review it before saving.')
      )
        return
      reset(await get('script', { name: file.name }))
      draft.value.content = content
    } else {
      reset()
      draft.value = { ...blank, name: file.name, content }
    }
  } catch (error) {
    problem.value = error instanceof ApiError ? errorText(error) : 'Choose a UTF-8 EPIC script.'
  } finally {
    busy.value = false
  }
}

async function persist(load: boolean) {
  if (busy.value || stale.value) return
  const value = draft.value
  outcome.value = problem.value = ''
  if (!validScriptName(value.name)) {
    problem.value =
      'Use a filename of 1–64 letters, numbers, dashes, underscores or dots. Start with a letter, number or underscore.'
    return
  }
  if (!value.content.trim() || bytes.value > 131072 || value.content.includes('\0')) {
    problem.value = 'Enter a text script of up to 128 KiB.'
    return
  }
  busy.value = true
  try {
    if (dirty.value || !saved.value.updatedAt) {
      const info = await post('script', value)
      reset({ ...info, content: value.content.replaceAll(/\r\n?/g, '\n') })
      outcome.value = 'Saved ' + info.name + '.'
    }
    if (load && network.value) {
      const destination = network.value
      sent.value = 'Sending /load to ' + destination.name + '…'
      await post('load', {
        networkId: destination.id,
        name: value.name,
        updatedAt: saved.value.updatedAt,
      })
      outcome.value = ''
      if (sent.value)
        sent.value = 'Sent /load ' + value.name + ' to ' + destination.name + '. No new report yet.'
    }
  } catch (error) {
    sent.value = ''
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (busy.value || !saved.value.updatedAt) return
  if (
    !window.confirm(
      'Delete ' + saved.value.name + '? Existing sessions keep any code already loaded.',
    )
  )
    return
  busy.value = true
  try {
    await post('delete-script', { name: saved.value.name, updatedAt: saved.value.updatedAt })
    reset()
  } catch (error) {
    problem.value = errorText(error)
  } finally {
    busy.value = false
  }
}

function protect(event: BeforeUnloadEvent) {
  if (dirty.value) event.preventDefault()
}

function keyboard(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void persist(false)
  }
}

onMounted(() => {
  window.addEventListener('beforeunload', protect)
  window.addEventListener('keydown', keyboard)
  const first = props.scripts[0]
  if (first) void open(first.name)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', protect)
  window.removeEventListener('keydown', keyboard)
})
</script>

<template>
  <Modal title="EPIC scripts" size="large" @close="close">
    <div class="editor-grid">
      <aside class="library" aria-label="Script library">
        <div class="new-file row">
          <button class="button grow" type="button" :disabled="busy" @click="create()">
            <FilePlus2 /> New script
          </button>
          <button
            class="button"
            type="button"
            aria-label="Import script"
            title="Import script"
            :disabled="busy"
            @click="fileInput?.click()"
          >
            <Upload />
          </button>
          <input
            ref="fileInput"
            type="file"
            hidden
            :disabled="busy"
            @change="importFile(fileInput?.files?.[0])"
          />
        </div>
        <p class="eyebrow">Saved scripts · {{ scripts.length }}</p>
        <div class="files">
          <button
            v-for="script in scripts"
            :key="script.name"
            type="button"
            class="file row"
            :aria-current="saved.name === script.name ? 'true' : undefined"
            :title="script.name"
            :disabled="busy"
            @click="open(script.name)"
          >
            <FileCode2 />
            <span class="grow truncate">{{ script.name }}</span>
            <span
              v-if="script.autoload"
              class="status online"
              title="Autoload"
              aria-label="Autoload"
            ></span>
          </button>
          <p v-if="!scripts.length" class="small">No saved scripts</p>
        </div>
        <button class="quiet example" type="button" :disabled="busy" @click="create(true)">
          Try an example
        </button>
      </aside>
      <div
        class="editing"
        @drop.prevent="importFile($event.dataTransfer?.files[0])"
        @dragover.prevent
      >
        <div class="row">
          <input
            v-model="draft.name"
            class="control grow"
            aria-label="Script filename"
            placeholder="my-script.epic"
            :readonly="!!saved.updatedAt"
            :disabled="busy"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
          />
          <button
            v-if="saved.updatedAt"
            type="button"
            class="icon"
            :aria-expanded="!!versions"
            aria-label="Revision history"
            title="Revision history"
            :disabled="busy"
            @click="history"
          >
            <History />
          </button>
          <button
            v-if="saved.updatedAt"
            class="icon danger"
            type="button"
            title="Delete script"
            aria-label="Delete script"
            :disabled="busy"
            @click="remove"
          >
            <Trash2 />
          </button>
        </div>
        <div v-if="versions" class="revisions">
          <template v-if="versions.length">
            <div class="row">
              <select
                v-model="revision"
                class="control grow"
                aria-label="Previous revision"
                :disabled="busy"
              >
                <option
                  v-for="(version, index) in versions"
                  :key="version.updatedAt"
                  :value="version.updatedAt"
                >
                  {{ index + 1 }} · {{ stamp(version.updatedAt) }}
                </option>
              </select>
              <button type="button" class="button" :disabled="busy || !!stale" @click="restore">
                Restore to draft
              </button>
            </div>
            <p class="small">
              Restore script text for review. The saved autoload setting stays in place.
            </p>
          </template>
          <p v-else class="small">No previous revisions yet.</p>
        </div>
        <div class="editor">
          <ScriptSource
            ref="source"
            v-model="draft.content"
            :error-line="errorLine"
            :disabled="busy"
            :wrap="wrap"
            @update:model-value="outcome = ''"
          />
          <div class="editor-meta">
            <span :title="saved.updatedAt ? stamp(saved.updatedAt) : undefined">{{
              dirty ? 'Unsaved' : saved.updatedAt ? 'Saved' : 'EPIC5'
            }}</span>
            <label class="wrap" title="Wrap long lines as plain text">
              <input v-model="wrap" type="checkbox" /> Wrap lines
            </label>
            <span :class="{ danger: bytes > 131072 }"
              >{{ (bytes / 1024).toFixed(1) }} / 128 KiB</span
            >
          </div>
        </div>
        <label class="check">
          <input v-model="draft.autoload" type="checkbox" :disabled="busy" /> Autoload before
          connecting to every network
        </label>
        <p class="small">
          Only load scripts you trust. They can run native EPIC commands and send messages as you.
        </p>
        <p v-if="stale && !busy" class="alert" role="alert">
          This file changed elsewhere. Copy any edits, then open the saved script again.
        </p>
        <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
        <p v-if="outcome" class="success" role="status">{{ outcome }}</p>
        <p v-if="sent && !dirty" class="small report" role="status">{{ sent }}</p>
        <p v-if="report && network" class="small report" role="status">
          Last EPIC report on {{ network.name }} · {{ stamp(report.reportedAt) }} ·
          {{
            currentReport ? 'Saved revision' : 'Earlier revision from ' + stamp(report.updatedAt)
          }}
          ·
          <template v-if="report.errors">
            <span class="danger">
              {{ report.errors }} loader {{ report.errors === 1 ? 'error' : 'errors' }}
            </span>
            <span v-if="report.issue"> · {{ issues[report.issue] }}</span>
            <button v-if="errorLine" type="button" :disabled="busy" @click="jump(errorLine)">
              Go to line {{ errorLine }}
            </button>
            <span v-else-if="report.line"> at line {{ report.line }}</span>
          </template>
          <template v-else>No loader errors reported</template>
        </p>
        <div class="footer row">
          <select
            v-if="networks.length"
            v-model="selected"
            class="control grow"
            aria-label="Load on network"
            :disabled="busy"
          >
            <option v-for="item in networks" :key="item.id" :value="item.id">
              {{ item.name }}{{ item.status === 'online' ? '' : ' · ' + item.status }}
            </option>
          </select>
          <button
            class="button"
            :class="{ primary: !networks.length }"
            type="button"
            :disabled="busy || !dirty || !!stale"
            @click="persist(false)"
          >
            <Save /> Save
          </button>
          <button
            v-if="networks.length"
            class="button primary"
            type="button"
            :title="
              network?.status === 'online'
                ? 'Load on this network'
                : 'Connect a network to load this script'
            "
            :disabled="busy || network?.status !== 'online' || !!stale || !draft.content"
            @click="persist(true)"
          >
            <Play /> {{ dirty ? 'Save & load' : 'Load' }}
          </button>
        </div>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.editor-grid {
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  gap: 23px;
}
.library {
  display: flex;
  flex-direction: column;
  gap: 15px;
  min-width: 0;
}
.new-file .button {
  padding-inline: 12px;
}
.files {
  display: grid;
  gap: 3px;
  overflow: auto;
  max-height: min(410px, 47dvh);
}
.file {
  color: var(--subtle);
  font: 13px var(--mono);
  text-align: left;
  padding: 10px 8px;
  min-width: 0;
  border-radius: var(--round);
}
.file:hover {
  background: var(--hover);
}
.file[aria-current] {
  color: var(--mint);
  background: var(--highlight);
}
.example {
  align-self: flex-start;
  padding-inline: 0;
  color: var(--mint);
}
.editing {
  display: grid;
  gap: 13px;
  align-content: start;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.editor {
  background: var(--input);
  border: 1px solid var(--edge);
  border-radius: var(--round);
  overflow: hidden;
}
.editor:focus-within {
  border-color: var(--mint);
}
.editor-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 7px 12px;
  font: 12px var(--mono);
  color: var(--muted);
  border-top: 1px solid var(--line);
}
.wrap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font:
    13px 'Plex Sans',
    system-ui,
    sans-serif;
  cursor: pointer;
}
.wrap input {
  margin: 0;
  accent-color: var(--mint);
}
.revisions {
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
}
.revisions .row {
  flex-wrap: wrap;
}
.revisions select {
  flex-basis: 225px;
}
.report button {
  margin-inline-start: 6px;
  color: var(--mint);
  text-decoration: underline;
}
.report,
.success {
  overflow-wrap: anywhere;
}
@media (max-width: 720px) {
  .editor-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 15px;
  }
  .library {
    display: grid;
    grid-template-columns: 1fr auto;
    column-gap: 10px;
    row-gap: 11px;
  }
  .files {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
  }
  .file {
    flex: none;
    max-width: 215px;
  }
  .eyebrow {
    display: none;
  }
  .new-file {
    gap: 6px;
  }
  .new-file .button {
    padding-inline: 9px;
  }
  .example {
    grid-column: 2;
    grid-row: 1;
    align-self: center;
  }
  .footer {
    flex-wrap: wrap;
  }
  .footer select {
    flex: 1 0 100%;
  }
  .footer button {
    flex: 1;
  }
}
</style>
