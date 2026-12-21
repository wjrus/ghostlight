import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch, type Ref } from 'vue'
import { previewImage } from './api.ts'
import { previewHistory, type Preview } from './previews.ts'

const history = previewHistory(() => sessionStorage)

// A connected tab may already have the pixels in memory when the owner
// expires a link. Hide those previews too, leaving the IRC message intact.
export const expiredUploads = reactive(new Set<string>())

export function expirePreview(name: string) {
  expiredUploads.add(name)
  if (expiredUploads.size > 2048) expiredUploads.delete(expiredUploads.values().next().value!)
}

export function expiredPreview(url: string) {
  const prefix = location.origin + '/uploads/'
  return url.startsWith(prefix) && expiredUploads.has(url.slice(prefix.length).split('?')[0]!)
}

export interface PreviewProps {
  preview: Preview
  previewId: string
  startCollapsed: boolean
}

export function usePreview(props: PreviewProps) {
  const tile = useTemplateRef<HTMLElement>('tile')
  const collapsed = ref(props.startCollapsed || history.has(props.previewId))
  const visible = ref(false)
  const active = computed(() => visible.value && !collapsed.value)
  const video = props.preview.kind === 'video'

  watch(
    () => props.startCollapsed,
    (value) => {
      collapsed.value = value || history.has(props.previewId)
    },
  )
  watch([tile, collapsed], ([node, hidden], _, cleanup) => {
    visible.value = false
    if (!node || hidden) return
    const observer = new IntersectionObserver(
      (entries) => {
        // Keep large video blobs only near the viewport, even in long histories.
        if (video) visible.value = entries.at(-1)?.isIntersecting ?? false
        else if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          visible.value = true
        }
      },
      { root: node.closest('[role="log"]'), rootMargin: video ? '80px 0px' : '250px 0px' },
    )
    observer.observe(node)
    cleanup(() => observer.disconnect())
  })

  function toggle() {
    collapsed.value = !collapsed.value
    history.set(props.previewId, collapsed.value)
  }

  return { collapsed, active, toggle }
}

export function usePreviewImage(preview: Preview, enabled: Ref<boolean>) {
  const source = ref('')
  const failed = ref(false)
  const unavailableImage = computed(() => failed.value || expiredPreview(preview.url))

  function release() {
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
    source.value = ''
  }

  function unavailable() {
    failed.value = true
    release()
  }

  watch(enabled, async (load, _, cleanup) => {
    if (!load || source.value || unavailableImage.value) return
    if (preview.kind === 'upload') {
      source.value = preview.url
      return
    }
    const request = new AbortController()
    cleanup(() => request.abort())
    try {
      const route = preview.kind === 'page' ? 'link-thumbnail' : 'preview'
      const blob = await previewImage(preview.url, request.signal, route)
      if (request.signal.aborted) return
      if (!blob) unavailable()
      else source.value = URL.createObjectURL(blob)
    } catch {
      if (!request.signal.aborted) unavailable()
    }
  })
  onBeforeUnmount(release)
  return { source, failed: unavailableImage, unavailable }
}
