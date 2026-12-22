<script setup lang="ts">
import { ChevronDown, ChevronUp, Image as ImageIcon, ZoomIn } from '@lucide/vue'
import { ref, watch } from 'vue'
import { recentMiss } from '../mediaSize.ts'
import { useImageSize, usePreview, usePreviewImage, type PreviewProps } from '../usePreview.ts'

const props = defineProps<PreviewProps>()
const emit = defineEmits<{ view: [src: string] }>()
const { collapsed, active, toggle } = usePreview(props)
const missing = !collapsed.value && recentMiss(props.previewId)
const { source, failed, unavailable, retry, fullSize } = usePreviewImage(props, active)
const { frame, measure } = useImageSize(props.previewId)
const ready = ref(false)
watch(source, () => {
  ready.value = false
})
function loaded(event: Event) {
  const image = event.target as HTMLImageElement
  if (image.src !== source.value) return
  measure(image)
  ready.value = true
}
</script>

<template>
  <figure
    v-if="!failed && !missing"
    ref="tile"
    class="inline-image"
    :style="!collapsed && frame ? { width: frame.width } : undefined"
    :class="{ pending: !ready && !collapsed, measured: !!frame, collapsed }"
  >
    <button
      v-show="!collapsed"
      type="button"
      class="thumbnail"
      :style="{ aspectRatio: frame?.aspectRatio }"
      :disabled="!ready && !retry"
      :aria-hidden="!ready && !retry"
      :title="retry ? 'Retry image preview' : 'View full image'"
      :aria-label="retry ? 'Retry image preview' : 'View full image'"
      @click="retry ? (retry = false) : emit('view', fullSize())"
    >
      <img
        v-if="source"
        :src="source"
        alt="Shared image"
        decoding="async"
        referrerpolicy="no-referrer"
        @load="loaded"
        @error="unavailable"
      />
      <span v-if="retry">Retry</span>
      <ImageIcon v-else-if="!ready" />
      <ZoomIn v-else class="zoom" />
    </button>
    <button
      type="button"
      class="toggle"
      :aria-expanded="!collapsed"
      :aria-label="collapsed ? 'Show image preview' : 'Hide image preview'"
      :title="collapsed ? 'Show image preview' : 'Hide image preview'"
      @click="toggle"
    >
      <template v-if="collapsed"><ImageIcon /> Image <ChevronDown /></template>
      <ChevronUp v-else />
    </button>
  </figure>
</template>

<style scoped>
.inline-image {
  position: relative;
  max-width: min(100%, 340px);
  min-width: min(100%, 62px);
  margin-block: 6px 4px;
  border-radius: var(--round);
}
.thumbnail {
  position: relative;
  display: grid;
  min-height: 46px;
  width: 100%;
  max-height: min(226px, 34dvh);
  place-items: center;
  cursor: zoom-in;
  border-radius: inherit;
  background: var(--input);
  overflow: hidden;
}
.thumbnail img {
  display: block;
  max-width: 100%;
  min-width: 0;
  max-height: min(226px, 34dvh);
  object-fit: contain;
}
.pending:not(.measured) {
  width: min(270px, 100%);
}
.pending .thumbnail {
  color: var(--muted);
  cursor: default;
}
.pending .thumbnail:enabled {
  color: var(--blue);
  font: 14px var(--ui-font);
  cursor: pointer;
  text-decoration: underline;
}
.pending:not(.measured) .thumbnail {
  height: min(145px, 24dvh);
}
.pending img {
  position: absolute;
  visibility: hidden;
}
.toggle,
.zoom {
  position: absolute;
  right: 5px;
  display: flex;
  justify-content: center;
  align-items: center;
  background: color-mix(in srgb, var(--side-bg) 92%, transparent);
  color: var(--ink);
  border-radius: var(--round);
  box-shadow: 0 1px 4px #0003;
  width: 29px;
  height: 29px;
}
.toggle {
  top: 5px;
}
.toggle:hover {
  color: var(--mint);
  background: var(--side-bg);
}
.toggle .lucide {
  width: 16px;
  height: 16px;
}
.zoom {
  bottom: 5px;
  left: 5px;
  padding: 6px;
  opacity: 0;
}
.thumbnail:hover .zoom,
.thumbnail:focus-visible .zoom {
  opacity: 1;
}
.collapsed {
  margin-block: 3px;
}
.collapsed .toggle {
  position: static;
  width: auto;
  gap: 6px;
  padding: 4px 8px;
  font: 13px var(--ui-font);
  color: var(--blue);
  background: var(--raised);
  box-shadow: none;
}
@media (pointer: coarse) {
  .toggle {
    width: 36px;
    height: 36px;
  }
}
</style>
