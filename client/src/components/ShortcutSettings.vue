<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  shortcutChanges,
  shortcutChoices,
  shortcutDefaults,
  shortcutLabel,
  shortcutTargets,
  type ShortcutTarget,
} from '../shortcuts.ts'
import { useConfirm } from '../useConfirm.ts'
import { useShortcuts } from '../useShortcuts.ts'
import { canUseScripts, useStage } from '../useStage.ts'
import { availableAction } from '../quick-switch.ts'

const ask = useConfirm()
const hosted = useStage()
const targets = computed(() =>
  shortcutTargets.filter(([name]) => availableAction(name, hosted.value)),
)
const { shortcuts, save, temporary } = useShortcuts()
const changed = computed(() => Object.keys(shortcutChanges(shortcuts.value)).length > 0)
const owners = computed(() => {
  const assigned = new Map<string, string>()
  for (const [name, label] of shortcutTargets) {
    const chord = shortcuts.value[name]
    if (chord) assigned.set(chord, label)
  }
  return assigned
})
function optionLabel(name: ShortcutTarget, chord: string) {
  const label = shortcutLabel(chord)
  const owner = owners.value.get(chord)
  if (owner && shortcuts.value[name] !== chord) return label + ' · ' + owner
  return shortcutDefaults[name] === chord ? label + ' · Default' : label
}
const status = ref('')
function change(name: ShortcutTarget, label: string, event: Event) {
  const field = event.target as HTMLSelectElement
  if (save(name, field.value))
    status.value =
      label + (field.value ? ' uses ' + shortcutLabel(field.value) + '.' : ' shortcut disabled.')
  else {
    field.value = shortcuts.value[name] ?? ''
    status.value = 'Choose an available shortcut.'
  }
}
async function reset() {
  const previous = shortcuts.value
  const approved = await ask({
    title: 'Reset shortcuts?',
    message: 'All keyboard shortcuts in this browser will return to their defaults.',
    action: 'Reset shortcuts',
    danger: true,
  })
  if (!approved) return
  if (shortcuts.value !== previous) {
    status.value = 'Shortcuts changed in another tab. Check them before resetting.'
    return
  }
  save()
  status.value = 'Default shortcuts restored.'
}
</script>

<template>
  <div class="stack">
    <p class="small">
      Changes apply in this browser. Choose Off to free a shortcut before assigning it elsewhere.
      Shortcuts pause while a dialog is open.
    </p>
    <div class="keys">
      <label v-for="[name, label] in targets" :key="name">
        <span>{{ label }}</span>
        <select
          class="control"
          :value="shortcuts[name] ?? ''"
          @change="change(name, label, $event)"
        >
          <option value="">Off</option>
          <option
            v-for="chord in shortcutChoices"
            :key="chord"
            :value="chord"
            :disabled="owners.has(chord) && shortcuts[name] !== chord"
          >
            {{ optionLabel(name, chord) }}
          </option>
        </select>
      </label>
    </div>
    <button type="button" class="button" :disabled="!changed" @click="reset">
      Reset keyboard shortcuts
    </button>
    <p class="sr-only" role="status">{{ status }}</p>
    <p v-if="temporary" class="small" role="alert">
      Storage is unavailable. Changes last until you reload this tab.
    </p>
    <h3 class="eyebrow">
      {{ canUseScripts(hosted) ? 'Editor and EPIC5 shortcuts' : 'Editor shortcuts' }}
    </h3>
    <dl>
      <dt>Complete a nick or command</dt>
      <dd><kbd>Tab</kbd></dd>
      <dt>Input history</dt>
      <dd><kbd>↑ / ↓</kbd></dd>
      <dt>Bold, italic or underline</dt>
      <dd><kbd>⌘ / Ctrl</kbd> <kbd>B / I / U</kbd></dd>
      <template v-if="canUseScripts(hosted)">
        <dt>EPIC5 commands</dt>
        <dd><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>1–9</kbd></dd>
        <dt>Save a script</dt>
        <dd><kbd>⌘ / Ctrl</kbd> <kbd>S</kbd></dd>
      </template>
    </dl>
  </div>
</template>

<style scoped>
.keys {
  display: grid;
  gap: 8px;
}
label {
  display: grid;
  align-items: center;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
}
.control {
  min-width: 0;
  font-size: 14px;
  padding: 8px;
}
dl {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  font-size: 14px;
  color: var(--subtle);
  gap: 13px;
}
dd {
  text-align: right;
}
@media (max-width: 480px) {
  label {
    grid-template-columns: minmax(0, 1fr);
  }
  .keys {
    gap: 14px;
  }
  .control {
    font-size: 16px;
  }
}
</style>
