import type { Network, RoomOptions } from '../../contract.ts'
import { chatAt, chatKey, type Address } from './chat.ts'
import { adjacentChat } from './navigation.ts'

export function unreadCounts(networks: Network[], active?: Address) {
  const selected = active && chatKey(active)
  let messages = 0
  let otherChats = 0
  for (const network of networks) {
    for (const chat of network.chats) {
      if (!chat.unread || chat.history?.sensitive) continue
      messages += chat.unread
      if (chatKey({ networkId: network.id, target: chat.target }) !== selected) otherChats++
    }
  }
  return { messages, otherChats }
}

// The API omits hidden rooms. Re-read the latest snapshot before switching,
// including when a policy update arrives during a gesture.
export function mobileDestination(
  networks: Network[],
  rooms: Record<string, RoomOptions>,
  active: Address | undefined,
  direction: 1 | -1,
  unreadOnly: boolean,
) {
  const network = active && networks.find((net) => net.id === active.networkId)
  const chat = network && active && chatAt(network, active.target)
  if (!active || !chat || chat.history?.sensitive) return
  const visible = networks.map((network) => ({
    ...network,
    chats: network.chats.filter((item) => !item.history?.sensitive),
  }))
  const next = adjacentChat(visible, rooms, active, direction, unreadOnly)
  return next && chatKey(next) !== chatKey(active) ? next : undefined
}

export function swipeDirection(dx: number, dy: number, duration: number, width: number) {
  if (
    duration < 0 ||
    duration > 600 ||
    Math.abs(dx) < Math.max(68, width * 0.23) ||
    Math.abs(dy) > 36 ||
    Math.abs(dx) < Math.abs(dy) * 3
  )
    return
  return dx < 0 ? (1 as const) : (-1 as const)
}

export function keyboardBounds(
  view: Pick<VisualViewport, 'height' | 'offsetTop' | 'scale'>,
  layoutHeight: number,
) {
  // Pinch zoom also shrinks the visual viewport. Leave that to the browser.
  if (view.scale !== 1 || view.height < 120 || layoutHeight - view.height < 64) return
  const height = Math.floor(view.height)
  const top = Math.round(Math.max(0, Math.min(view.offsetTop, layoutHeight - height)))
  return { '--mobile-height': height + 'px', '--mobile-top': top + 'px', '--bottom': '8px' }
}

export function unreadIcon(count: number) {
  if (!Number.isSafeInteger(count) || count <= 0) return
  const text = count > 99 ? '99+' : String(count)
  const size = [0, 28, 24, 18][text.length]
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#62edc8"/><text x="18" y="18" dominant-baseline="central" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="' +
    size +
    '" fill="#121721">' +
    text +
    '</text></svg>'
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}
