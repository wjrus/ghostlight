import type { Message, Network } from '../../contract.ts'
import { chatKey, fold, plainText, type Address } from './chat.ts'

export function commonChannels(network: Network, nick: string) {
  const key = fold(nick)
  return network.chats.flatMap((room) => {
    if (!room.joined || room.kind !== 'channel') return []
    const member = room.members.find((item) => fold(item.nick) === key)
    return member ? [{ target: room.target, member }] : []
  })
}

// Follow only a native lookup group for this nickname, network and
// conversation. EPIC5 can omit the nick from subsequent channel/server lines.
export function whoisLine(nick: string, address: Address, message: Message, id?: string) {
  const lookup = message.lookup
  if (lookup?.type !== 'whois' || chatKey(address) !== chatKey(message) || (id && lookup.id !== id))
    return
  const text = plainText(message.text)
  const prefix = /^\*\*\* (\S+?)(?: |: )/.exec(text)?.[1]
  const matches = !!prefix && fold(prefix) === fold(nick)
  if (!id && !matches) return
  const account = matches
    ? /^\*\*\* \S+ is logged in as ([^\s\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069]{1,128})\s*$/.exec(
        text,
      )?.[1]
    : undefined
  return { text, id: lookup.id, account, end: matches && / End of WHOIS\s*$/i.test(text) }
}
