<script setup lang="ts">
import { computed } from 'vue'
import { textRuns } from '../chat.ts'

const props = defineProps<{ text: string }>()
const emit = defineEmits<{ channel: [value: string] }>()
const runs = computed(() => textRuns(props.text))
</script>

<template>
  <span class="formatted" dir="auto">
    <component
      :is="run.link ? 'a' : run.channel ? 'button' : 'span'"
      v-for="(run, index) in runs"
      :key="index"
      v-bind="
        run.link
          ? { href: run.link, target: '_blank', rel: 'noopener noreferrer' }
          : run.channel
            ? { type: 'button', title: 'Open ' + run.channel }
            : {}
      "
      @click="run.channel && emit('channel', run.channel)"
      ><span
        v-for="(part, fragment) in run.fragments"
        :key="fragment"
        :class="part.classes || undefined"
        :style="
          part.color || part.backgroundColor
            ? { color: part.color, backgroundColor: part.backgroundColor }
            : undefined
        "
        >{{ part.text }}</span
      ></component
    >
  </span>
</template>

<style scoped>
.formatted {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  text-align: start;
}
.formatted a,
.formatted button {
  color: var(--blue);
  text-decoration: none;
  display: inline;
  word-break: break-word;
}
.formatted a:hover,
.formatted button:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
