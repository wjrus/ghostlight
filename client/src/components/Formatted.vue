<script setup lang="ts">
import { computed } from 'vue'
import { textRuns } from '../chat.ts'
import { previewSources, type PreviewPreferences } from '../previews.ts'
import InlineImage from './InlineImage.vue'
import InlineLink from './InlineLink.vue'
import InlineVideo from './InlineVideo.vue'

const props = defineProps<{ text: string; messageId?: number; preferences?: PreviewPreferences }>()
const emit = defineEmits<{ channel: [value: string]; view: [src: string] }>()
const runs = computed(() => textRuns(props.text))
const previews = computed(() =>
  props.preferences ? previewSources(runs.value, location.origin, props.preferences) : [],
)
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
  <div v-if="preferences && previews.length" class="preview-list">
    <template v-for="preview in previews" :key="preview.ordinal">
      <InlineLink
        v-if="preview.kind === 'page'"
        :preview="preview"
        :preview-id="messageId + '.' + preview.ordinal"
        :start-collapsed="preferences.previewsCollapsed"
        :thumbnails="preferences.imagePreviews && preferences.externalPreviews"
      />
      <InlineVideo
        v-else-if="preview.kind === 'video'"
        :preview="preview"
        :preview-id="messageId + '.' + preview.ordinal"
        :start-collapsed="preferences.previewsCollapsed"
      />
      <InlineImage
        v-else
        :preview="preview"
        :preview-id="messageId + '.' + preview.ordinal"
        :start-collapsed="preferences.previewsCollapsed"
        @view="emit('view', $event)"
      />
    </template>
  </div>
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
.preview-list {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  column-gap: 9px;
}
</style>
