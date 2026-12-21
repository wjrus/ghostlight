<script setup lang="ts">
import { computed } from 'vue'
import { plainText } from '../chat.ts'
import { searchExcerpt } from '../inbox.ts'
const props = defineProps<{ nick?: string; text: string; phrase: string; short?: boolean }>()
const parts = computed(() => searchExcerpt(plainText(props.text), props.phrase, props.short))
</script>
<template>
  <b v-if="nick">{{ nick + ' ' }}</b>
  <span
    >{{ parts.start }}<mark v-if="parts.match">{{ parts.match }}</mark
    >{{ parts.end }}</span
  >
</template>
<style scoped>
b {
  margin-inline-end: 0.35em;
  color: var(--mint);
}
mark {
  background: var(--mint);
  color: var(--chat-bg);
  border-radius: 2px;
}
</style>
