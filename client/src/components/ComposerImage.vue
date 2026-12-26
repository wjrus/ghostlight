<script setup lang="ts">
import { ChevronLeft, ChevronRight, Image, LoaderCircle, Pencil, X } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Draft } from '../composer.ts'
import { movePicture, pictures, selectPicture } from '../gallery.ts'
import { imageLifetimes, imageSize, type PreparedImage } from '../uploads.ts'
import EditImage from './EditImage.vue'

const props = defineProps<{ draft: Draft }>()
const emit = defineEmits<{ remove: []; select: [] }>()
const items = computed(() => pictures(props.draft))
const position = computed(() => props.draft.gallery?.index ?? 0)
const image = computed(() => props.draft.image)
const locked = computed(
  () => props.draft.busy || props.draft.preparingImages || props.draft.editingImage,
)
const previews = ref<string[]>([])
const lifetime = computed({
  get: () => props.draft.lifetime ?? 720,
  set: (hours: number) => {
    props.draft.lifetime = hours
  },
})

// Keep URLs attached to blobs, including when captions or order change.
const urls = new Map<Blob, string>()
watch(
  () => items.value.map((item) => (item.image.state === 'ready' ? item.image.blob : undefined)),
  (blobs) => {
    for (const [blob, url] of urls)
      if (!blobs.includes(blob)) {
        URL.revokeObjectURL(url)
        urls.delete(blob)
      }
    previews.value = blobs.map((blob) => {
      if (!blob) return ''
      const url = urls.get(blob) ?? URL.createObjectURL(blob)
      urls.set(blob, url)
      return url
    })
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  for (const url of urls.values()) URL.revokeObjectURL(url)
  props.draft.editingImage = undefined
})
function select(index: number) {
  selectPicture(props.draft, items.value, index)
  emit('select')
}
function finish(result?: PreparedImage) {
  if (result && image.value?.state === 'ready') {
    result.linkAt = image.value.linkAt
    props.draft.image = result
  }
  props.draft.editingImage = undefined
  emit('select')
}
</script>
<template>
  <div class="attachment" v-if="image">
    <div v-if="draft.gallery" class="group row" role="group" aria-label="Images in send order">
      <button
        type="button"
        v-for="(item, index) in items"
        :key="index"
        class="thumbnail"
        :aria-label="'Image ' + (index + 1) + ' of ' + items.length"
        :aria-pressed="position === index"
        :disabled="locked"
        :title="item.text"
        @click="select(index)"
      >
        <img :src="previews[index]" alt="" /><span>{{ index + 1 }}</span>
      </button>
      <div class="grow"></div>
      <button
        class="icon"
        type="button"
        aria-label="Move image earlier"
        title="Move image earlier"
        :disabled="locked || !position"
        @click="movePicture(draft, -1)"
      >
        <ChevronLeft />
      </button>
      <button
        class="icon"
        type="button"
        aria-label="Move image later"
        title="Move image later"
        :disabled="locked || position === items.length - 1"
        @click="movePicture(draft, 1)"
      >
        <ChevronRight />
      </button>
    </div>
    <div class="row info">
      <div v-if="!draft.gallery" class="thumbnail">
        <img v-if="image.state === 'ready'" :src="previews[0]" alt="Image preview" />
        <Image v-else />
      </div>
      <div class="grow">
        <div role="status">
          <div v-if="draft.busy || draft.preparingImages" class="label row">
            <LoaderCircle class="progress" />
            {{ draft.busy ? 'Sharing image…' : 'Preparing image…' }}
          </div>
          <div v-else-if="image.state === 'ready'" class="label">
            <b v-if="draft.gallery">Image {{ position + 1 }} · </b>
            {{ image.type.slice(6).toUpperCase() }} ·
            <span>{{ image.width }} × {{ image.height }}</span> ·
            <span>{{ imageSize(image.blob.size) }}</span>
          </div>
        </div>
        <a
          v-if="image.state === 'ready' && image.published"
          :href="image.published"
          class="small"
          target="_blank"
          rel="noopener noreferrer"
          >Uploaded link · Check before retrying</a
        >
        <label v-else class="expiry small">
          <span>Anyone with the link can view for</span>
          <select
            v-model="lifetime"
            class="control"
            :disabled="locked"
            aria-label="Image link lifetime"
          >
            <option v-for="item in imageLifetimes" :key="item.hours" :value="item.hours">
              {{ item.label }}
            </option>
          </select>
        </label>
      </div>
      <button
        v-if="image.state === 'ready' && !image.published"
        type="button"
        class="icon"
        title="Edit image"
        aria-label="Edit image"
        :disabled="locked"
        @click="draft.editingImage = true"
      >
        <Pencil />
      </button>
      <button
        type="button"
        class="icon"
        aria-label="Remove image"
        title="Remove image (Esc)"
        :disabled="locked"
        @click="emit('remove')"
      >
        <X />
      </button>
    </div>
    <EditImage
      v-if="draft.editingImage && image.state === 'ready'"
      :image="image"
      @apply="finish"
      @close="finish()"
    />
  </div>
</template>
<style scoped>
.attachment {
  max-height: max(48px, calc(var(--mobile-height, 100dvh) * 0.75 - var(--header) - 40px));
  overflow: auto;
  padding: 8px;
  border-bottom: 1px solid var(--edge);
  background: var(--panel);
  border-radius: inherit;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}
.thumbnail {
  width: 86px;
  height: 62px;
  display: grid;
  place-items: center;
  border-radius: var(--round);
  background: var(--input);
  overflow: hidden;
  color: var(--muted);
  flex: none;
}
.thumbnail img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  min-width: 0;
  min-height: 0;
}
.group {
  gap: 6px;
  margin-bottom: 6px;
}
.group .thumbnail {
  flex-shrink: 1;
  width: 60px;
  height: 44px;
  border: 2px solid transparent;
  position: relative;
}
.group .thumbnail[aria-pressed='true'] {
  border-color: var(--mint);
}
.thumbnail span {
  position: absolute;
  bottom: 0;
  left: 0;
  padding: 2px 4px;
  color: white;
  background: #000a;
  font-size: 11px;
}
.label {
  margin-bottom: 4px;
  gap: 6px;
}
.label span {
  white-space: nowrap;
}
.expiry {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
}
.expiry select {
  width: auto;
  padding: 3px 6px;
  min-height: 32px;
  font-size: inherit;
}
.progress {
  width: 15px;
  height: 15px;
  color: var(--mint);
}
@media (prefers-reduced-motion: no-preference) {
  .progress {
    animation: turn 1s linear infinite;
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
}
@container (max-width: 510px) {
  .thumbnail {
    width: 55px;
    height: 48px;
  }
  .group .thumbnail {
    width: min(13cqw, 55px);
    height: 38px;
  }
  .group {
    gap: 4px;
  }
  .info {
    flex-wrap: wrap;
    gap: 6px;
  }
  .info .grow {
    display: contents;
  }
  .info [role='status'] {
    flex: 1;
  }
  .label {
    margin-bottom: 0;
    text-wrap: balance;
  }
  .info .small {
    order: 1;
    flex-basis: 100%;
    justify-content: space-between;
  }
  .expiry select {
    min-height: 36px;
    font-size: 16px;
  }
  .label,
  .small {
    font-size: 12px;
  }
}
</style>
