<script setup lang="ts">
import { ArrowRight, ChevronLeft, ChevronRight, Search } from '@lucide/vue'
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { Address } from '../chat.ts'
import {
  moveSelection,
  pageSize,
  switchChoices,
  switchMatches,
  type Choice,
  type SwitchAction,
  type SwitchOptions,
} from '../quick-switch.ts'
import Modal from './Modal.vue'
import { useShortcuts } from '../useShortcuts.ts'
import { shortcutLabel } from '../shortcuts.ts'

const props = defineProps<SwitchOptions>()
const emit = defineEmits<{
  close: []
  choose: [target: Address]
  action: [name: SwitchAction]
  insert: [text: string]
}>()
const { shortcuts } = useShortcuts()
function detail(item: Choice) {
  return item.kind === 'action'
    ? shortcutLabel(shortcuts.value[item.action]) || item.detail
    : item.detail
}
const text = ref('')
const unread = ref(false)
const selected = ref(0)
const field = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const id = useId()
const index = computed(() => switchChoices(props))
const matches = computed(() => switchMatches(index.value.choices, text.value, unread.value))
const start = computed(() => Math.floor(selected.value / pageSize) * pageSize)
const page = computed(() => matches.value.slice(start.value, start.value + pageSize))

function select(position: number) {
  selected.value = position
  void nextTick(() => {
    list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  })
}

watch([matches, text, unread], ([rows, value, only], [before, previous, was]) => {
  if (value !== previous || only !== was) {
    select(0)
    return
  }
  // Incoming activity can reorder matches while the dialog is open.
  const key = before[selected.value]?.key
  const next = rows.findIndex((item) => item.key === key)
  if (next !== selected.value) select(Math.max(0, next))
})

function filter(prefix: '/' | '>' | 'unread') {
  const value = text.value.trimStart()
  const query = value.replace(/^[/>]\s*/, '')
  unread.value = prefix === 'unread' && !unread.value
  text.value = prefix === 'unread' || value.startsWith(prefix) ? query : prefix + query
  field.value?.focus()
}

function input() {
  if (/^\s*[/>]/.test(text.value)) unread.value = false
}

function choose(item?: Choice) {
  if (item?.kind === 'chat') emit('choose', item.address)
  if (item?.kind === 'action') emit('action', item.action)
  if (item?.kind === 'command') emit('insert', item.display + ' ')
}

function keyboard(event: KeyboardEvent) {
  if (event.isComposing) return
  if (
    event.altKey &&
    event.code === 'KeyU' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  ) {
    event.preventDefault()
    if (!event.repeat) filter('unread')
    return
  }
  if (
    event.target !== field.value ||
    event.altKey ||
    event.shiftKey ||
    event.metaKey ||
    event.ctrlKey
  )
    return
  // Keep Home and End available to edit a nonempty query.
  if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) choose(matches.value[selected.value])
  } else if (
    ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key) ||
    (!text.value && ['Home', 'End'].includes(event.key))
  ) {
    event.preventDefault()
    select(moveSelection(event.key, selected.value, matches.value.length))
  }
}

function changePage(position: number) {
  field.value?.focus()
  select(position)
}
</script>

<template>
  <Modal
    class="picker"
    :title="split ? 'Watch a second chat' : 'Switch chats'"
    @close="emit('close')"
  >
    <div @keydown="keyboard">
      <div class="row">
        <Search aria-hidden="true" />
        <input
          ref="field"
          v-model="text"
          class="control grow"
          role="combobox"
          aria-label="Filter chats"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="id"
          :aria-describedby="id + '-help'"
          :aria-activedescendant="matches.length ? id + '-' + selected : undefined"
          :placeholder="split || unread ? 'Chat or network…' : 'Chats, actions, /commands'"
          autofocus
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          maxlength="256"
          enterkeyhint="go"
          @input="input"
        />
      </div>
      <div class="filters">
        <button
          type="button"
          aria-keyshortcuts="Alt+U"
          title="Only unread chats (Alt+U)"
          :aria-pressed="unread"
          @click="filter('unread')"
        >
          Unread only <template v-if="unread">{{ index.unread }}</template> <kbd>Alt U</kbd>
        </button>
        <button
          v-if="!split"
          type="button"
          aria-label="Actions"
          :aria-pressed="text.trimStart().startsWith('>')"
          @click="filter('>')"
        >
          Actions <kbd>&gt;</kbd>
        </button>
        <button
          v-if="!split && active"
          type="button"
          aria-label="Commands"
          :aria-pressed="text.trimStart().startsWith('/')"
          @click="filter('/')"
        >
          Commands <kbd>/</kbd>
        </button>
      </div>
      <div :id="id" ref="list" role="listbox" aria-label="Results" class="results">
        <button
          v-for="(item, i) in page"
          :id="id + '-' + (start + i)"
          :key="item.key"
          class="row"
          :class="{ command: item.kind === 'command' }"
          type="button"
          role="option"
          tabindex="-1"
          :aria-posinset="start + i + 1"
          :aria-setsize="matches.length"
          :aria-selected="start + i === selected"
          :title="item.display + ' · ' + detail(item)"
          @mousedown.prevent
          @click="choose(item)"
        >
          <span class="grow truncate">{{ item.display }}</span>
          <small v-if="item.kind === 'chat' && unread">{{ item.unread }} unread</small>
          <small v-else-if="item.kind === 'chat' && item.alerts" class="mentions">
            {{ item.alerts }} {{ item.alerts === 1 ? 'alert' : 'alerts' }}
          </small>
          <span class="muted truncate">{{ detail(item) }}</span>
          <ArrowRight aria-hidden="true" />
        </button>
      </div>
      <div class="row footer">
        <span class="small grow" role="status">
          <template v-if="!matches.length">{{
            unread && !text ? 'No unread chats.' : 'No matching results.'
          }}</template>
          <template v-else-if="matches.length > pageSize"
            >{{ start + 1 }}–{{ start + page.length }} of {{ matches.length }}</template
          >
          <template v-else
            >{{ matches.length }} {{ matches.length === 1 ? 'result' : 'results' }}</template
          >
        </span>
        <template v-if="matches.length > pageSize">
          <button
            type="button"
            class="icon"
            aria-label="Previous results"
            :disabled="!start"
            @click="changePage(start - pageSize)"
          >
            <ChevronLeft />
          </button>
          <button
            type="button"
            class="icon"
            aria-label="Next results"
            :disabled="start + pageSize >= matches.length"
            @click="changePage(start + pageSize)"
          >
            <ChevronRight />
          </button>
        </template>
        <span :id="id + '-help'" class="small help">↑ ↓ Select · Enter Choose · Alt+U Unread</span>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
/* Keep the input in place as a long list narrows to a single result. */
.picker {
  --top: max(9dvh, env(safe-area-inset-top));
  margin-block: var(--top) 0;
  max-height: calc(100dvh - var(--top) - max(16px, env(safe-area-inset-bottom)));
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 13px 0 10px;
}
.filters button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 6px 9px;
  color: var(--subtle);
  font-size: 13px;
  border: 1px solid var(--line);
  border-radius: var(--round);
  transition: none;
}
.results {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  max-height: 46dvh;
  overflow: auto;
  overscroll-behavior: contain;
}
.results button {
  border-radius: 7px;
  padding: 10px;
  text-align: left;
  transition: none;
}
.results button:hover,
.filters button:hover {
  background: var(--raised);
}
.filters button[aria-pressed='true'],
.results button[aria-selected='true'] {
  border-color: var(--mint);
  color: var(--mint);
  background: var(--highlight);
}
.muted {
  max-width: 38%;
  font-size: 13px;
}
.mentions {
  color: var(--gold);
}
.footer {
  margin-top: 10px;
  min-height: 32px;
  flex-wrap: wrap;
  gap: 5px;
}
@media (max-width: 540px) {
  .filters button {
    flex: 1 1 auto;
    min-width: min-content;
    padding-block: 9px;
    padding-inline: 6px;
  }
  kbd {
    display: none;
  }
  .command {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 1px;
  }
  .command .muted {
    grid-column: 1;
    max-width: 100%;
  }
  .command svg {
    grid-column: 2;
    grid-row: 1 / 3;
  }
  .help {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
