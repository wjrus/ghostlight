import type { Network } from '../../contract.ts'
import { chatKey, plainText, type Address } from './chat.ts'
import type { Draft } from './composer.ts'
import { pictures } from './gallery.ts'
import { safeToRecall } from './lounge/helpers.ts'
import { containsSecret } from './message-plan.ts'
import { hasSharedLink } from './uploads.ts'

// Keep images, command text, credentials and failure details out of the list.
export interface DraftItem {
  address: Address
  key: string
  network: string
  title: string
  excerpt: string
  images: number
  failed: boolean
  busy: boolean
}

export function hasDraft(draft: Draft) {
  return !!(draft.text || draft.unsent || draft.image)
}

function locked(draft: Draft) {
  return !!(
    draft.busy ||
    draft.editingImage ||
    draft.preparingImages ||
    draft.image?.state === 'preparing'
  )
}

function safeExcerpt(values: string[], target: string) {
  if (target === '*' || !safeToRecall('', target)) return 'Preview hidden'
  let excerpt = ''
  for (const value of values) {
    if (!value) continue
    if (value.length > 65536 || containsSecret(value)) return 'Preview hidden'
    const text = plainText(value)
    if (containsSecret(text) || hasSharedLink(text) || /(?:^|[\r\n])\s*\//.test(text))
      return 'Preview hidden'
    excerpt ||= text.replace(/\s+/g, ' ').trim()
  }
  return Array.from(excerpt).slice(0, 120).join('')
}

export function draftItems(networks: Network[], drafts: ReadonlyMap<string, Draft>) {
  const rows: DraftItem[] = []
  for (const network of networks) {
    for (const chat of network.chats) {
      const address = { networkId: network.id, target: chat.target }
      const key = chatKey(address)
      const draft = drafts.get(key)
      if (!draft || draft.private || chat.history?.sensitive || !hasDraft(draft)) continue
      const images = pictures(draft)
      const messages = images.length ? images.map(({ text }) => text) : [draft.text]
      rows.push({
        key,
        address,
        network: network.name,
        title: chat.kind === 'server' ? 'Network console' : chat.target,
        excerpt: safeExcerpt([...messages, draft.unsent], chat.target),
        failed: !!(draft.unsent || draft.failure),
        images: images.length,
        busy: locked(draft),
      })
    }
  }
  return rows
}

export function discardContents(draft: Draft) {
  if (!hasDraft(draft) || locked(draft)) return false
  // Preserve the reactive object and sent input history used by the composer.
  draft.text = ''
  draft.unsent = ''
  draft.failure = ''
  draft.image = undefined
  draft.lifetime = undefined
  draft.gallery = undefined
  return true
}
