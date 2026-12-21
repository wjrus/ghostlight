import { nextTick, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { Network } from '../../contract.ts'

export function networkOrder(ids: readonly string[], from: number, to: number) {
  const id = ids[from]
  if (!id || !ids[to] || from === to) return
  const order = ids.slice()
  order.splice(from, 1)
  order.splice(to, 0, id)
  return order
}

// A group includes its channels and queries. Dropping anywhere in the
// group takes its position, regardless of how tall the network is.
export function dropPosition(tops: readonly number[], y: number) {
  if (!tops.length) return -1
  const index = tops.findLastIndex((top) => y >= top)
  return Math.max(index, 0)
}

export function useNetworkOrder(
  props: { networks: Network[]; reordering?: boolean },
  list: Ref<HTMLElement | undefined>,
  reorder: (ids: string[]) => void,
) {
  const menu = ref<string>()
  const announcement = ref('')
  const drag = shallowRef<{ from: number; to: number; top: number }>()
  let pointer:
    | { id: number; from: number; handle: HTMLElement; start: number; x: number; y: number }
    | undefined
  let frame = 0
  let dragged = false
  const ids = () => props.networks.map(({ id }) => id)
  const grips = () => list.value?.querySelectorAll<HTMLElement>('.network-grip')

  function move(from: number, to: number) {
    const order = networkOrder(ids(), from, to)
    if (props.reordering || !order) return
    menu.value = undefined
    grips()?.[from]?.focus({ preventScroll: true })
    reorder(order)
  }

  function press(event: PointerEvent, from: number) {
    dragged = false
    if (props.reordering || props.networks.length < 2 || !event.isPrimary || event.button !== 0)
      return
    const handle = event.currentTarget as HTMLElement
    if (event.pointerType !== 'mouse' && !handle.classList.contains('network-grip')) return
    pointer = {
      id: event.pointerId,
      from,
      handle,
      start: event.clientY,
      x: event.clientX,
      y: event.clientY,
    }
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
  }

  function position(x: number, y: number, bounds: DOMRect) {
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return -1
    const tops = Array.from(grips() ?? [], (grip) => grip.getBoundingClientRect().top)
    return dropPosition(tops, y)
  }

  function draw() {
    frame = 0
    const node = list.value
    if (!node || !pointer) return
    const { x, y, from } = pointer
    const bounds = node.getBoundingClientRect()
    const to = position(x, y, bounds)
    const offset = y - bounds.top
    const label = offset < 50 ? offset + 24 : offset - 50
    drag.value = {
      from,
      to,
      top: node.scrollTop + Math.max(0, Math.min(node.clientHeight - 38, label)),
    }
    if (to < 0) return
    const edge = 38
    const distance = Math.min(0, y - bounds.top - edge) + Math.max(0, y - bounds.bottom + edge)
    if (!distance) return
    const previous = node.scrollTop
    node.scrollTop += Math.sign(distance) * Math.ceil(Math.abs(distance) / 3)
    if (previous !== node.scrollTop) frame = requestAnimationFrame(draw)
  }

  function track(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return
    if (!dragged && Math.abs(event.clientY - pointer.start) < 5) return
    dragged = true
    menu.value = undefined
    pointer.x = event.clientX
    pointer.y = event.clientY
    if (!frame) frame = requestAnimationFrame(draw)
  }

  function cancel() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (pointer?.handle.hasPointerCapture(pointer.id))
      pointer.handle.releasePointerCapture(pointer.id)
    pointer = undefined
    drag.value = undefined
  }

  function release(event: PointerEvent) {
    if (!pointer || pointer.id !== event.pointerId) return
    const { from } = pointer
    cancel()
    if (dragged && list.value)
      move(from, position(event.clientX, event.clientY, list.value.getBoundingClientRect()))
  }

  // A pointer release also sends a click to the capture target. Keep it
  // from opening a server chat or move controls after dropping the group.
  function guardClick(event: MouseEvent) {
    if (!dragged || !event.detail) return
    dragged = false
    event.stopPropagation()
    event.preventDefault()
  }

  function escape(event: KeyboardEvent) {
    if (!pointer && !menu.value) return
    event.stopPropagation()
    event.preventDefault()
    cancel()
    const index = props.networks.findIndex(({ id }) => id === menu.value)
    menu.value = undefined
    grips()?.[index]?.focus()
  }

  // A server update can change the group indices while the pointer is down.
  // Cancel the stale gesture and keep the focused grip with its moved group.
  watch(
    () => ids().join(','),
    async () => {
      const grip = list.value?.querySelector<HTMLElement>('.network-grip:focus')
      cancel()
      menu.value = undefined
      if (!grip) return
      await nextTick()
      if (
        !grip.isConnected ||
        (document.activeElement !== document.body && document.activeElement !== grip)
      )
        return
      grip.focus({ preventScroll: true })
      grip.scrollIntoView({ block: 'nearest' })
      const index = Array.from(grips() ?? []).indexOf(grip)
      const network = props.networks[index]
      if (network)
        announcement.value = `${network.name}, position ${index + 1} of ${props.networks.length}`
    },
  )
  onScopeDispose(cancel)
  return { drag, menu, announcement, move, press, track, release, cancel, guardClick, escape }
}
