import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'

// Keep one lightweight, keyed block per row in the bounded history window.
// A scrollbar drag into an unvisited region can land on a real message ID.
interface Entry {
  message: { id: number }
}

// Move a chunk at a time instead of rebuilding the window for every pixel.
// The extra rows allow fast keyboard scrolling in either direction.
export function rowWindow(count: number, first: number, height: number) {
  const chunk = 24
  const limit = Math.max(112, 2 * chunk + Math.ceil(height / 12))
  const start = Math.max(0, Math.min(count - limit, (Math.floor(first / chunk) - 1) * chunk))
  return { start, end: Math.min(count, start + limit) }
}

export function useTranscriptWindow(
  rows: Readonly<Ref<HTMLElement | null>>,
  timeline: Readonly<Ref<Entry[]>>,
  initial: number | undefined,
  restore: () => void,
) {
  const target = ref(initial)
  const height = ref(0)
  const focus = ref<number>()
  const selection = shallowRef<[number, number]>()
  const range = computed((last?: ReturnType<typeof rowWindow>) => {
    const items = timeline.value
    const index =
      target.value === undefined
        ? items.length
        : items.findIndex((item) => item.message.id === target.value)
    const next = rowWindow(items.length, index, height.value)
    return last && last.start === next.start && last.end === next.end ? last : next
  })

  // A focused control or a mouse/keyboard selection can outlive its viewport.
  // Pin those rows until focus/selection moves elsewhere.
  function idOf(node: Node | null) {
    const element = node instanceof Element ? node : node?.parentElement
    const row = element?.closest<HTMLElement>('[data-message-id]')
    return row && row.parentElement === rows.value ? Number(row.dataset.messageId) : undefined
  }
  function updateFocus(event: FocusEvent) {
    focus.value = idOf(event.type === 'focusin' ? (event.target as Node) : null)
  }
  function updateSelection() {
    const selected = document.getSelection()
    if (selected && !selected.isCollapsed && selected.rangeCount) {
      const range = selected.getRangeAt(0)
      const start = idOf(range.startContainer)
      const end = idOf(range.endContainer)
      if (start || end) {
        selection.value = [start ?? 0, end ?? Infinity]
        return
      }
    }
    selection.value = undefined
  }
  function rendered(index: number, id: number) {
    const { start, end } = range.value
    if (index >= start && index < end) return true
    const selected = selection.value
    return focus.value === id || !!(selected && id >= selected[0] && id <= selected[1])
  }

  // Read departing row heights together before Vue mutates any nodes.
  // Message objects are stable across paging, then collectable after eviction.
  const measured = new WeakMap<Entry['message'], number>()
  function reservation(index: number, message: Entry['message']) {
    if (rendered(index, message.id)) return
    return { height: (measured.get(message) ?? 30) + 'px' }
  }
  watch([range, focus, selection], () => {
    if (!rows.value || range.value.end - range.value.start >= timeline.value.length) return
    const offscreen = new Map<number, Entry['message']>()
    for (const [i, item] of timeline.value.entries()) {
      if (!rendered(i, item.message.id)) offscreen.set(item.message.id, item.message)
    }
    for (const child of rows.value.querySelectorAll<HTMLElement>(':scope > :not(.placeholder)')) {
      const message = offscreen.get(Number(child.dataset.messageId))
      if (message) measured.set(message, child.getBoundingClientRect().height)
    }
  })
  watch(() => range.value.start, restore, { flush: 'post' })
  onMounted(() => {
    document.addEventListener('selectionchange', updateSelection)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('selectionchange', updateSelection)
  })
  return { target, height, rendered, reservation, updateFocus }
}
