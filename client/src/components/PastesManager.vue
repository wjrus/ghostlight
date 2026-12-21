<script setup lang="ts">
import { ChevronLeft, ChevronRight, Copy, FileText, RefreshCw } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { pasteName, type UploadInfo } from '../../../contract.ts'
import { ApiError, errorText, get, post, pasteLink } from '../api.ts'
import { imageSize } from '../uploads.ts'
import { useConfirm } from '../useConfirm.ts'
import Modal from './Modal.vue'

const ask = useConfirm()
const emit = defineEmits<{ close: [] }>()
const pastes = shallowRef<UploadInfo[]>([])
const filter = ref('')
const page = ref(0)
const pageSize = 5
const loading = ref(false)
const removing = ref('')
const error = ref('')
const status = ref('')
const refresh = ref<HTMLButtonElement>()
const date = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' })
const size = (bytes: number) => (bytes < 1024 ? bytes + ' B' : imageSize(bytes))
const total = computed(() => size(pastes.value.reduce((sum, item) => sum + item.size, 0)))
const link = (item: UploadInfo) => pasteLink(item.name)
const matches = computed(() =>
  pastes.value.filter(
    (item) =>
      link(item).includes(filter.value.trim()) ||
      (location.origin + '/uploads/' + item.name).includes(filter.value.trim()),
  ),
)
const pages = computed(() => Math.ceil(matches.value.length / pageSize))
const visible = computed(() =>
  matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize),
)
watch(filter, () => (page.value = 0))
watch(pages, (count) => (page.value = Math.max(0, Math.min(page.value, count - 1))))

async function load() {
  if (loading.value || removing.value) return
  loading.value = true
  error.value = status.value = ''
  try {
    const data = await get('pastes')
    pastes.value = data.pastes.filter((item) => pasteName.test(item.name))
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

async function copy(item: UploadInfo) {
  error.value = status.value = ''
  try {
    await navigator.clipboard.writeText(link(item))
    status.value = 'Link copied.'
  } catch {
    error.value = 'Clipboard access unavailable. Copy the link from the paste name.'
  }
}

async function expire(item: UploadInfo) {
  if (loading.value || removing.value) return
  const approved = await ask({
    title: 'Expire paste link?',
    message:
      'This permanently deletes the paste you shared on ' +
      date.format(item.uploadedAt) +
      '. The link will stop working. Chat messages and downloaded copies will remain.',
    action: 'Expire link',
    danger: true,
  })
  if (!approved || loading.value || !pastes.value.some((paste) => paste.name === item.name)) return
  removing.value = item.name
  try {
    error.value = status.value = ''
    await post('expire-paste', { name: item.name })
    status.value = 'Link expired and paste deleted.'
  } catch (reason) {
    if (!(reason instanceof ApiError && reason.status === 404)) {
      error.value = errorText(reason)
      return
    }
    status.value = 'This paste was already unavailable.'
  } finally {
    removing.value = ''
  }
  pastes.value = pastes.value.filter((paste) => paste.name !== item.name)
  await nextTick()
  refresh.value?.focus()
}
onMounted(() => {
  void load()
  window.addEventListener('focus', load)
})
onBeforeUnmount(() => window.removeEventListener('focus', load))
</script>
<template>
  <Modal title="Shared pastes" @close="emit('close')">
    <div class="stack pastes">
      <p class="note">
        Anyone with a link can read the paste. Expiring a link deletes the text from this server.
        Messages and downloaded copies remain.
      </p>
      <div class="row">
        <h3 class="grow">
          {{
            loading
              ? 'Loading…'
              : pastes.length + (pastes.length === 1 ? ' paste' : ' pastes') + ' · ' + total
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
        v-if="pastes.length > 1 || filter"
        v-model="filter"
        class="control"
        type="search"
        aria-label="Find a paste by link"
        placeholder="Find a paste by link"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        maxlength="512"
      />
      <p v-if="error" role="alert" class="alert">{{ error }}</p>
      <p v-if="status" role="status" class="success">{{ status }}</p>
      <ul v-if="visible.length" aria-label="Active pastes">
        <li v-for="(item, index) in visible" :key="item.name" class="row">
          <div :id="'paste-' + index" class="grow">
            <a :href="link(item)" target="_blank" rel="noreferrer noopener" class="row"
              ><FileText />{{ item.name.slice(0, 6) }}…{{ item.name.slice(-8) }}
              <span class="small">{{ size(item.size) }}</span></a
            >
            <p class="small">Shared {{ date.format(item.uploadedAt) }}</p>
            <p class="small">Expires {{ date.format(item.expiresAt) }}</p>
          </div>
          <div class="row buttons">
            <button
              type="button"
              class="icon"
              title="Copy link"
              aria-label="Copy link"
              :aria-describedby="'paste-' + index"
              :disabled="!!removing"
              @click="copy(item)"
            >
              <Copy />
            </button>
            <button
              type="button"
              class="quiet danger"
              :aria-describedby="'paste-' + index"
              :disabled="loading || !!removing"
              @click="expire(item)"
            >
              {{ removing === item.name ? 'Expiring…' : 'Expire link' }}
            </button>
          </div>
        </li>
      </ul>
      <p v-else-if="!loading && !error" class="note">
        {{ pastes.length ? 'No pastes match that link.' : 'No active pastes.' }}
      </p>
      <div v-if="pages > 1" class="row pager">
        <button type="button" class="quiet" :disabled="!page" @click="page--">
          <ChevronLeft />Newer
        </button>
        <span class="small" role="status">{{ page + 1 }} of {{ pages }}</span>
        <button type="button" class="quiet" :disabled="page + 1 >= pages" @click="page++">
          Older<ChevronRight />
        </button>
      </div>
    </div>
  </Modal>
</template>
<style scoped>
.pastes {
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
ul {
  padding: 0;
}
li {
  padding: 12px 0;
  border-top: 1px solid var(--line);
}
a {
  width: fit-content;
  margin-bottom: 4px;
}
.buttons {
  gap: 12px;
}
.pager {
  justify-content: space-between;
}
@media (max-width: 510px) {
  li.row {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }
  .buttons {
    align-self: stretch;
    justify-content: space-between;
  }
}
</style>
