import type { Member, RosterSplice, State, SyncState } from '../../contract.ts'

function complete(value: Member[] | RosterSplice[]): value is Member[] {
  return value.length === 0 || 'nick' in value[0]!
}

function members(previous: Member[] | undefined, next: Member[] | RosterSplice[] | undefined) {
  if (next && complete(next)) return next
  if (!previous) throw new Error('Missing channel roster')
  if (!next) return previous
  const result: Member[] = []
  let cursor = 0
  for (const { at, size, remove, add } of next) {
    if (
      size !== previous.length ||
      !Number.isSafeInteger(at) ||
      at < cursor ||
      !Number.isSafeInteger(remove) ||
      remove < 0 ||
      at + remove > size ||
      !Array.isArray(add)
    )
      throw new Error('Invalid channel roster update')
    for (; cursor < at; cursor++) result.push(previous[cursor]!)
    cursor += remove
    for (const member of add) result.push(member)
  }
  for (; cursor < previous.length; cursor++) result.push(previous[cursor]!)
  return result
}

export function applySync(previous: State, next: SyncState): State {
  const networks = new Map(previous.networks.map((network) => [network.id, network]))
  return {
    ...next,
    networks: next.networks.map(({ epic: runtime, ...network }) => {
      const prior = networks.get(network.id)
      const epic = runtime === undefined ? prior?.epic : runtime
      const before = new Map(prior?.chats.map((chat) => [chat.target, chat.members]))
      return {
        ...network,
        ...(epic ? { epic } : {}),
        chats: network.chats.map((chat) => ({
          ...chat,
          members: members(before.get(chat.target), chat.members),
        })),
      }
    }),
  }
}
