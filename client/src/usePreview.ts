import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch, type Ref } from 'vue'
import { previewImage } from './api.ts'
import { previewHistory, type Preview } from './previews.ts'

const history = previewHistory(() => sessionStorage)

// Reuse geometry across chat switches. No URLs, pixels or remote page data
// need to outlive the mounted card.
const dimensions = new Map<string, { width: number; height: number }>()
export function useImageSize(id: string) {
  const size = ref(dimensions.get(id))
  const frame = computed(() => {
    if (!size.value) return
    const { width, height } = size.value
    const ratio = width / height
    return {
      width: `min(100%,${width}px,${226 * ratio}px,${34 * ratio}dvh)`,
      aspectRatio: `${width}/${height}`,
    }
  })
  function measure(image: HTMLImageElement) {
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) return
    size.value = { width, height }
    dimensions.delete(id)
    dimensions.set(id, size.value)
    if (dimensions.size > 512) dimensions.delete(dimensions.keys().next().value!)
  }
  return { frame, measure }
}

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
    let release: number | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        const near = entries.at(-1)?.isIntersecting ?? false
        window.clearTimeout(release)
        // Avoid immediately refetching a preview when scrolling back a line.
        if (near || video) visible.value = near
        else if (visible.value)
          release = window.setTimeout(() => {
            visible.value = false
          }, 1500)
      },
      { root: node.closest('[role="log"]'), rootMargin: video ? '80px 0px' : '400px 0px' },
    )
    observer.observe(node)
    cleanup(() => {
      observer.disconnect()
      window.clearTimeout(release)
    })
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
  let original: Blob | undefined

  // The full viewer owns its URL independently of the offscreen thumbnail.
  function fullSize() {
    return original ? URL.createObjectURL(original) : source.value
  }

  function release() {
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
    source.value = ''
    original = undefined
  }

  function unavailable() {
    failed.value = true
    release()
  }

  watch(enabled, async (load, _, cleanup) => {
    if (!load) return release()
    if (source.value || unavailableImage.value) return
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
      else {
        original = blob
        source.value = URL.createObjectURL(blob)
      }
    } catch {
      if (!request.signal.aborted) unavailable()
    }
  })
  onBeforeUnmount(release)
  return { source, failed: unavailableImage, unavailable, fullSize }
}
