import type { Counts, State } from '../../contract.ts'
import { apiRoot } from './routes.ts'
import { chatKey } from './chat.ts'

export interface Frame {
  type: string
  data: string
}

export type Observer = (frame: Frame) => void

export async function streamKey(identity?: string, owner?: boolean) {
  const response = await fetch(apiRoot(owner) + 'stream-key', {
    headers: identity ? { 'X-Ghostlight-Identity': identity } : undefined,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) return
  const { key } = await response.json()
  return typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? key : undefined
}

export function eventStream(emit: Observer, key?: string, identity?: string, owner?: boolean) {
  const query = new URLSearchParams({ sync: '1', cursor: 'new' })
  if (identity) query.set('identity', identity)
  const source = new EventSource(apiRoot(owner) + 'events?' + query)
  let ready = !key
  source.addEventListener('stream', ({ data }) => {
    const binding = JSON.parse(data)
    if (key && binding.key !== key) {
      // The browser can rotate its cookie between authorizing a port and
      // opening the connection. Never relay another session's snapshot.
      source.close()
      emit({ type: 'closed', data: '' })
      return
    }
    ready = true
    emit({ type: binding.resumed ? 'resume' : 'reset', data: '' })
  })
  for (const type of [
    'state',
    'counts',
    'sync',
    'message',
    'upload-expired',
    'reading',
    'watches',
    'security',
    'pulse',
    'logout',
  ]) {
    source.addEventListener(type, (event) => {
      if (ready) emit({ type, data: (event as MessageEvent<string>).data })
    })
  }
  source.onerror = () => {
    // Leave transient disconnects to EventSource: the browser supplies
    // Last-Event-ID on the next request, even after a quiet interval.
    ready = !key
    emit({ type: source.readyState === EventSource.CONNECTING ? 'pause' : 'closed', data: '' })
  }
  return () => source.close()
}

// A burst often changes the same unread counter repeatedly. The tab flushes
// periodically, while a worker only needs a merged model when a tab joins.
export function applyCounts(state: State, counts: Map<string, Counts>): State {
  if (!counts.size) return state
  const networks = state.networks.map((network) => {
    let changed = false
    const chats = network.chats.map((chat) => {
      const update = counts.get(chatKey({ networkId: network.id, target: chat.target }))
      if (!update) return chat
      changed = true
      const { unread, mentions, readThrough, lastId } = update
      return { ...chat, unread, mentions, readThrough, lastId }
    })
    return changed ? { ...network, chats } : network
  })
  counts.clear()
  return { ...state, networks }
}
