import { computed, onBeforeUnmount, ref, useTemplateRef, watch, type Ref } from 'vue'
import { previewImage } from './api.ts'
import { previewHistory, type Preview } from './previews.ts'

const history = previewHistory(() => sessionStorage)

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
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          visible.value = true
        }
      },
      { root: node.closest('[role="log"]'), rootMargin: '250px 0px' },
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

  function release() {
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
    source.value = ''
  }

  function unavailable() {
    failed.value = true
    release()
  }

  watch(enabled, async (load, _, cleanup) => {
    if (!load || source.value || failed.value) return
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
  return { source, failed, unavailable }
}
