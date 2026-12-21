import type { Chat } from '../../contract.ts'
import { emptyDraft, type Draft } from './composer.ts'
import { imageCopy, recoverImage } from './draftImages.ts'
import { safeToRecall } from './lounge/helpers.ts'
import { imageLifetimes } from './uploads.ts'

const storageKey = 'epic-reload-drafts-v1'
const maxText = 65536
const maxSnapshot = 1024 * 1024
const maxImages = 8
const maxAge = 5 * 60 * 1000

function eligible(text: unknown, target: string): text is string {
  return (
    typeof text === 'string' &&
    text.length <= maxText &&
    !/[\r\n\0]/.test(text) &&
    safeToRecall(text, target) &&
    !text.includes('/uploads/') &&
    (!text.trimStart().startsWith('/') || /^\/me(?:\s|$)/i.test(text))
  )
}

export function clearReloadDrafts() {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // Storage may be blocked.
  }
  try {
    if (history.state?.[storageKey]) {
      const state = { ...history.state }
      delete state[storageKey]
      history.replaceState(state, '')
    }
  } catch {
    // Without the tab's keys any remaining encrypted images are unusable.
  }
}

// The history entry must be updated before navigation commits. Check the
// storage quota while we can still warn, then wait for pagehide to store
// text and keys so canceling a browser prompt won't leave a readable copy.
export function prepareReloadDrafts(drafts: Map<string, Draft>) {
  clearReloadDrafts()
  const records = []
  const images: Blob[] = []
  let complete = true
  for (const [key, draft] of drafts) {
    if (draft.busy) complete = false
    if (!draft.text && !draft.unsent && !draft.image) continue
    const target = key.slice(key.indexOf('/') + 1)
    const text = eligible(draft.text, target) ? draft.text : ''
    const unsent = eligible(draft.unsent, target) ? draft.unsent : ''
    if (text !== draft.text || unsent !== draft.unsent) complete = false
    let image
    if (draft.image) {
      const copy =
        draft.image.state === 'ready' && !draft.busy && eligible(draft.text, target)
          ? imageCopy(draft.image)
          : undefined
      if (!copy || images.length >= maxImages) {
        complete = false
        continue
      }
      image = { index: images.length, key: copy.key, lifetime: draft.lifetime }
      images.push(copy.data)
    }
    if (text || unsent || image) records.push({ key, text, unsent, image })
  }
  if (!records.length) return { complete, data: '' }
  try {
    if (images.length) {
      try {
        history.replaceState({ ...history.state, [storageKey]: images }, '')
      } catch {
        complete = false
      }
    }
    const data = JSON.stringify({ time: Date.now(), records })
    if (data.length > maxSnapshot) throw new Error('Drafts exceed recovery limit')
    sessionStorage.setItem(storageKey, data)
    sessionStorage.removeItem(storageKey)
    return { complete, data }
  } catch {
    clearReloadDrafts()
    return { complete: false, data: '' }
  }
}

export function saveReloadDrafts(data: string) {
  try {
    if (data) sessionStorage.setItem(storageKey, data)
  } catch {
    clearReloadDrafts()
  }
}

async function restoreAttachment(draft: Draft, key: string, blob: unknown) {
  const pending = draft.image
  if (pending?.state !== 'preparing') return
  try {
    const image = await recoverImage(key, blob)
    if (draft.image === pending) draft.image = image
  } catch {
    if (draft.image !== pending) return
    draft.image = undefined
    draft.unsent = draft.text
    draft.text = ''
    draft.failure = 'Couldn’t restore this image. Attach it again before sending.'
  }
}

export function restoreReloadDrafts(rooms: Map<string, Chat>, drafts: Map<string, Draft>) {
  let raw: string | null
  let images: unknown
  try {
    raw = sessionStorage.getItem(storageKey)
    images = history.state?.[storageKey]
  } catch {
    return
  } finally {
    clearReloadDrafts()
  }
  if (!raw || raw.length > maxSnapshot) return
  let snapshot
  try {
    snapshot = JSON.parse(raw)
  } catch {
    return
  }
  if (!Number.isSafeInteger(snapshot?.time) || !Array.isArray(snapshot.records)) return
  const age = Date.now() - snapshot.time
  if (age < 0 || age > maxAge) return
  const used = new Set<number>()
  let decoding = Promise.resolve()
  for (const record of snapshot.records) {
    const chat = rooms.get(record?.key)
    if (!chat || drafts.has(record.key)) continue
    const { key, text, unsent, image } = record
    if (!eligible(text, chat.target) || !eligible(unsent, chat.target)) continue
    if (
      image &&
      (chat.kind === 'server' ||
        !Number.isInteger(image.index) ||
        image.index < 0 ||
        image.index >= maxImages ||
        used.has(image.index) ||
        unsent ||
        typeof image.key !== 'string' ||
        (image.lifetime !== undefined &&
          !imageLifetimes.some((item) => item.hours === image.lifetime)))
    )
      continue
    if (!text && !unsent && !image) continue
    drafts.set(key, {
      ...emptyDraft(),
      text,
      unsent,
      failure: unsent ? 'A previous message wasn’t sent. Restore it or dismiss it.' : '',
    })
    const draft = drafts.get(key)
    if (draft && image) {
      used.add(image.index)
      draft.lifetime = image.lifetime
      draft.image = { state: 'preparing' }
      const blob = Array.isArray(images) ? images[image.index] : undefined
      // Decode one image at a time to limit peak memory on phones.
      decoding = decoding.then(() => restoreAttachment(draft, image.key, blob))
    }
  }
}
