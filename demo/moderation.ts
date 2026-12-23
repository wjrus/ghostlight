import { createHmac, randomUUID } from 'node:crypto'
import type { Moderation, PublicPerson } from '../contract.ts'
import { check } from '../server/validation.ts'
import type { Accounts } from './accounts.ts'
import type { Client } from './client.ts'

// Only public workspaces live in these collections. The owner's private
// connector and sessions never become moderation targets.
export function moderation(
  accounts: Accounts,
  key: Buffer,
  clients: Set<Client>,
  sessions: Map<string, Client>,
  stop: (client: Client, pause: boolean) => Promise<void> | undefined,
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
      signedIn: [...sessions].some(([hash, peer]) => peer === client && client.store.active(hash)),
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
    if (!client) {
      const account = [...offline].find(([, ref]) => ref === id)?.[0]
      check(action === 'ban' && account, 'This user has changed. Refresh the list.', 409)
      accounts.banAccount(account)
      offline.delete(account)
      return
    }

    let affected = [client]
    if (action === 'kick') {
      if (client.account) accounts.pause(client.account)
    } else if (client.account) {
      accounts.banAccount(client.account)
    } else {
      affected = [...clients].filter((peer) => peer.address === client.address)
      accounts.banAddress(
        addressKey(client.address),
        client.stage.snapshot().currentNick,
        affected.flatMap((peer) => (peer.account ? [peer.account] : [])),
      )
    }
    await Promise.all(affected.map(async (peer) => stop(peer, true)))
  }

  return {
    list,
    change,
    started: (account: string) => offline.delete(account),
    blocked: (ip: string) => accounts.blocked(addressKey(ip)),
  }
}
