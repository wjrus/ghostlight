<script setup lang="ts">
import { FileCode2, FilePlus2, Play, Save, Trash2, Upload } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  validScriptName,
  type Network,
  type ScriptFile,
  type ScriptInfo,
} from '../../../contract.ts'
import { ApiError, errorText, get, post } from '../api.ts'
import Modal from './Modal.vue'

const props = defineProps<{ scripts: ScriptInfo[]; networks: Network[]; networkId?: string }>()
const emit = defineEmits<{ close: [] }>()
const blank = { name: '', content: '', autoload: false, updatedAt: 0 }
const saved = ref<ScriptFile>({ ...blank })
const draft = ref<ScriptFile>({ ...blank })
const fileInput = ref<HTMLInputElement>()
const selected = ref(props.networkId ?? props.networks[0]?.id ?? '')
const network = computed(() => props.networks.find((entry) => entry.id === selected.value))
const busy = ref(false)
const problem = ref('')
const outcome = ref('')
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
  outcome.value = problem.value = ''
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
  if (busy.value) return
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
      reset({ ...info, content: value.content })
      outcome.value = 'Saved ' + info.name + '.'
    }
    if (load && network.value) {
      const destination = network.value
      await post('load', {
        networkId: destination.id,
        name: value.name,
        updatedAt: saved.value.updatedAt,
      })
      outcome.value = 'Sent /load ' + value.name + ' to ' + destination.name + '.'
    }
  } catch (error) {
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
        <div class="editor">
          <textarea
            v-model="draft.content"
            aria-label="EPIC script"
            :disabled="busy"
            placeholder="Write, paste or drop an EPIC script here…"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            wrap="soft"
          ></textarea>
          <div class="editor-meta">
            <span>{{ dirty ? 'Unsaved' : saved.updatedAt ? 'Saved' : 'EPIC5' }}</span>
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
        <p v-if="outcome && !dirty" class="success" role="status">{{ outcome }}</p>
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
            :disabled="busy || !dirty"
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
  justify-content: space-between;
  padding: 7px 12px;
  font: 12px var(--mono);
  color: var(--muted);
  border-top: 1px solid var(--line);
}
.editor textarea {
  width: 100%;
  height: clamp(180px, 35dvh, 420px);
  border: 0;
  outline: none;
  background: transparent;
  display: block;
  resize: vertical;
  padding: 13px;
  color: var(--text);
  font: 14px/1.62 var(--mono);
  tab-size: 2;
}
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
  .editor textarea {
    height: 220px;
    font-size: 16px;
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
