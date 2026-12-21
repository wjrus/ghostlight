<script setup lang="ts">
import { Image, LoaderCircle, X } from '@lucide/vue'
import { ref, watch } from 'vue'
import { imageLifetimes, imageSize, type ImageAttachment } from '../uploads.ts'

const props = defineProps<{ image: ImageAttachment; uploading: boolean }>()
const lifetime = defineModel<number>('lifetime', { default: 720 })
const emit = defineEmits<{ remove: [] }>()
const preview = ref('')

// Drafts follow their chat. Blob URLs exist only while the thumbnail is mounted.
watch(
  () => props.image,
  (image, _, onCleanup) => {
    if (image.state !== 'ready') return
    const url = URL.createObjectURL(image.blob)
    preview.value = url
    onCleanup(() => URL.revokeObjectURL(url))
  },
  { immediate: true },
)
</script>

<template>
  <div class="attachment row">
    <div class="thumbnail">
      <img v-if="image.state === 'ready'" :src="preview" alt="Image preview" />
      <Image v-else />
    </div>
    <div class="grow">
      <div role="status">
        <div v-if="uploading || image.state === 'preparing'" class="label row">
          <LoaderCircle class="progress" />
          {{ uploading ? 'Uploading image…' : 'Preparing image…' }}
        </div>
        <div v-else class="label">
          {{ image.type.slice(6).toUpperCase() }} · {{ image.width }} × {{ image.height }} ·
          {{ imageSize(image.blob.size) }}
        </div>
      </div>
      <label class="expiry small">
        <span>Anyone with the link can view for</span>
        <select v-model="lifetime" :disabled="uploading" aria-label="Image link lifetime">
          <option v-for="item in imageLifetimes" :key="item.hours" :value="item.hours">
            {{ item.label }}
          </option>
        </select>
      </label>
    </div>
    <button
      type="button"
      class="icon"
      aria-label="Remove image"
      title="Remove image (Esc)"
      :disabled="uploading"
      @click="emit('remove')"
    >
      <X />
    </button>
  </div>
</template>

<style scoped>
.attachment {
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
.label {
  margin-bottom: 2px;
  gap: 6px;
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
@media (max-width: 480px) {
  .thumbnail {
    width: 60px;
    height: 54px;
  }
  .attachment {
    gap: 7px;
  }
  .label,
  .small {
    font-size: 12px;
  }
}
</style>
