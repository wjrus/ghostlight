<script setup lang="ts">
import { computed } from 'vue'
import { plainText } from '../chat.ts'
import { searchExcerpt } from '../inbox.ts'
const props = defineProps<{ text: string; phrase: string; short?: boolean }>()
const parts = computed(() => searchExcerpt(plainText(props.text), props.phrase, props.short))
</script>
<template>
  <span
    >{{ parts.start }}<mark v-if="parts.match">{{ parts.match }}</mark
    >{{ parts.end }}</span
  >
</template>
<style scoped>
mark {
  background: var(--mint);
  color: var(--chat-bg);
  border-radius: 2px;
}
</style>
