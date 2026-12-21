<script setup lang="ts">
import { ChevronLeft, ChevronRight, Images, RefreshCw } from '@lucide/vue'
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import type { UploadInfo } from '../../../contract.ts'
import { ApiError, errorText, get, post } from '../api.ts'
import { useConfirm } from '../useConfirm.ts'
import { expiredUploads, expirePreview } from '../usePreview.ts'
import { imageSize, validUploadUrl } from '../uploads.ts'
import Modal from './Modal.vue'

const ask = useConfirm()
const emit = defineEmits<{ close: [] }>()
const uploads = shallowRef<UploadInfo[]>([])
const loading = ref(false)
const removing = ref('')
const error = ref('')
const status = ref('')
const refresh = ref<HTMLButtonElement>()
const filter = ref('')
const page = ref(0)
const pageSize = 6
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const active = computed(() => uploads.value.filter((item) => !expiredUploads.has(item.name)))
const matches = computed(() => {
  const search = filter.value.trim()
  return search ? active.value.filter((item) => link(item).includes(search)) : active.value
})
const pages = computed(() => Math.ceil(matches.value.length / pageSize))
const visible = computed(() =>
  matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
)
watch(filter, () => (page.value = 0))
watch(pages, (count) => (page.value = Math.max(0, Math.min(page.value, count - 1))))

function link(item: UploadInfo) {
  return location.origin + '/uploads/' + item.name
}

async function load() {
  if (loading.value || removing.value) return
  loading.value = true
  error.value = status.value = ''
  try {
    const data = await get('uploads')
    uploads.value = data.uploads.filter((item) => validUploadUrl(link(item), location.origin))
    page.value = 0
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

async function expire(item: UploadInfo) {
  if (loading.value || removing.value) return
  const approved = await ask({
    title: 'Expire image link?',
    message:
      'This permanently deletes the image you uploaded on ' +
      date.format(item.uploadedAt) +
      '. The link will stop working. Chat messages and downloaded copies will remain.',
    action: 'Expire link',
    danger: true,
  })
  if (!approved || !active.value.includes(item)) return
  error.value = status.value = ''
  removing.value = item.name
  try {
    await post('expire-upload', { name: item.name })
    status.value = 'Link expired and image deleted.'
  } catch (reason) {
    if (!(reason instanceof ApiError && reason.status === 404)) {
      error.value = errorText(reason)
      return
    }
    status.value = 'This image was already unavailable.'
  } finally {
    removing.value = ''
  }
  expirePreview(item.name)
  await nextTick()
  refresh.value?.focus()
}

onMounted(load)
</script>

<template>
  <Modal title="Uploaded media" @close="emit('close')">
    <div class="stack media">
      <p class="note">
        Anyone with a link can view the image for up to 30 days. Expire a link early to delete the
        image from this server.
      </p>
      <div class="row">
        <h3 class="eyebrow grow">
          {{
            loading
              ? 'Loading…'
              : active.length + (active.length === 1 ? ' active link' : ' active links')
          }}
        </h3>
        <button
          ref="refresh"
          class="quiet"
          type="button"
          :disabled="loading || !!removing"
          @click="load"
        >
          <RefreshCw /> Refresh
        </button>
      </div>
      <input
        v-if="active.length > 1 || filter"
        v-model="filter"
        type="search"
        class="control"
        aria-label="Find an upload by link"
        placeholder="Paste a link to find an upload"
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
        maxlength="512"
      />
      <p v-if="error" role="alert" class="alert">{{ error }}</p>
      <p v-if="status" role="status" class="success">{{ status }}</p>
      <ul v-if="visible.length" aria-label="Uploaded images">
        <li v-for="(item, index) in visible" :key="item.name" class="row">
          <a
            class="thumbnail"
            :href="link(item)"
            target="_blank"
            rel="noreferrer"
            :aria-label="'Open image uploaded ' + date.format(item.uploadedAt) + ' in a new tab'"
          >
            <img :src="link(item)" alt="" loading="lazy" decoding="async" />
          </a>
          <div :id="'upload-' + index" class="grow">
            <div class="label">
              {{ item.name.split('.').at(-1)?.toUpperCase() }} · {{ imageSize(item.size) }}
            </div>
            <p class="small">Uploaded {{ date.format(item.uploadedAt) }}</p>
            <p class="small">Expires {{ date.format(item.expiresAt) }}</p>
          </div>
          <button
            type="button"
            class="quiet danger"
            :aria-describedby="'upload-' + index"
            :disabled="loading || !!removing"
            @click="expire(item)"
          >
            {{ removing === item.name ? 'Expiring…' : 'Expire link' }}
          </button>
        </li>
      </ul>
      <p v-else-if="!loading && !error" class="empty note">
        <Images />
        {{ active.length ? 'No uploads match that link.' : 'No active uploads.' }}
      </p>
      <div v-if="pages > 1" class="row pager">
        <button class="quiet" type="button" :disabled="page === 0" @click="page--">
          <ChevronLeft /> Newer
        </button>
        <span class="small" role="status">{{ page + 1 }} of {{ pages }}</span>
        <button class="quiet" type="button" :disabled="page >= pages - 1" @click="page++">
          Older <ChevronRight />
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.media {
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
ul {
  padding: 0;
  margin: 0;
}
li {
  padding: 14px 0;
  border-top: 1px solid var(--line);
}
.thumbnail {
  flex: none;
  display: grid;
  width: 88px;
  height: 68px;
  background: var(--input);
  border-radius: var(--round);
  overflow: hidden;
}
.thumbnail img {
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  object-fit: contain;
}
.label {
  margin-bottom: 3px;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 24px 0;
}
.empty .lucide {
  width: 30px;
  height: 30px;
}
.pager {
  justify-content: space-between;
}
@media (max-width: 520px) {
  li.row {
    display: grid;
    grid-template-columns: 74px minmax(0, 1fr);
    column-gap: 14px;
    row-gap: 4px;
  }
  .thumbnail {
    width: 74px;
    height: 74px;
  }
  li button {
    grid-column: 2;
    justify-self: start;
    margin-left: -9px;
  }
}
</style>
