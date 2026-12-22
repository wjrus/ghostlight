<script setup lang="ts">
import { Bell, Bookmark, Ellipsis } from '@lucide/vue'
defineProps<{ bookmarked?: boolean; reminder?: boolean }>()
</script>

<template>
  <button
    type="button"
    class="message-action"
    :class="{ saved: bookmarked || reminder }"
    title="Message actions"
    aria-label="Message actions"
    aria-haspopup="dialog"
  >
    <Bookmark v-if="bookmarked" />
    <Bell v-else-if="reminder" />
    <Ellipsis v-else />
  </button>
</template>

<style scoped>
.message-action {
  /* Leave room for a 24px target in dense rows. Stay near the first line on long messages. */
  --inset: clamp(0px, 50% - 12px, 4px);
  position: absolute;
  right: 4px;
  top: var(--inset);
  display: grid;
  place-items: center;
  width: 28px;
  height: min(30px, 100% - 2 * var(--inset));
  color: var(--muted);
  border-radius: var(--round);
}
.lucide {
  width: 16px;
  height: 16px;
}
.message-action.saved,
.message-action:hover,
.message-action:focus-visible {
  color: var(--mint);
}
.message-action:hover,
.message-action:focus-visible {
  background: var(--panel);
}
</style>
