<script setup lang="ts">
import { Bell, CircleUserRound, Folder, Keyboard, Link2, MessageSquare, Palette } from '@lucide/vue'
import { ref, useId } from 'vue'
import { useStage } from '../useStage.ts'

const allSections = [
  { id: 'appearance', name: 'Appearance', icon: Palette },
  { id: 'chat', name: 'Chat & presence', icon: MessageSquare },
  { id: 'previews', name: 'Previews', icon: Link2 },
  { id: 'notifications', name: 'Notifications', icon: Bell },
  { id: 'shortcuts', name: 'Keyboard shortcuts', icon: Keyboard },
  { id: 'files', name: 'Files & system', icon: Folder },
  { id: 'account', name: 'Account', icon: CircleUserRound },
] as const
const sections = useStage().value
  ? allSections.filter(({ id }) => id !== 'previews' && id !== 'files')
  : allSections
const prefix = useId()
const props = defineProps<{
  initial: (typeof allSections)[number]['id']
  detail?: boolean
  locked?: boolean
}>()
const emit = defineEmits<{ leave: [] }>()
const selected = ref(sections.findIndex((section) => section.id === props.initial))

const picker = ref<HTMLSelectElement>()
function focusSection() {
  if (picker.value?.offsetWidth) picker.value.focus()
  else document.getElementById(prefix + '-tab-' + selected.value)?.focus()
}
defineExpose({ focusSection })

function select(index: number) {
  if (props.locked) return
  if (props.detail) emit('leave')
  selected.value = index
}

function move(event: KeyboardEvent) {
  const count = sections.length
  const current = selected.value
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'ArrowDown') select((current + 1) % count)
  else if (event.key === 'ArrowUp') select((current + count - 1) % count)
  else if (event.key === 'Home') select(0)
  else if (event.key === 'End') select(count - 1)
  else return
  event.preventDefault()
  focusSection()
}
</script>

<template>
  <div class="sections">
    <div
      class="rail"
      role="tablist"
      aria-label="Settings section"
      aria-orientation="vertical"
      @keydown="move"
    >
      <button
        v-for="(section, index) in sections"
        :id="prefix + '-tab-' + index"
        :key="section.id"
        type="button"
        role="tab"
        :aria-selected="selected === index"
        :aria-controls="prefix + '-' + section.id"
        :tabindex="selected === index ? 0 : -1"
        :disabled="locked"
        @click="select(index)"
      >
        <component :is="section.icon" aria-hidden="true" />
        {{ section.name }}
      </button>
    </div>
    <div class="picker">
      <select
        ref="picker"
        :value="selected"
        :disabled="locked"
        @change="select(($event.target as HTMLSelectElement).selectedIndex)"
        class="control"
        aria-label="Settings section"
      >
        <option v-for="(section, index) in sections" :key="section.id" :value="index">
          {{ section.name }}
        </option>
      </select>
    </div>
    <div class="panels">
      <slot name="problem" />
      <!-- Keep forms mounted so changing sections preserves unsaved edits. -->
      <div
        v-for="(section, index) in sections"
        v-show="selected === index"
        :key="section.id"
        :id="prefix + '-' + section.id"
        role="tabpanel"
        :aria-label="section.name"
        class="panel"
      >
        <div v-show="!detail" class="settings-content settings-root">
          <div class="stack">
            <slot :name="section.id" :active="selected === index && !detail" />
          </div>
        </div>
        <slot v-if="detail && selected === index" name="detail" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.sections {
  display: grid;
  grid-template-columns: 218px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  flex: 1;
  min-height: 0;
}
.rail {
  overflow: auto;
  background: var(--side-bg);
  border-inline-end: 1px solid var(--line);
  padding: 14px 10px;
}
.rail button {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  width: 100%;
  border-radius: var(--round);
  text-align: start;
  font-size: 14px;
  font-weight: 500;
  color: var(--subtle);
}
.rail button + button {
  margin-top: 3px;
}
.rail button:hover {
  color: var(--ink);
  background: var(--hover);
}
.rail button[aria-selected='true'] {
  color: var(--selected-text);
  background: var(--highlight);
  font-weight: 600;
}
.picker {
  display: none;
}
.panels {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.settings-content,
:slotted(.settings-content) {
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 23px 26px;
}
@media (max-width: 720px) {
  .sections {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .rail {
    display: none;
  }
  .picker {
    display: block;
    padding: 12px 17px;
    border-bottom: 1px solid var(--line);
    background: var(--side-bg);
  }
  .picker select {
    font-weight: 600;
  }
  .settings-content,
  :slotted(.settings-content) {
    padding: 19px 18px max(20px, env(safe-area-inset-bottom));
  }
}
@media (forced-colors: active) {
  .rail button[aria-selected='true'] {
    border-inline-start: 4px solid Highlight;
  }
}
</style>
