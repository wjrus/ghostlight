<script setup lang="ts">
import { Image, Link, Video } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import type { Message } from '../../../contract.ts'
import { errorText, get } from '../api.ts'
import type { Address } from '../chat.ts'
import { sharedLinks, type LinkKind } from '../history-tools.ts'
import type { PreviewPreferences } from '../previews.ts'
import InlineImage from './InlineImage.vue'
import InlineLink from './InlineLink.vue'
import InlineVideo from './InlineVideo.vue'
import Modal from './Modal.vue'

const props = defineProps<{ address: Address; preferences: PreviewPreferences }>()
const emit = defineEmits<{ close: []; jump: [id: number]; view: [src: string] }>()
const categories = [
  { kind: 'all', label: 'All links', icon: Link },
  { kind: 'image', label: 'Images', icon: Image },
  { kind: 'video', label: 'Videos', icon: Video },
] as const
const query = ref('')
const kind = ref<LinkKind>('all')
const cursors = shallowRef<number[]>([])
const next = ref<number>()
const messages = shallowRef<Message[]>([])
const failed = ref('')
const loading = ref(false)
const retry = ref(0)
const results = ref<HTMLElement>()

function entries(page: Message[]) {
  return page.flatMap((message) => {
    const { caption, links } = sharedLinks(message.text, location.origin, props.preferences)
    const items = links.filter((item) => kind.value === 'all' || kind.value === item.kind)
    return items.length ? [{ message, caption, items }] : []
  })
}
const rows = computed(() => entries(messages.value))

watch([query, kind], () => {
  cursors.value = []
})
watch(
  [query, kind, cursors, retry],
  ([text], previous, cleanup) => {
    const pending = new AbortController()
    messages.value = []
    next.value = undefined
    failed.value = ''
    loading.value = true
    if (results.value) results.value.scrollTop = 0

    async function load() {
      try {
        const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(15000)])
        let before = cursors.value.at(-1)
        // Skip a few empty pages for a sparse category, then offer manual
        // paging. The only requests here are same-origin history lookups.
        for (let page = 0; page < 4; page++) {
          const result = await get(
            'history',
            {
              ...props.address,
              links: '1',
              q: text.trim(),
              ...(before && { before: String(before) }),
            },
            signal,
          )
          if (pending.signal.aborted) return
          before = result.hasMore ? result.messages[0]?.id : undefined
          if (!before || page === 3 || entries(result.messages).length) {
            messages.value = result.messages.reverse()
            next.value = before
            return
          }
        }
      } catch (error) {
        if (!pending.signal.aborted) failed.value = errorText(error)
      } finally {
        if (!pending.signal.aborted) loading.value = false
      }
    }
    const timer = setTimeout(() => void load(), previous.length && previous[0] !== text ? 250 : 0)
    cleanup(() => {
      clearTimeout(timer)
      pending.abort()
    })
  },
  { immediate: true },
)
</script>

<template>
  <Modal title="Links &amp; media" size="large" @close="emit('close')">
    <div class="filters row">
      <div class="categories row">
        <button
          v-for="item in categories"
          :key="item.kind"
          class="quiet"
          type="button"
          :aria-pressed="kind === item.kind"
          @click="kind = item.kind"
        >
          <component :is="item.icon" /> {{ item.label }}
        </button>
      </div>
      <input
        v-model="query"
        class="control grow"
        aria-label="Filter links and messages"
        type="search"
        maxlength="256"
        placeholder="Filter links and messages…"
        autocomplete="off"
      />
    </div>
    <p class="note">Shared in {{ address.target }}. Previews load only when opened.</p>
    <div v-if="failed" class="row">
      <p class="alert grow" role="alert">{{ failed }}</p>
      <button class="quiet" type="button" @click="retry++">Try again</button>
    </div>
    <div ref="results" class="shared" :aria-busy="loading">
      <p v-if="loading" role="status">Loading links…</p>
      <p v-else-if="!rows.length && !failed" role="status">
        {{ next || cursors.length ? 'No matching links on this page.' : 'No matching links.' }}
      </p>
      <article v-for="{ message, caption, items } in rows" :key="message.id">
        <header class="row">
          <div class="grow truncate">
            <strong>{{ message.nick }}</strong>
            <time class="muted" :datetime="new Date(message.time).toISOString()">{{
              new Date(message.time).toLocaleString()
            }}</time>
          </div>
          <button type="button" class="quiet" @click="emit('jump', message.id)">
            View message
          </button>
        </header>
        <p v-if="caption" class="caption" dir="auto">{{ caption }}</p>
        <div v-for="{ url, host, preview } in items" :key="url" class="resource">
          <a :href="url" dir="ltr" target="_blank" rel="noopener noreferrer" :title="url">
            <strong>{{ host }}</strong>
            <span class="truncate">{{ url }}</span>
          </a>
          <template v-if="preview">
            <InlineLink
              v-if="preview.kind === 'page'"
              :preview="preview"
              :preview-id="'browse.' + message.id + '.' + preview.ordinal"
              :start-collapsed="true"
              :thumbnails="preferences.imagePreviews && preferences.externalPreviews"
            />
            <InlineVideo
              v-else-if="preview.kind === 'video'"
              :preview="preview"
              :preview-id="'browse.' + message.id + '.' + preview.ordinal"
              :start-collapsed="true"
            />
            <InlineImage
              v-else
              :preview="preview"
              :preview-id="'browse.' + message.id + '.' + preview.ordinal"
              :start-collapsed="true"
              @view="emit('view', $event)"
            />
          </template>
        </div>
      </article>
    </div>
    <div v-if="next || cursors.length" class="pages row">
      <button
        type="button"
        class="quiet"
        :disabled="!cursors.length || loading"
        @click="cursors = cursors.slice(0, -1)"
      >
        Newer links
      </button>
      <button
        type="button"
        class="quiet"
        :disabled="!next || loading"
        @click="cursors = [...cursors, next!]"
      >
        Earlier links
      </button>
    </div>
  </Modal>
</template>

<style scoped>
.filters {
  flex-wrap: wrap;
}
.filters input {
  flex-basis: 200px;
}
.categories {
  gap: 2px;
}
.categories .quiet {
  gap: 6px;
}
.categories .quiet[aria-pressed='true'] {
  color: var(--mint);
  background: var(--highlight);
}
.note {
  margin-block: 11px 16px;
  overflow-wrap: anywhere;
}
.shared {
  overflow: auto;
  overscroll-behavior: contain;
  max-height: 54dvh;
  min-height: 120px;
  scrollbar-gutter: stable;
}
article {
  padding-block: 10px;
  border-top: 1px solid var(--line);
}
header time {
  margin-inline-start: 8px;
  font-size: 13px;
}
header .quiet {
  color: var(--mint);
}
.caption {
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}
.resource {
  margin-top: 6px;
}
.resource a {
  display: block;
  color: var(--blue);
  overflow-wrap: anywhere;
}
.resource .truncate {
  display: block;
  font-size: 13px;
}
.pages {
  justify-content: space-between;
  padding-top: 8px;
}
@media (max-width: 480px) {
  .categories .quiet {
    font-size: 13px;
    padding-inline: 6px;
  }
  .categories .lucide {
    width: 15px;
  }
  header time {
    display: block;
    margin-inline-start: 0;
  }
}
</style>
