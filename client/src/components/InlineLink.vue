<script setup lang="ts">
import { ChevronDown, ChevronUp, ExternalLink, Link2 } from '@lucide/vue'
import { computed, ref, shallowRef, useId, watch } from 'vue'
import type { LinkCard } from '../../../previews.ts'
import { previewPage } from '../api.ts'
import { mediaSize, recentMiss, recordMiss, recordSize } from '../mediaSize.ts'
import { retryablePreview, usePreview, usePreviewImage, type PreviewProps } from '../usePreview.ts'

const props = defineProps<PreviewProps & { thumbnails: boolean }>()
const { active, collapsed, toggle, tile } = usePreview(props)
const reserved = mediaSize(props.previewId)
const card = shallowRef<LinkCard>()
const failed = ref(!collapsed.value && recentMiss(props.previewId))
const retry = ref(false)
const hostId = useId()
// Always display the destination in ASCII, never a site name from the page.
const host = new URL(props.preview.url).host
const thumbnail = computed(() => active.value && props.thumbnails && !!card.value?.thumbnail)
const {
  source,
  unavailable,
  failed: unavailableThumbnail,
  retry: retryThumbnail,
} = usePreviewImage(props, thumbnail, async (signal) => {
  const result = await previewPage(props.preview.url, signal)
  if (signal.aborted || !result) return false
  card.value = result
  return result.thumbnail
})

watch(
  [tile, card, collapsed],
  ([node, content, hidden], _, cleanup) => {
    if (!node || !content || hidden) return
    const observer = new ResizeObserver(() => {
      recordSize(props.previewId, node.offsetWidth, node.offsetHeight)
    })
    observer.observe(node)
    cleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)

watch([active, retry], async ([load, waiting], _, cleanup) => {
  if (!load || waiting || failed.value || card.value) return
  const request = new AbortController()
  cleanup(() => request.abort())
  try {
    const result = await previewPage(props.preview.url, request.signal)
    if (request.signal.aborted) return
    if (result) card.value = result
    else {
      recordMiss(props.previewId)
      failed.value = true
    }
  } catch (error) {
    if (request.signal.aborted) return
    if (retryablePreview(error)) retry.value = true
    else failed.value = true
  }
})
</script>

<template>
  <article
    v-if="!failed"
    ref="tile"
    class="link-card"
    :class="{ collapsed }"
    :style="!card && !collapsed && reserved ? { minHeight: reserved.height + 'px' } : undefined"
    :aria-labelledby="hostId"
  >
    <div class="host-row">
      <Link2 v-if="collapsed" /><ExternalLink v-else />
      <bdi :id="hostId" dir="ltr" class="link-host">{{ host }}</bdi>
    </div>
    <button
      class="toggle"
      type="button"
      :aria-expanded="!collapsed"
      :aria-label="collapsed ? 'Show link preview' : 'Hide link preview'"
      :title="collapsed ? 'Show link preview' : 'Hide link preview'"
      :aria-describedby="hostId"
      @click="toggle"
    >
      <ChevronDown v-if="collapsed" /><ChevronUp v-else />
    </button>
    <template v-if="!collapsed">
      <a
        v-if="card"
        class="link-content"
        :href="preview.url"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span class="grow">
          <strong v-if="card.title" class="link-title"
            ><bdi>{{ card.title }}</bdi></strong
          >
          <span v-if="card.description" class="link-description"
            ><bdi>{{ card.description }}</bdi></span
          >
        </span>
        <span v-if="thumbnails && card.thumbnail && !unavailableThumbnail" class="thumbnail">
          <img
            v-if="source"
            :src="source"
            alt="Link thumbnail"
            decoding="async"
            referrerpolicy="no-referrer"
            @error="unavailable"
          />
        </span>
      </a>
      <div v-else-if="!retry" class="loading" :class="{ measured: reserved }" aria-hidden="true">
        <span></span><span></span>
      </div>
      <button v-if="retry" type="button" class="quiet retry" @click="retry = false">
        Retry link preview
      </button>
      <button
        v-else-if="thumbnails && retryThumbnail"
        type="button"
        class="thumbnail retry"
        aria-label="Retry thumbnail"
        title="Retry thumbnail"
        @click="retryThumbnail = false"
      >
        Retry
      </button>
    </template>
  </article>
</template>

<style scoped>
.link-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  width: min(465px, 100%);
  min-width: 0;
  margin-block: 6px 4px;
  padding: 3px 5px 10px 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-left: 3px solid var(--mint);
  border-radius: var(--round);
  font: 14px/1.4 var(--ui-font);
  text-align: left;
}
.host-row {
  min-width: 0;
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--muted);
}
.host-row .lucide {
  width: 13px;
  height: 13px;
}
.link-host {
  color: var(--subtle);
  overflow-wrap: anywhere;
  font-size: 12px;
  font-weight: 500;
}
.toggle {
  width: 32px;
  height: 30px;
  border-radius: var(--round);
  color: var(--subtle);
  display: grid;
  place-items: center;
}
.toggle:hover {
  background: var(--hover);
  color: var(--ink);
}
.link-content,
.loading,
.retry {
  grid-column: 1/-1;
  grid-row: 2;
  margin-right: 6px;
}
.retry {
  justify-self: start;
  color: var(--blue);
}
.thumbnail.retry {
  place-self: start end;
  min-height: 24px;
  text-decoration: underline;
}
.link-content {
  display: flex;
  align-items: flex-start;
  gap: 13px;
  color: var(--subtle);
  text-decoration: none;
}
.link-title,
.link-description {
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}
.link-title {
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}
.link-title + .link-description {
  margin-top: 3px;
}
.link-content:hover .link-title,
.link-content:hover .link-description:first-child {
  color: var(--blue);
  text-decoration: underline;
}
.thumbnail {
  width: min(102px, 29%);
  aspect-ratio: 1.45;
  border-radius: calc(var(--round) * 0.75);
  flex: none;
  overflow: hidden;
}
.thumbnail img {
  display: block;
  object-fit: cover;
  width: 100%;
  height: 100%;
}
.loading {
  display: grid;
  gap: 9px;
  padding-block: 6px;
}
.loading.measured {
  gap: 3px;
  padding-block: 0;
}
.loading span {
  width: 60%;
  height: 10px;
  border-radius: var(--round);
  background: var(--line);
}
.loading span + span {
  width: 86%;
  height: 7px;
}
.collapsed {
  position: relative;
  width: fit-content;
  max-width: 100%;
  column-gap: 3px;
  margin-block: 3px;
  border: 0;
  padding: 0 2px 0 9px;
  background: var(--raised);
}
.collapsed .toggle::after {
  position: absolute;
  inset: 0;
  content: '';
}
.collapsed .host-row,
.collapsed .link-host {
  color: var(--blue);
}
@media (pointer: coarse) {
  .toggle {
    width: 36px;
    height: 36px;
  }
}
@media (max-width: 480px) {
  .link-card:not(.collapsed) {
    padding-left: 9px;
  }
  .link-content {
    gap: 9px;
  }
  .link-description {
    font-size: 13px;
  }
}
</style>
