<script setup lang="ts">
import type { EpicRuntime } from '../../../contract.ts'

defineProps<{ epic?: EpicRuntime }>()
defineEmits<{ insert: [text: string] }>()
</script>

<template>
  <section
    v-if="epic && (epic.panels.length || epic.commands.length)"
    class="tools"
    aria-label="Live EPIC5 tools"
  >
    <h3>EPIC5 tools</h3>
    <dl v-if="epic.panels.length">
      <div v-for="panel in epic.panels" :key="panel.title">
        <dt>{{ panel.title }}</dt>
        <dd>{{ panel.value }}</dd>
      </div>
    </dl>
    <div v-if="epic.commands.length" class="commands">
      <p class="small">Insert a command to review before sending.</p>
      <button
        v-for="command in epic.commands"
        :key="command.name"
        type="button"
        :aria-keyshortcuts="command.shortcut"
        @click="$emit('insert', '/' + command.name + ' ')"
      >
        <code>/{{ command.name }}</code>
        <kbd v-if="command.shortcut">{{ command.shortcut }}</kbd>
        <span>{{ command.description }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.tools {
  display: grid;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  margin-top: 18px;
  gap: 13px;
  min-width: 0;
  overflow-wrap: anywhere;
}
dl,
.commands {
  display: grid;
  gap: 6px;
}
dl {
  padding: 10px 13px;
  background: var(--input);
  border-radius: var(--round);
}
dl div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
dt {
  color: var(--subtle);
  font-size: 13px;
  min-width: 25%;
}
dd {
  white-space: pre-wrap;
}
button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  text-align: left;
  padding: 9px 11px;
  gap: 3px 8px;
  border-radius: var(--round);
  background: var(--raised);
}
button:hover {
  background: var(--hover);
}
code {
  font-size: 14px;
  color: var(--mint);
}
span {
  grid-column: 1 / -1;
  color: var(--subtle);
  font-size: 13px;
}
</style>
