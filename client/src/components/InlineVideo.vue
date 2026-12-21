<script setup lang="ts">
import { ChevronDown, ChevronUp, Video } from '@lucide/vue'
import { ref, watch } from 'vue'
import { previewVideo } from '../api.ts'
import { usePreview, type PreviewProps } from '../usePreview.ts'

const props = defineProps<PreviewProps>()
const { collapsed, active, toggle } = usePreview(props)
const player = ref<HTMLVideoElement>()
const source = ref('')
const failed = ref(false)

watch(active, async (load, _, cleanup) => {
  if (!load || failed.value) return
  const request = new AbortController()
  cleanup(() => {
    request.abort()
    const video = player.value
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    if (source.value) URL.revokeObjectURL(source.value)
    source.value = ''
  })
  try {
    const blob = await previewVideo(props.preview.url, request.signal)
    if (request.signal.aborted) return
    if (blob) source.value = URL.createObjectURL(blob)
    else failed.value = true
  } catch {
    if (!request.signal.aborted) failed.value = true
  }
})
</script>

<template>
  <figure v-if="!failed" ref="tile" class="inline-video" :class="{ collapsed }">
    <div v-if="!collapsed" class="player">
      <video
        v-if="source"
        ref="player"
        :src="source"
        aria-label="Shared video"
        controls
        playsinline
        preload="metadata"
        @error="failed = true"
      ></video>
      <Video v-else aria-hidden="true" />
    </div>
    <button
      type="button"
      :aria-expanded="!collapsed"
      :aria-label="collapsed ? 'Show video preview' : 'Hide video preview'"
      :title="collapsed ? 'Show video preview' : 'Hide video preview'"
      @click="toggle"
    >
      <template v-if="collapsed"><Video /> Video <ChevronDown /></template>
      <ChevronUp v-else />
    </button>
  </figure>
</template>

<style scoped>
.inline-video {
  position: relative;
  min-width: 0;
  margin-block: 6px 4px;
}
.inline-video:not(.collapsed) {
  width: min(100%, 360px);
}
.player {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  min-height: 110px;
  background: var(--input);
  color: var(--muted);
  overflow: hidden;
  border-radius: var(--round);
}
video {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
  background: black;
}
button {
  position: absolute;
  top: 5px;
  right: 5px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--round);
  background: color-mix(in srgb, var(--side-bg) 92%, transparent);
  color: var(--ink);
  box-shadow: 0 1px 4px #0003;
  width: 29px;
  height: 29px;
}
.collapsed button {
  position: static;
  width: auto;
  padding-inline: 8px;
  gap: 6px;
  font: 13px var(--ui-font);
  color: var(--blue);
  background: var(--raised);
  box-shadow: none;
}
button:hover {
  color: var(--mint);
  background: var(--side-bg);
}
button .lucide {
  width: 16px;
  height: 16px;
}
@media (pointer: coarse) {
  button {
    width: 36px;
    height: 36px;
  }
}
</style>
