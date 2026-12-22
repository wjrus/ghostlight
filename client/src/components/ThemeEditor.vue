<script setup lang="ts">
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Monitor,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import {
  defaultLibrary,
  maxThemeFile,
  maxThemeName,
  maxThemes,
  parseLibrary,
  parseThemeDocument,
  themeDocument,
  type Theme,
  type ThemeLibrary,
} from '../../../themes.ts'
import { presets } from '../themePresets.ts'
import { errorText } from '../api.ts'
import { contrastChecks, copyTheme, goldenEye, resolveTheme } from '../theme.ts'
import Modal from './Modal.vue'
import ThemeOptions from './ThemeOptions.vue'
import ThemePreview from './ThemePreview.vue'

const props = defineProps<{
  fromSettings?: boolean
  library?: ThemeLibrary
  dark: boolean
  safe: boolean
  monospace: boolean
  loading: boolean
  problem: string
  save: (library: ThemeLibrary) => Promise<void>
}>()
const emit = defineEmits<{ close: []; back: []; preview: [theme: Theme]; refresh: [] }>()
const sections = ['Colors', 'Text', 'Layout', 'Nicknames', 'IRC']
const section = ref('Colors')
const draft = ref<ThemeLibrary>(parseLibrary(defaultLibrary))
const original = shallowRef<ThemeLibrary>()
const copies = new Map<string, Theme>()
const busy = ref(false)
const error = ref('')
const deleting = ref(false)
const overview = ref(false)
const showContrast = ref(false)
const file = ref<HTMLInputElement>()
const name = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const options = ref<HTMLElement>()
const previewButton = ref<HTMLButtonElement>()
const back = ref<HTMLButtonElement>()
const active = computed(() => resolveTheme(draft.value, props.dark))
const custom = computed(() => active.value.id.startsWith('custom-'))
const full = computed(() => draft.value.themes.length >= maxThemes)
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(original.value))
const stale = computed(() => original.value && props.library?.revision !== original.value.revision)
const checks = computed(() => contrastChecks(active.value))
const low = computed(() => checks.value.filter((item) => item.ratio < 4.5))
const previous = computed(
  () =>
    original.value?.themes.find((theme) => theme.id === active.value.id) ??
    copies.get(active.value.id),
)
const canReset = computed(
  () => previous.value && JSON.stringify(previous.value) !== JSON.stringify(active.value),
)

function visible() {
  void nextTick(() =>
    list.value
      ?.querySelector('[aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
  )
}

function reload() {
  if (!props.library) return
  error.value = ''
  deleting.value = false
  original.value = props.library
  draft.value = parseLibrary(props.library)
  if (props.safe) draft.value.selected = defaultLibrary.selected
  copies.clear()
  visible()
}

// Keep an independent draft. Remote revisions can update an untouched editor,
// but cannot overwrite local edits or be overwritten using a stale revision.
watch(
  () => props.library,
  (value) => {
    if (!value || busy.value) return
    if (!original.value || !dirty.value) reload()
  },
  { immediate: true },
)

watch(active, (theme) => emit('preview', theme), { immediate: true })

function choose(id: string) {
  draft.value.selected = id
  deleting.value = false
  error.value = ''
  visible()
}

function selectSection(value: string) {
  section.value = value
  showContrast.value = false
  if (options.value) options.value.scrollTop = 0
}

function add(source: Theme, focus: boolean) {
  if (full.value) return
  let copy
  try {
    copy = copyTheme(themeDocument(source).theme, draft.value)
  } catch {
    error.value = 'Enter a valid theme name before duplicating.'
    return
  }
  copies.set(copy.id, themeDocument(copy).theme)
  draft.value.themes.push(copy)
  choose(copy.id)
  if (focus) void nextTick(() => name.value?.select())
}

function editable() {
  if (!custom.value) add(active.value, false)
  return active.value
}

function reset() {
  if (!previous.value) return
  const index = draft.value.themes.findIndex((theme) => theme.id === active.value.id)
  if (index >= 0) draft.value.themes[index] = themeDocument(previous.value).theme
  error.value = ''
}

function remove() {
  const id = active.value.id
  draft.value.themes = draft.value.themes.filter((theme) => theme.id !== id)
  copies.delete(id)
  choose(defaultLibrary.selected)
}

function exportTheme() {
  let content
  try {
    content = JSON.stringify(themeDocument(active.value), null, 2)
  } catch {
    error.value = 'Enter a valid theme name before exporting.'
    return
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download =
    (active.value.name.replace(/[^a-z0-9_-]+/gi, '-').toLowerCase() || 'theme') + '.ghostlight.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function importTheme(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const source = input.files?.[0]
  input.value = ''
  if (!source || busy.value || full.value) return
  if (source.size > maxThemeFile) {
    error.value = 'Theme files must be 16 KiB or smaller.'
    return
  }
  busy.value = true
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer())
    add(parseThemeDocument(JSON.parse(text)), true)
  } catch {
    error.value = 'Choose a valid Ghostlight theme JSON file. No changes were made.'
  } finally {
    busy.value = false
  }
}

async function apply() {
  if (busy.value || stale.value || !original.value) return
  let library
  try {
    library = parseLibrary(draft.value)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : 'Review your theme settings.'
    return
  }
  error.value = ''
  busy.value = true
  try {
    await props.save(library)
    emit('close')
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    busy.value = false
  }
}

function togglePreview() {
  overview.value = !overview.value
  void nextTick(() => (overview.value ? back.value : previewButton.value)?.focus())
}

function close(goBack = false) {
  if (busy.value) return
  if (overview.value) togglePreview()
  else if (deleting.value) deleting.value = false
  else if (goBack) emit('back')
  else emit('close')
}
</script>

<template>
  <Modal
    title="Themes"
    size="themes"
    :back-to="fromSettings ? 'Settings' : undefined"
    :preview="overview"
    @close="close"
    @back="close(true)"
  >
    <div v-if="!original" class="waiting">
      <div v-if="problem" role="alert" class="stack">
        <p>{{ problem }}</p>
        <button class="button" type="button" @click="emit('refresh')">Retry</button>
      </div>
      <span v-else role="status">Loading themes…</span>
    </div>
    <template v-else>
      <button
        v-if="overview"
        ref="back"
        class="button primary"
        type="button"
        @click="togglePreview"
      >
        Back to themes
      </button>
      <fieldset v-show="!overview" class="editor" :disabled="busy">
        <nav ref="list" class="library" aria-label="Theme library">
          <div class="eyebrow">Presets</div>
          <button
            type="button"
            :aria-pressed="draft.selected === 'system'"
            title="Follow the device color scheme with Midnight and Daylight"
            @click="choose('system')"
          >
            <span class="system chip"><Monitor /></span> System
            <Check v-if="draft.selected === 'system'" />
          </button>
          <template v-for="(collection, index) in [presets, draft.themes]" :key="index">
            <div v-if="index && collection.length" class="eyebrow">My themes</div>
            <button
              v-for="theme in collection"
              :key="theme.id"
              type="button"
              :aria-pressed="draft.selected === theme.id"
              :title="theme.name"
              @click="choose(theme.id)"
            >
              <span class="chip" :style="{ backgroundColor: theme.colors.chat }">
                <span :style="{ backgroundColor: theme.colors.accent }"></span>
                <span :style="{ backgroundColor: theme.colors.text }"></span>
              </span>
              <span class="truncate">{{ theme.name || 'Untitled' }}</span>
              <Check v-if="draft.selected === theme.id" />
            </button>
            <button
              v-if="!index"
              type="button"
              :disabled="full"
              title="Add GoldenEye to My themes"
              @click="add(goldenEye, true)"
            >
              <span class="chip watch"></span> Add GoldenEye
            </button>
          </template>
        </nav>
        <div class="tools row">
          <input
            ref="file"
            hidden
            type="file"
            accept=".json,application/json"
            aria-label="Theme file"
            @change="importTheme"
          />
          <button
            type="button"
            class="quiet"
            :disabled="full"
            aria-label="Import theme"
            title="Import theme"
            @click="file?.click()"
          >
            <Upload /><span>Import</span>
          </button>
          <button
            type="button"
            class="quiet"
            aria-label="Export theme"
            title="Export theme"
            @click="exportTheme"
          >
            <Download /><span>Export</span>
          </button>
        </div>
        <div class="toolbar row">
          <input
            v-if="custom"
            ref="name"
            v-model="active.name"
            class="control grow"
            type="text"
            aria-label="Theme name"
            placeholder="Theme name"
            :maxlength="maxThemeName"
            autocomplete="off"
          />
          <h3 v-else class="grow truncate">
            {{ draft.selected === 'system' ? 'System · ' + active.name : active.name }}
          </h3>
          <button
            type="button"
            class="icon"
            aria-label="Duplicate theme"
            title="Duplicate theme"
            :disabled="full"
            @click="add(active, true)"
          >
            <Copy />
          </button>
          <button
            type="button"
            class="icon"
            aria-label="Reset theme"
            title="Reset theme"
            :disabled="!canReset"
            @click="reset"
          >
            <RotateCcw />
          </button>
          <button
            type="button"
            class="icon danger"
            aria-label="Delete theme"
            title="Delete theme"
            :disabled="!custom"
            @click="deleting = true"
          >
            <Trash2 />
          </button>
          <button
            ref="previewButton"
            type="button"
            class="button"
            title="Preview workspace"
            aria-label="Preview workspace"
            @click="togglePreview"
          >
            <Eye /><span>Preview</span>
          </button>
        </div>
        <ThemePreview
          class="simulation"
          :theme="active"
          :monospace="monospace"
          :irc="section === 'IRC'"
        />
        <div class="tabs" role="group" aria-label="Theme controls">
          <button
            v-for="value in sections"
            :key="value"
            type="button"
            :aria-pressed="value === section && !showContrast"
            @click="selectSection(value)"
          >
            {{ value }}
          </button>
        </div>
        <section
          ref="options"
          class="options"
          :aria-label="showContrast ? 'Contrast checks' : section"
          tabindex="0"
        >
          <template v-if="showContrast">
            <p class="small">Aim for a contrast ratio of 4.5:1 or higher for regular text.</p>
            <div class="checks">
              <div v-for="item in checks" :key="item.label" class="row">
                <AlertTriangle v-if="item.ratio < 4.5" class="warn" /><CheckCircle2
                  v-else
                  class="ok"
                />
                <span class="grow">{{ item.label }}</span>{{ item.ratio.toFixed(2) }}:1
              </div>
            </div>
          </template>
          <fieldset v-else :disabled="!custom && full">
            <ThemeOptions
              :section="section"
              :theme="active"
              :editable="editable"
              :monospace="monospace"
            />
          </fieldset>
        </section>
      </fieldset>
      <div v-if="!overview && stale" class="feedback row" role="alert">
        <span class="grow">Themes changed elsewhere. Export your edits before reloading.</span>
        <button type="button" class="button" @click="reload">Reload saved themes</button>
      </div>
      <div v-else-if="!overview && problem" class="feedback row" role="alert">
        <span class="grow">{{ problem }}</span>
        <button type="button" class="button" @click="emit('refresh')">Retry</button>
      </div>
      <div v-else-if="!overview && error" class="feedback row" role="alert">
        <span class="grow">{{ error }}</span>
        <button class="icon" type="button" aria-label="Dismiss error" @click="error = ''">
          <X />
        </button>
      </div>
      <div v-else-if="!overview && full" class="feedback small">
        You have {{ maxThemes }} custom themes. Delete one to add a new theme.
      </div>
      <footer v-if="!overview && deleting" class="row">
        <span class="grow truncate">Delete {{ active.name }}?</span>
        <button class="button" type="button" @click="deleting = false">Keep</button>
        <button type="button" class="button danger" @click="remove">Delete</button>
      </footer>
      <footer v-else-if="!overview" class="row">
        <button
          type="button"
          class="quiet contrast"
          title="Review contrast"
          :aria-pressed="showContrast"
          @click="showContrast = !showContrast"
        >
          <span class="sr-only">Review </span
          ><AlertTriangle v-if="low.length" class="warn" /><CheckCircle2 v-else class="ok" />
          <span :class="{ warn: low.length }">{{
            low.length ? low.length + ' low' : 'Contrast'
          }}</span>
          <span v-if="low.length" class="sr-only">contrast checks</span
          ><span class="ratio">{{ checks[0]?.ratio.toFixed(1) }}:1</span>
        </button>
        <span class="grow small hint">{{
          dirty ? 'Unsaved changes' : custom ? 'Saved across devices' : 'Editing creates a copy'
        }}</span>
        <button class="button" type="button" :disabled="busy" @click="close()">Cancel</button>
        <button
          type="button"
          class="button primary"
          :disabled="busy || loading || stale"
          @click="apply"
        >
          Save &amp; apply
        </button>
      </footer>
    </template>
  </Modal>
</template>

<style scoped>
.waiting {
  margin: auto;
  padding: 28px;
}
fieldset {
  padding: 0;
  min-width: 0;
  min-height: 0;
  border: 0;
  margin: 0;
}
.editor {
  display: grid;
  flex: 1;
  grid-template:
    'library toolbar' 64px
    'library preview' min(187px, 24dvh)
    'library tabs' 49px
    'library options' minmax(0, 1fr)
    'tools options' 56px / 211px minmax(0, 1fr);
  overflow: hidden;
}
.library,
.tools {
  background: var(--side-bg);
  border-right: 1px solid var(--line);
}
.library {
  grid-area: library;
  overflow-y: auto;
  padding: 20px 11px;
  scroll-padding: 12px;
}
.library .eyebrow {
  margin: 0 0 10px 10px;
}
.library .eyebrow:not(:first-child) {
  margin-top: 22px;
}
.library button {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 46px;
  border-radius: var(--round);
  color: var(--subtle);
  padding: 0 10px;
  margin-bottom: 3px;
  font-size: 14px;
  font-weight: 500;
}
.library button:hover {
  background: var(--panel);
  color: var(--ink);
}
.library button[aria-pressed='true'] {
  background: var(--highlight);
  color: var(--mint);
}
.library button > .lucide {
  margin-left: auto;
  width: 16px;
}
.chip {
  display: grid;
  width: 33px;
  height: 27px;
  border-radius: 5px;
  border: 1px solid #ffffff3b;
  align-content: center;
  justify-items: start;
  gap: 4px;
  padding-inline: 5px;
  flex: none;
}
.chip span {
  height: 3px;
  width: 66%;
  border-radius: 4px;
}
.chip span + span {
  width: 100%;
}
.chip.system {
  justify-items: center;
  color: var(--text);
  background: var(--raised);
}
.chip.watch {
  background: #060e0c url('../themes/watch.svg') center / 25px no-repeat;
}
.system .lucide {
  width: 16px;
}
.tools {
  grid-area: tools;
  padding: 9px 5px;
  justify-content: center;
  border-top: 1px solid var(--line);
  gap: 3px;
}
.tools .quiet {
  font-size: 13px;
}
.tools .lucide {
  width: 16px;
}
.toolbar {
  grid-area: toolbar;
  gap: 5px;
  margin-inline: 23px;
}
.toolbar h3 {
  font-size: 18px;
}
.toolbar .control {
  font-weight: 550;
  min-height: 38px;
  padding-block: 6px;
  margin-right: 10px;
}
.toolbar .button {
  margin-left: 9px;
  min-height: 35px;
  padding: 6px 12px;
}
.simulation {
  grid-area: preview;
  margin-inline: 23px;
}
.tabs {
  grid-area: tabs;
  display: flex;
  align-items: stretch;
  gap: 23px;
  border-bottom: 1px solid var(--line);
  padding-inline: 23px;
  overflow-x: auto;
}
.tabs button {
  color: var(--subtle);
  font-size: 14px;
  font-weight: 500;
  flex: none;
  padding: 5px 2px 0;
  border-bottom: 2px solid transparent;
  outline-offset: -2px;
}
.tabs button:hover {
  color: var(--ink);
}
.tabs button[aria-pressed='true'] {
  color: var(--mint);
  border-color: var(--mint);
}
.options {
  grid-area: options;
  overflow-y: auto;
  padding: 17px 23px 23px;
  scroll-padding: 20px;
  overscroll-behavior: contain;
  outline-offset: -2px;
}
.feedback {
  padding: 10px 16px;
  background: #3a2d1f;
  color: var(--gold);
  font-size: 14px;
}
.checks {
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 26px;
  font-size: 14px;
}
.ok {
  color: var(--green);
}
.warn {
  color: var(--gold);
}
.contrast[aria-pressed='true'] {
  background: var(--hover);
}
.hint {
  text-align: end;
  margin-right: 9px;
}
.ratio {
  font: 12px var(--mono);
}
footer {
  border-top: 1px solid var(--line);
  padding: 14px 23px 14px 14px;
  background: #181d26;
  flex-wrap: wrap;
}
@media (max-width: 850px) {
  .editor {
    grid-template-columns: 191px minmax(0, 1fr);
  }
  .tabs {
    gap: 18px;
  }
}
@media (max-width: 720px) {
  .editor {
    grid-template:
      'library library' 104px
      'toolbar tools' 51px
      'preview preview' min(150px, 19dvh)
      'tabs tabs' 43px
      'options options' minmax(0, 1fr) / minmax(0, 1fr) auto;
  }
  .library {
    display: flex;
    gap: 7px;
    padding: 8px 14px;
    overflow: auto;
    flex-wrap: wrap;
    align-content: flex-start;
  }
  .library .eyebrow,
  .library button > .lucide,
  .toolbar .button span,
  .tools span,
  .hint,
  .ratio {
    display: none;
  }
  .library button {
    width: auto;
    flex: none;
    max-width: 185px;
    gap: 7px;
    padding-inline: 8px;
    border: 1px solid var(--line);
    min-height: 41px;
    margin: 0;
  }
  .chip {
    width: 27px;
    height: 23px;
  }
  .tools,
  .toolbar {
    gap: 0;
    margin: 0;
    padding: 0;
  }
  .tools {
    background: none;
    border: 0;
    padding-right: 8px;
  }
  .toolbar {
    padding-left: 12px;
  }
  .toolbar .control {
    margin: 0;
    padding-inline: 6px;
  }
  .toolbar .button,
  .toolbar .icon,
  .tools .quiet {
    padding: 0;
    width: 35px;
    margin-left: 0;
    min-height: 37px;
    border: none;
    background: none;
    color: var(--subtle);
  }
  .toolbar h3 {
    font-size: 16px;
  }
  .simulation {
    margin-inline: 12px;
  }
  .options {
    padding: 12px;
  }
  .tabs {
    gap: 5px;
    justify-content: space-between;
    padding-inline: 12px;
  }
  .tabs button {
    font-size: 13px;
  }
  .checks {
    grid-template-columns: 1fr;
  }
  footer {
    gap: 6px;
    padding: 10px 12px max(10px, env(safe-area-inset-bottom));
  }
  .contrast {
    margin-right: auto;
    padding-inline: 3px;
    gap: 5px;
  }
  .feedback {
    padding: 8px 12px;
  }
  footer .button {
    padding-inline: 7px;
  }
}
@media (max-height: 529px) {
  .editor {
    grid-template-rows: 56px 0 42px minmax(0, 1fr) 50px;
  }
  .simulation {
    display: none;
  }
}
@media (max-height: 529px) and (max-width: 720px) {
  .editor {
    grid-template-rows: 104px 47px 0 38px minmax(140px, 1fr);
    overflow-y: auto;
  }
}
@media (max-width: 360px) {
  .toolbar .icon,
  .toolbar .button,
  .tools .quiet {
    width: 31px;
  }
}
</style>
