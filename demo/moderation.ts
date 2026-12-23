import { createHmac, randomUUID } from 'node:crypto'
import type { Moderation, PublicPerson } from '../contract.ts'
import { check } from '../server/validation.ts'
import type { Accounts } from './accounts.ts'
import type { BrowserSession, Client } from './client.ts'
import type { DirectGuest } from './direct.ts'

// Only public workspaces live in these collections. The owner's private
// connector and sessions never become moderation targets.
export function moderation(
  accounts: Accounts,
  key: Buffer,
  clients: Set<Client>,
  sessions: Map<string, BrowserSession>,
  stop: (client: Client, pause: boolean) => Promise<void> | undefined,
  guests: Set<DirectGuest>,
) {
  const offline = new Map<string, string>()
  const addressKey = (ip: string) =>
    createHmac('sha256', key).update('stage-address\0').update(ip).digest('hex')

  function live(client: Client): PublicPerson {
    const { currentNick, status, connectedAt } = client.stage.snapshot()
    return {
      id: client.moderationId,
      account: client.account,
      nick: currentNick,
      status: status === 'reconnecting' ? 'connecting' : status,
      signedIn: [...sessions].some(
        ([hash, peer]) => peer.client === client && client.store.active(hash),
      ),
      connectedAt,
      banned: false,
    }
  }

  function list(): Moderation {
    const people: PublicPerson[] = []
    const online = new Map<string, Client>()
    for (const client of clients) {
      if (client.account) online.set(client.account, client)
      else people.push(live(client))
    }
    for (const guest of guests) {
      const nick = guest.nick ?? guest.pending
      if (nick)
        people.push({
          id: guest.id,
          nick,
          direct: true,
          status: guest.connectedAt ? 'online' : 'connecting',
          signedIn: false,
          connectedAt: guest.connectedAt,
          banned: false,
        })
    }
    for (const { name, banned } of accounts.members()) {
      const client = online.get(name)
      if (client) people.push(live(client))
      else {
        const id = offline.get(name) ?? randomUUID()
        offline.set(name, id)
        people.push({ id, account: name, status: 'offline', signedIn: false, banned })
      }
    }
    return { people, bans: accounts.bans() }
  }

  async function change({ action, id }: Record<string, unknown>) {
    check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id), 'Invalid moderation ID.')
    if (action === 'unban') {
      accounts.unban(id)
      return
    }
    check(action === 'kick' || action === 'ban', 'Unknown moderation action.')
    // Resolve the exact instance shown to the owner. An IRC nickname can
    // change or be reused, and browser credentials must never be returned.
    const client = [...clients].find((peer) => peer.moderationId === id)
    const guest = [...guests].find((peer) => peer.id === id)
    if (!client && !guest) {
      const account = [...offline].find(([, ref]) => ref === id)?.[0]
      check(action === 'ban' && account, 'This user has changed. Refresh the list.', 409)
      accounts.banAccount(account)
      offline.delete(account)
      return
    }

    if (client && (action === 'kick' || client.account)) {
      if (client.account) {
        if (action === 'kick') accounts.pause(client.account)
        else accounts.banAccount(client.account)
      }
      await stop(client, true)
      return
    }
    if (guest && action === 'kick') return guest.close()
    const address = client?.address ?? guest?.address
    const nick = client?.stage.snapshot().currentNick ?? guest?.nick ?? guest?.pending
    check(address && nick, 'This user has changed. Refresh the list.', 409)
    // A second device at another address must not hide the first device
    // from a ban. Background members still have a saved WEBIRC address.
    const affected = new Set([...clients].filter((peer) => peer.address === address))
    for (const [hash, session] of sessions) {
      if (session.address === address && session.client.store.active(hash))
        affected.add(session.client)
    }
    accounts.banAddress(
      addressKey(address),
      nick,
      [...affected].flatMap((peer) => (peer.account ? [peer.account] : [])),
    )
    for (const peer of guests) if (peer.address === address) peer.close()
    await Promise.all([...affected].map(async (peer) => stop(peer, true)))
  }

  return {
    list,
    change,
    started: (account: string) => offline.delete(account),
    blocked: (ip: string) => accounts.blocked(addressKey(ip)),
  }
}
