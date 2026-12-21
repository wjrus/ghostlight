import type { Network, RoomOptions } from '../../contract.ts'
import { chatAt, chatKey, type Address } from './chat.ts'

export function chatRows(network: Network, query: boolean, rooms: Record<string, RoomOptions>) {
  const rows = network.chats
    .filter((chat) => chat.kind === (query ? 'query' : 'channel'))
    .map((chat) => {
      const options = rooms[chatKey({ networkId: network.id, target: chat.target })]
      return {
        chat,
        group: options?.group || '',
        pinned: options?.pinned,
        quiet: options?.notifications === 'none',
      }
    })
  return rows
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        Number(!!b.group) - Number(!!a.group) ||
        a.group.localeCompare(b.group),
    )
    .map((row, index) => ({
      ...row,
      heading: row.group !== rows[index - 1]?.group ? row.group : '',
    }))
}

// Keep keyboard traversal consistent with the sidebar, including its network order.
export function adjacentChat(
  networks: Network[],
  rooms: Record<string, RoomOptions>,
  active: Address | undefined,
  direction: 1 | -1,
  unreadOnly = false,
): Address | undefined {
  const chats = networks.flatMap((network) => {
    const server = network.chats.filter((chat) => chat.kind === 'server')
    return [
      ...server,
      ...[false, true].flatMap((query) => chatRows(network, query, rooms).map((row) => row.chat)),
    ].map(({ target, unread }) => ({ networkId: network.id, target, unread }))
  })
  const current = active ? chats.findIndex((chat) => chatKey(chat) === chatKey(active)) : -1
  const start = current < 0 && direction < 0 ? 0 : current
  for (let step = 1; step <= chats.length; step++) {
    const candidate = chats[(start + direction * step + chats.length) % chats.length]
    if (candidate && (!unreadOnly || candidate.unread))
      return { networkId: candidate.networkId, target: candidate.target }
  }
  return undefined
}

export function restoredChat(networks: Network[], key: string | null): Address | undefined {
  if (!key) return
  const owner = networks.find((net) => key.startsWith(net.id + '/'))
  const chat = owner && chatAt(owner, key.slice(owner.id.length + 1))
  if (owner && chat) return { networkId: owner.id, target: chat.target }
  return undefined
}
