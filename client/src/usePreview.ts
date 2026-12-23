import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch, type Ref } from 'vue'
import { ApiError, previewImage } from './api.ts'
import { mediaSize, recordMiss, recordSize } from './mediaSize.ts'
import { previewHistory, type Preview } from './previews.ts'
import { uploadPrefix } from './uploads.ts'

const history = previewHistory(() => sessionStorage)

// Reuse geometry across chat switches. No URLs, pixels or remote page data
// need to outlive the mounted card.
export function useImageSize(id: string) {
  const size = ref(mediaSize(id))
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
    recordSize(id, width, height)
  }
  return { frame, measure }
}

// A connected tab may already have the pixels in memory when the owner
// expires a link. Hide those previews too, leaving the IRC message intact.
export const expiredUploads = reactive(new Set<string>())

export function expirePreview(name: string, shareId?: string) {
  expiredUploads.add(uploadPrefix(location.origin, shareId) + name)
  if (expiredUploads.size > 2048) expiredUploads.delete(expiredUploads.values().next().value!)
}

export function expiredPreview(url: string) {
  return expiredUploads.has(url.split(/[?#]/, 1)[0]!)
}

export interface PreviewProps {
  preview: Preview
  previewId: string
  startCollapsed: boolean
}

export function usePreview(props: PreviewProps, player?: Ref<HTMLVideoElement | undefined>) {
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
        // Pause a departing clip immediately but let a brief scroll or
        // resize keep its player and playback position. Cancel queued
        // video loads without waiting for a player to mount.
        const clip = player?.value
        if (near || (video && !clip)) visible.value = near
        else if (visible.value) {
          clip?.pause()
          release = window.setTimeout(
            () => {
              visible.value = false
            },
            video ? 750 : 1500,
          )
        }
      },
      { root: node.closest('[role="log"]'), rootMargin: video ? '80px 0px' : '400px 0px' },
    )
    observer.observe(node)
    cleanup(() => {
      observer.disconnect()
      observer.takeRecords()
      window.clearTimeout(release)
    })
  })

  function toggle() {
    collapsed.value = !collapsed.value
    history.set(props.previewId, collapsed.value)
  }

  return { collapsed, active, toggle, tile }
}

export function retryablePreview(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status === 409 ||
    error.status === 429 ||
    error.status >= 500
  )
}

export function usePreviewImage(
  { preview, previewId }: PreviewProps,
  enabled: Ref<boolean>,
  refreshCard?: (signal: AbortSignal) => Promise<boolean>,
) {
  const source = ref('')
  const failed = ref(false)
  const retry = ref(false)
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

  function unavailable(event?: Event) {
    if (event && (!enabled.value || (event.target as HTMLImageElement).src !== source.value)) return
    // Even a validated image container can fail in the browser's decoder.
    if (event && preview.kind !== 'upload') retry.value = true
    else failed.value = true
    release()
  }

  async function loadImage(signal: AbortSignal) {
    if (!refreshCard) return previewImage(preview.url, signal)
    try {
      return await previewImage(preview.url, signal, 'link-thumbnail')
    } catch (error) {
      // A mounted card can outlive the proxy's page metadata. Refresh it
      // once before asking for the newly advertised thumbnail.
      if (!(error instanceof ApiError) || error.status !== 409 || signal.aborted) throw error
      if (await refreshCard(signal)) return previewImage(preview.url, signal, 'link-thumbnail')
      return undefined
    }
  }

  watch([enabled, retry], async ([load, waiting], _, cleanup) => {
    if (!load) return release()
    if (waiting || source.value || unavailableImage.value) return
    if (preview.kind === 'upload') {
      source.value = preview.url
      return
    }
    const request = new AbortController()
    cleanup(() => request.abort())
    try {
      const blob = await loadImage(request.signal)
      if (request.signal.aborted) return
      if (!blob) {
        if (preview.kind === 'external') recordMiss(previewId)
        unavailable()
      } else {
        original = blob
        source.value = URL.createObjectURL(blob)
      }
    } catch (error) {
      if (request.signal.aborted) return
      if (retryablePreview(error)) retry.value = true
      else unavailable()
    }
  })
  onBeforeUnmount(release)
  return { source, failed: unavailableImage, unavailable, retry, fullSize }
}
