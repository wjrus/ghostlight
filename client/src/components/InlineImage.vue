<script setup lang="ts">
import { ChevronDown, ChevronUp, Image as ImageIcon, ZoomIn } from '@lucide/vue'
import { ref, watch } from 'vue'
import { useImageSize, usePreview, usePreviewImage, type PreviewProps } from '../usePreview.ts'

const props = defineProps<PreviewProps>()
const emit = defineEmits<{ view: [src: string] }>()
const { collapsed, active, toggle } = usePreview(props)
const { source, failed, unavailable, fullSize } = usePreviewImage(props.preview, active)
const { frame, measure } = useImageSize(props.previewId)
const ready = ref(false)
watch(source, () => {
  ready.value = false
})
function loaded(event: Event) {
  measure(event.target as HTMLImageElement)
  ready.value = true
}
</script>

<template>
  <figure
    v-if="!failed"
    ref="tile"
    class="inline-image"
    :style="!collapsed && frame ? { width: frame.width } : undefined"
    :class="{ pending: !ready && !collapsed, measured: !!frame, collapsed }"
  >
    <button
      v-show="!collapsed"
      type="button"
      class="thumbnail"
      :style="frame"
      :disabled="!ready"
      :aria-hidden="!ready"
      title="View full image"
      aria-label="View full image"
      @click="emit('view', fullSize())"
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
      <ImageIcon v-if="!ready" />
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
  min-width: 0;
  margin-block: 6px 4px;
  border-radius: var(--round);
}
.thumbnail {
  position: relative;
  display: grid;
  min-height: 46px;
  min-width: 62px;
  max-width: 100%;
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
  width: 100%;
  color: var(--muted);
  cursor: default;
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
