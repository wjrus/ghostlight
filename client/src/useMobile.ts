import { ref, shallowRef, onBeforeUnmount, onMounted, watch } from 'vue'
import { isMenuSwipe, keyboardBounds, unreadIcon } from './mobile.ts'

const key = 'ghostlight-swipe'
function swipeEnabled() {
  try {
    // Keep an explicit opt-out. Both former chat-switching modes now open the menu.
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}
export const swipeToOpen = ref(swipeEnabled())
watch(swipeToOpen, (enabled) => {
  try {
    localStorage.setItem(key, enabled ? 'menu' : 'off')
  } catch {
    // This tab can still use the selected setting.
  }
})

const fields =
  'textarea, input, select, [contenteditable]:not([contenteditable=false]), [role=textbox]'
function interactive(target: EventTarget | null, log: HTMLElement) {
  if (
    !(target instanceof Element) ||
    target.closest(
      fields +
        ', a, button, summary, video, audio, img, canvas, [role=button], [role=separator], [draggable=true]',
    )
  )
    return true
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (
      node.scrollWidth > node.clientWidth + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)
    )
      return true
    if (node === log) break
  }
  return false
}

export function useMenuSwipe(enabled: () => boolean, open: () => void) {
  let gesture:
    { x: number; y: number; id: number; time: number; top: number; width: number } | undefined
  function blocked() {
    return (
      !swipeToOpen.value ||
      !enabled() ||
      window.innerWidth > 800 ||
      document.hidden ||
      (window.visualViewport?.scale ?? 1) !== 1 ||
      !!document.querySelector('dialog[open]') ||
      !!document.activeElement?.closest(fields) ||
      !window.getSelection()?.isCollapsed
    )
  }
  function cancel() {
    gesture = undefined
  }
  function start(event: TouchEvent) {
    cancel()
    const log = event.currentTarget
    const touch = event.touches[0]
    if (
      !touch ||
      event.touches.length !== 1 ||
      event.defaultPrevented ||
      !(log instanceof HTMLElement) ||
      blocked()
    )
      return
    const width = window.innerWidth
    const edge = Math.max(36, width * 0.1)
    if (touch.clientX < edge || touch.clientX > width - edge || interactive(event.target, log))
      return
    gesture = {
      x: touch.clientX,
      y: touch.clientY,
      id: touch.identifier,
      time: event.timeStamp,
      top: log.scrollTop,
      width,
    }
  }
  function track(event: TouchEvent) {
    if (!gesture) return
    const touch = event.touches[0]
    if (event.touches.length !== 1 || touch?.identifier !== gesture.id || event.defaultPrevented)
      return cancel()
    const dy = Math.abs(touch.clientY - gesture.y)
    if (dy > 36 || (dy > 14 && dy > Math.abs(touch.clientX - gesture.x))) cancel()
  }
  function end(event: TouchEvent) {
    const start = gesture
    cancel()
    const touch = event.changedTouches[0]
    if (
      !start ||
      event.defaultPrevented ||
      event.touches.length ||
      touch?.identifier !== start.id ||
      window.innerWidth !== start.width ||
      !(event.currentTarget instanceof HTMLElement) ||
      Math.abs(start.top - event.currentTarget.scrollTop) > 2 ||
      blocked()
    )
      return
    if (
      isMenuSwipe(
        touch.clientX - start.x,
        touch.clientY - start.y,
        event.timeStamp - start.time,
        start.width,
      )
    )
      open()
  }
  watch([enabled, swipeToOpen], cancel)
  return { start, track, end, cancel }
}

export function useUnreadIcon(count: () => number) {
  const icon = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  if (!icon) return
  const initial = icon.href
  watch(
    count,
    (value) => {
      const next = unreadIcon(value) ?? initial
      if (icon.href !== next) icon.href = next
    },
    { immediate: true },
  )
  onBeforeUnmount(() => {
    icon.href = initial
  })
}

// Chromium can resize the layout itself. On mobile WebKit, follow the
// visual viewport while the keyboard is above the layout viewport.
export function useMobileViewport() {
  const bounds = shallowRef<ReturnType<typeof keyboardBounds>>()
  const viewport = window.visualViewport
  if (!viewport) return bounds
  let frame: number | undefined
  function update() {
    frame = undefined
    const field = document.activeElement
    bounds.value =
      window.innerWidth <= 800 &&
      field?.closest('.workspace') &&
      field.matches(fields) &&
      !field.closest('dialog')
        ? keyboardBounds(viewport!, window.innerHeight)
        : undefined
  }
  function schedule() {
    frame ??= window.requestAnimationFrame(update)
  }
  onMounted(() => {
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    document.addEventListener('focusin', schedule)
    document.addEventListener('focusout', schedule)
    schedule()
  })
  onBeforeUnmount(() => {
    viewport.removeEventListener('resize', schedule)
    viewport.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    document.removeEventListener('focusin', schedule)
    document.removeEventListener('focusout', schedule)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
  })
  return bounds
}
