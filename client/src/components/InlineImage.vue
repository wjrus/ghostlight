<script setup lang="ts">
import { ChevronDown, ChevronUp, Image as ImageIcon, ZoomIn } from '@lucide/vue'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { previewImage } from '../api.ts'
import type { Preview } from '../previews.ts'

const props = defineProps<{ image: Preview }>()
const emit = defineEmits<{ view: [src: string] }>()
const tile = ref<HTMLElement>()
const source = ref('')
const ready = ref(false)
const collapsed = ref(false)
const failed = ref(false)
let observer: IntersectionObserver | undefined
const request = new AbortController()

function release() {
  if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
  source.value = ''
}

function unavailable() {
  // A missing, expired or blocked preview must leave the actual link untouched.
  failed.value = true
  release()
}

async function load() {
  observer?.disconnect()
  const { kind, url } = props.image
  if (kind === 'upload') {
    source.value = url
    return
  }
  try {
    const blob = await previewImage(url, request.signal)
    if (request.signal.aborted) return
    if (!blob) unavailable()
    else source.value = URL.createObjectURL(blob)
  } catch {
    if (!request.signal.aborted) unavailable()
  }
}

onMounted(() => {
  if (!tile.value) return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void load()
    },
    { root: tile.value.closest('[role="log"]'), rootMargin: '250px 0px' },
  )
  observer.observe(tile.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  request.abort()
  release()
})
</script>

<template>
  <figure v-if="!failed" ref="tile" class="inline-image" :class="{ pending: !ready, collapsed }">
    <button
      v-show="!collapsed"
      type="button"
      class="thumbnail"
      :disabled="!ready"
      :aria-hidden="!ready"
      title="View full image"
      aria-label="View full image"
      @click="emit('view', source)"
    >
      <img
        v-if="source"
        :src="source"
        alt="Shared image"
        decoding="async"
        referrerpolicy="no-referrer"
        @load="ready = true"
        @error="unavailable"
      />
      <ImageIcon v-if="!ready" />
      <ZoomIn v-else class="zoom" />
    </button>
    <button
      v-if="ready"
      type="button"
      class="toggle"
      :aria-expanded="!collapsed"
      :aria-label="collapsed ? 'Show image preview' : 'Hide image preview'"
      :title="collapsed ? 'Show image preview' : 'Hide image preview'"
      @click="collapsed = !collapsed"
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
.pending {
  width: min(270px, 100%);
}
.pending .thumbnail {
  width: 100%;
  height: min(145px, 24dvh);
  color: var(--muted);
  cursor: default;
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
