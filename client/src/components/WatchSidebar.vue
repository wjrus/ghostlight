<script setup lang="ts">
import { BellRing, ListFilter, ChevronRight } from '@lucide/vue'
import { ref } from 'vue'
import type { WatchSource, WatchView } from '../useWatches.ts'

defineProps<{ source: WatchSource }>()
const emit = defineEmits<{ open: [view: WatchView] }>()
const expanded = ref(false)
</script>
<template>
  <div class="watch-sidebar" role="group" aria-label="Watches and saved searches">
    <button type="button" class="row" @click="emit('open', {})">
      <BellRing /> <span class="grow">Watches</span>
      <strong v-if="source.data.alerts.length">{{ source.data.alerts.length }}</strong>
      <ChevronRight v-else />
    </button>
    <button
      type="button"
      class="row"
      v-for="search in source.data.searches.slice(0, expanded ? undefined : 4)"
      :key="search.id"
      @click="emit('open', { searchId: search.id })"
      :title="search.name"
    >
      <ListFilter /><span class="truncate">{{ search.name }}</span>
    </button>
    <button
      type="button"
      v-if="source.data.searches.length > 4"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? 'Show fewer' : 'Show all ' + source.data.searches.length + ' searches' }}
    </button>
  </div>
</template>
<style scoped>
.watch-sidebar {
  padding-block: 0 6px;
  margin-bottom: 5px;
  border-bottom: 1px solid var(--line-dim);
}
button {
  color: var(--subtle);
  padding: 7px 12px;
  gap: 8px;
  border-radius: var(--round);
  font-size: 14px;
  width: 100%;
  text-align: left;
}
button:hover {
  background: var(--raised);
  color: var(--ink);
}
button:focus-visible {
  outline-offset: -2px;
}
.lucide {
  width: 16px;
  height: 16px;
}
strong {
  font: 600 12px/1.25 var(--mono);
  background: var(--mint);
  color: var(--mint-dark);
  border-radius: 15px;
  padding: 2px 6px;
}
@media (max-width: 800px) {
  button {
    min-height: 42px;
  }
}
</style>
