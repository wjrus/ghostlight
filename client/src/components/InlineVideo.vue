<script setup lang="ts">
import { ChevronDown, ChevronUp, RefreshCw, Video } from '@lucide/vue'
import { ref, watch } from 'vue'
import { previewVideo } from '../api.ts'
import { mediaSize, recordSize } from '../mediaSize.ts'
import { usePreview, type PreviewProps } from '../usePreview.ts'

const props = defineProps<PreviewProps>()
const { collapsed, active, toggle } = usePreview(props)
const player = ref<HTMLVideoElement>()
const source = ref('')
const failed = ref(false)
const reserved = mediaSize(props.previewId)
const ratio = ref(reserved ? reserved.width / reserved.height : 16 / 9)

// Keep the frame in place while an offscreen clip releases its source.
function measure(event: Event) {
  const video = player.value
  if (!video || event.target !== video || !video.hasAttribute('src')) return
  const { videoWidth: width, videoHeight: height } = video
  if (!width || !height) return
  ratio.value = width / height
  recordSize(props.previewId, width, height)
}

function unavailable(event: Event) {
  // Discard delayed errors from a player we released on collapse or scroll.
  const video = player.value
  if (video && event.target === video && video.hasAttribute('src')) failed.value = true
}

watch([active, failed], async ([load, error], _, cleanup) => {
  if (!load || error) return
  const request = new AbortController()
  cleanup(() => {
    request.abort()
    const video = player.value
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
    source.value = ''
  })
  try {
    const media = await previewVideo(props.preview.url, request.signal)
    if (request.signal.aborted) return
    if (media) source.value = typeof media === 'string' ? media : URL.createObjectURL(media)
    else failed.value = true
  } catch {
    if (!request.signal.aborted) failed.value = true
  }
})
</script>

<template>
  <figure
    ref="tile"
    class="inline-video"
    :class="{ collapsed, unavailable: failed && !collapsed }"
    :style="{ '--video-ratio': ratio }"
  >
    <template v-if="failed && !collapsed">
      <span class="grow" role="status">Video unavailable</span>
      <button class="quiet" type="button" aria-label="Retry video preview" @click="failed = false">
        <RefreshCw aria-hidden="true" /> Retry
      </button>
    </template>
    <div v-else-if="!collapsed" class="player">
      <video
        v-if="source"
        ref="player"
        :src="source"
        aria-label="Shared video"
        controls
        playsinline
        preload="metadata"
        @loadedmetadata="measure"
        @resize="measure"
        @error="unavailable"
      ></video>
      <Video v-else aria-hidden="true" />
    </div>
    <button
      class="toggle"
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
  --height-limit: clamp(220px, 50dvh, 480px);
  position: relative;
  min-width: 0;
  margin-block: 6px 4px;
}
.inline-video:not(.collapsed) {
  width: min(100%, 360px);
}
.inline-video:not(.collapsed, .unavailable) {
  /* Leave room for native controls on unusually narrow clips. */
  max-width: max(120px, calc(var(--height-limit) * var(--video-ratio)));
}
.player {
  display: grid;
  place-items: center;
  aspect-ratio: var(--video-ratio);
  min-height: 110px;
  max-height: var(--height-limit);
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
.toggle {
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
.unavailable {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 5px 5px 12px;
  border-radius: var(--round);
  background: var(--input);
  color: var(--subtle);
  font: 14px/1.4 var(--ui-font);
  overflow-wrap: anywhere;
}
.unavailable .toggle {
  position: static;
  flex: none;
}
.collapsed .toggle {
  position: static;
  width: auto;
  padding-inline: 8px;
  gap: 6px;
  font: 13px var(--ui-font);
  color: var(--blue);
  background: var(--raised);
  box-shadow: none;
}
.toggle:hover {
  color: var(--mint);
  background: var(--side-bg);
}
button .lucide {
  width: 16px;
  height: 16px;
}
@media (pointer: coarse) {
  .toggle {
    width: 36px;
    height: 36px;
  }
}
</style>
