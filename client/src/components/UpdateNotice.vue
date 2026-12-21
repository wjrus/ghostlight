<script setup lang="ts">
import { RefreshCw, X } from '@lucide/vue'
import { useAppUpdate } from '../useAppUpdate.ts'

const props = defineProps<{ hasDrafts: boolean; busy: boolean }>()
const { available, dismiss } = useAppUpdate()

function reload() {
  if (props.busy) return
  if (
    props.hasDrafts &&
    !window.confirm(
      'Reloading will discard unsent messages and images in all chats in this tab. Reload anyway?',
    )
  )
    return
  window.location.reload()
}
</script>

<template>
  <div v-if="available" class="update row">
    <p class="grow" role="status"><strong>EPIC Web updated.</strong> Reload to apply changes.</p>
    <button type="button" class="quiet" :disabled="busy" @pointerdown.prevent @click="reload">
      <RefreshCw aria-hidden="true" /> Reload
    </button>
    <button
      type="button"
      class="icon"
      aria-label="Dismiss update"
      @pointerdown.prevent
      @click="dismiss"
    >
      <X />
    </button>
  </div>
</template>

<style scoped>
.update {
  flex: none;
  padding: 5px 8px 5px 20px;
  gap: 4px;
  color: var(--text);
  background: color-mix(in srgb, var(--mint) 10%, var(--chat-bg));
  border-bottom: 1px solid color-mix(in srgb, var(--mint) 25%, var(--line));
  font-size: 14px;
}
strong {
  color: var(--ink);
  font-weight: 600;
}
.quiet {
  color: var(--mint);
  font-weight: 600;
}
.quiet .lucide {
  width: 16px;
  height: 16px;
}
@media (max-width: 800px) {
  .update {
    padding-inline: 12px 4px;
  }
  strong {
    display: block;
  }
}
</style>
