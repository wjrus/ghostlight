import { type Message, type Network } from '../../contract.ts'
import { fold, plainText, chatKey } from './chat.ts'
export function recap(networks: Network[], items: Message[]) {
  const rooms = networks.flatMap((net) =>
    net.chats
      .filter((chat) => chat.unread > 0)
      .map((chat) => ({
        networkId: net.id,
        name: net.name,
        own: net.currentNick || net.nick,
        target: chat.target,
        chat,
        highlights: [] as Message[],
        replies: [] as Message[],
        links: [] as Message[],
        activity: [] as Message[],
      })),
  )
  const byRoom = new Map(rooms.map((room) => [chatKey(room), room]))
  const seen = new Set<number>()
  for (const item of items.toSorted((a, b) => b.id - a.id)) {
    const room = byRoom.get(chatKey(item))
    if (!room || item.id <= room.chat.readThrough || item.muted || item.self || seen.has(item.id))
      continue
    seen.add(item.id)
    const text = plainText(item.text).trimStart()
    const start = fold(text).match(/^@?([A-}0-9-]+)(?:[,:]|\s)/)?.[1]
    if (start && start === fold(room.own)) room.replies.push(item)
    else if (item.highlight || room.chat.kind === 'query') room.highlights.push(item)
    else if (/https?:\/\//i.test(text)) room.links.push(item)
    else room.activity.push(item)
  }
  return rooms.sort((a, b) => b.chat.mentions - a.chat.mentions || b.chat.lastId - a.chat.lastId)
}
