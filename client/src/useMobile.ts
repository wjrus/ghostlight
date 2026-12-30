import { ref, shallowRef, onBeforeUnmount, onMounted, watch } from 'vue'
import { isMenuSwipe, keyboardBounds, unreadIcon, type MenuSwipe } from './mobile.ts'

const key = 'ghostlight-swipe'
function swipeEnabled() {
  try {
    // Keep an explicit opt-out. Both former chat-switching modes now open the menu.
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}
export const menuSwipes = ref(swipeEnabled())
watch(menuSwipes, (enabled) => {
  try {
    localStorage.setItem(key, enabled ? 'menu' : 'off')
  } catch {
    // This tab can still use the selected setting.
  }
})

const fields =
  'textarea, input, select, [contenteditable]:not([contenteditable=false]), [role=textbox]'
function interactive(target: Element, surface: HTMLElement, action: MenuSwipe) {
  // Channel and network rows are buttons, but they also occupy most of the drawer.
  if (
    (action === 'open' && target.closest('button, [role=button]')) ||
    target.closest(
      fields +
        ', a, summary, video, audio, img, canvas, .network-grip, [role=separator], [draggable=true]',
    )
  )
    return true
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (
      node.scrollWidth > node.clientWidth + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)
    )
      return true
    if (node === surface) break
  }
  return false
}

export function useMenuSwipe(action: MenuSwipe, enabled: () => boolean, commit: () => void) {
  let gesture:
    | {
        x: number
        y: number
        id: number
        time: number
        top: number
        width: number
        scroll: Element
      }
    | undefined
  function blocked() {
    return (
      !menuSwipes.value ||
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
    const surface = event.currentTarget
    const target = event.target
    const touch = event.touches[0]
    if (
      !touch ||
      event.touches.length !== 1 ||
      event.defaultPrevented ||
      !(surface instanceof HTMLElement) ||
      !(target instanceof Element) ||
      blocked()
    )
      return
    const width = window.innerWidth
    const edge = Math.max(36, width * 0.1)
    if (
      touch.clientX < edge ||
      touch.clientX > width - edge ||
      interactive(target, surface, action)
    )
      return
    const scroll = target.closest('.network-list') ?? surface
    gesture = {
      x: touch.clientX,
      y: touch.clientY,
      id: touch.identifier,
      time: event.timeStamp,
      scroll,
      top: scroll.scrollTop,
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
      Math.abs(start.top - start.scroll.scrollTop) > 2 ||
      blocked()
    )
      return
    if (
      isMenuSwipe(
        action,
        touch.clientX - start.x,
        touch.clientY - start.y,
        event.timeStamp - start.time,
        start.width,
      )
    ) {
      // Don't let the browser turn a swipe over a channel into a tap.
      if (action === 'close' && event.cancelable) event.preventDefault()
      commit()
    }
  }
  watch([enabled, menuSwipes], cancel)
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
