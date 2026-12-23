<script setup lang="ts">
import { ExternalLink } from '@lucide/vue'

defineProps<{
  topic:
    | 'first-run'
    | 'install'
    | 'join'
    | 'host'
    | 'restore'
    | 'chat'
    | 'scripts'
    | 'mobile'
    | 'friends'
    | 'media'
    | 'direct'
}>()
</script>

<template>
  <a
    class="guide"
    :href="
      topic === 'first-run'
        ? 'https://ghostlight.chat/explainers.html#first-run'
        : 'https://ghostlight.chat/guides.html#' + topic
    "
    target="_blank"
    rel="noreferrer"
  >
    <slot /> <ExternalLink aria-hidden="true" />
  </a>
</template>

<style scoped>
.guide {
  min-height: 24px;
  font-size: 14px;
}
.guide svg {
  display: inline;
  vertical-align: -0.12em;
  width: 1em;
  height: 1em;
}
</style>
