import {
  validChannel,
  validNick,
  type Network,
  type SavedSearch,
  type Watch,
} from '../../contract.ts'
import { chatAt, fold, type Address } from './chat.ts'
import { containsSecret } from './message-plan.ts'
import { hasSharedLink } from './uploads.ts'

export type WatchView = {
  searchId?: number
  search?: Pick<SavedSearch, 'query' | 'networkId'>
  alertId?: number
  createWatch?: boolean
}

export const watchKinds = {
  speaker: 'Someone speaks',
  phrase: 'A phrase appears',
  join: 'A nickname appears in a channel',
  topic: 'A channel topic changes',
  op: 'I gain operator status',
}
export function watchTitle(watch: Watch) {
  switch (watch.kind) {
    case 'speaker':
      return watch.value + ' speaks'
    case 'join':
      return watch.value + ' appears'
    case 'phrase':
      return '“' + watch.value + '”'
    case 'topic':
      return 'Topic changed'
    case 'op':
      return 'Operator status granted'
  }
}
export function watchAddress(networks: Network[], address: Address) {
  const owner = networks.find((item) => item.id === address.networkId)
  const chat = owner && chatAt(owner, address.target)
  if (owner && chat) return { networkId: owner.id, target: chat.target }
  return
}

export function channelEvent(kind: Watch['kind']) {
  return kind === 'join' || kind === 'topic' || kind === 'op'
}

export function watchIssue(watch: Omit<Watch, 'id'>) {
  if (
    channelEvent(watch.kind) &&
    (!watch.networkId || !watch.target || !validChannel(watch.target))
  )
    return 'Choose a channel.'
  if ((watch.kind === 'speaker' || watch.kind === 'join') && !validNick(watch.value))
    return 'Enter a valid IRC nickname.'
  if (watch.kind === 'phrase' && !watch.value.trim()) return 'Enter a phrase.'
  if (watch.kind === 'phrase' && (containsSecret(watch.value) || hasSharedLink(watch.value)))
    return 'Keep credentials and private upload links out of watches.'
  return ''
}

export function searchIssue(search: Omit<SavedSearch, 'id'>, all: SavedSearch[]) {
  if (!search.name.trim() || !search.query.trim()) return 'Enter a name and a search.'
  if (all.some((other) => fold(other.name) === fold(search.name.trim())))
    return 'Use another name for this search.'
  if ([search.name, search.query].some((value) => containsSecret(value) || hasSharedLink(value)))
    return 'Keep credentials and private upload links out of saved searches.'
  return ''
}

export function savedParams(search: SavedSearch, before?: number) {
  const params: Record<string, string> = { mode: 'all', q: search.query }
  if (search.networkId) params.networkId = search.networkId
  if (before) params.before = String(before)
  return params
}

export function watchId(raw: unknown) {
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? raw : undefined
}
