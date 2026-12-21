import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, type Ref } from 'vue'
import { useTranscriptWindow } from './useTranscriptWindow.ts'
import type { Position } from './reading.ts'

// The viewport follows the live edge or holds an explicit row in place.
// ResizeObserver runs for both delayed media and changes to the pane itself.
export function useReading(
  checkRead: () => void,
  save: () => void,
  timeline: Readonly<Ref<{ message: { id: number } }[]>>,
  initial?: Position,
) {
  const viewport = ref<HTMLDivElement>()
  const rows = useTemplateRef<HTMLElement>('rows')
  // A notification can jump into this chat before its first history page
  // arrives. Its saved anchor already describes where Return should land.
  const atBottom = ref(!initial)
  const hasNewer = ref(false)
  const below = ref(0)
  const pauseRead = ref(false)
  let observer: ResizeObserver | undefined
  let adjustedTop: number | undefined
  let anchor = initial
  const {
    target: pivot,
    height,
    rendered,
    reservation,
    updateFocus,
  } = useTranscriptWindow(rows, timeline, initial?.id, resize)

  function row(id: number) {
    return rows.value?.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
  }

  // A scroll event may fire after the next preview changes dimensions.
  // Remember the actual clamped position of every programmatic adjustment.
  function adjust(node: HTMLElement, top: number) {
    node.scrollTop = top
    adjustedTop = node.scrollTop
  }

  function visible(top: number) {
    const children = rows.value?.children
    if (!children?.length) return
    let start = 0
    let end = children.length
    while (start < end) {
      const mid = (start + end) >>> 1
      if (children[mid]!.getBoundingClientRect().bottom <= top) start = mid + 1
      else end = mid
    }
    return children[start] as HTMLElement | undefined
  }

  function position(): Position | undefined {
    if (atBottom.value) return
    return anchor
  }

  function onScroll(event?: Event) {
    const node = viewport.value
    if (!node || (event && node.scrollTop === adjustedTop)) return
    if (event) pauseRead.value = false
    adjustedTop = undefined
    atBottom.value = !hasNewer.value && node.scrollHeight - node.clientHeight - node.scrollTop <= 20
    if (atBottom.value) {
      below.value = 0
      anchor = undefined
    } else {
      const top = node.getBoundingClientRect().top
      const first = visible(top)
      if (first)
        anchor = {
          id: Number(first.dataset.messageId),
          offset: first.getBoundingClientRect().top - top,
        }
    }
    pivot.value = anchor?.id
    checkRead()
  }

  function restore(location?: Position) {
    const node = viewport.value
    if (!node) return
    pivot.value = location?.id
    const target = location && row(location.id)
    if (target && location) {
      anchor = location
      atBottom.value = false
      const offset = target.getBoundingClientRect().top - node.getBoundingClientRect().top
      if (Math.abs(offset - location.offset) > 0.5)
        adjust(node, node.scrollTop + offset - location.offset)
    } else if (!location) {
      adjust(node, node.scrollHeight)
      anchor = undefined
      below.value = 0
      atBottom.value = true
    }
    checkRead()
  }

  function resize() {
    if (document.hidden) return
    height.value = viewport.value?.clientHeight ?? 0
    if (atBottom.value || anchor) restore(position())
  }
  function visibility() {
    if (document.hidden) save()
    else resize()
  }
  onMounted(() => {
    observer = new ResizeObserver(resize)
    if (viewport.value) observer.observe(viewport.value)
    if (rows.value) observer.observe(rows.value)
    window.addEventListener('focus', resize)
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', visibility)
    void nextTick(resize)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    window.removeEventListener('focus', resize)
    window.removeEventListener('pagehide', save)
    document.removeEventListener('visibilitychange', visibility)
  })
  return {
    viewport,
    rendered,
    reservation,
    updateFocus,
    atBottom,
    hasNewer,
    below,
    pauseRead,
    position,
    restore,
    onScroll,
    row,
    visible,
  }
}
