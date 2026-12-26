import { legacyNamespace } from '../../compat.ts'
import type { Chat } from '../../contract.ts'
import { emptyDraft, type CaptionedImage, type Draft } from './composer.ts'
import { maxAttachments, pictures, selectPicture } from './gallery.ts'
import { containsSecret } from './message-plan.ts'
import { imageCopy, recoverImage } from './draftImages.ts'
import { safeToRecall } from './lounge/helpers.ts'
import { hasSharedLink, imageLifetimes } from './uploads.ts'

const storageKey = 'ghostlight-reload-drafts-v1'
const previousKey = legacyNamespace + '-reload-drafts-v1'
const maxText = 65536
const maxSnapshot = 1024 * 1024
const maxImages = 8
const maxAge = 5 * 60 * 1000

function eligible(text: unknown, target: string, multiline = false): text is string {
  if (
    typeof text !== 'string' ||
    text.length > maxText ||
    /[\r\0]/.test(text) ||
    hasSharedLink(text) ||
    containsSecret(text)
  )
    return false
  const lines = text.split('\n')
  if (lines.length > 1 && !multiline) return false
  return lines.every(
    (line) =>
      safeToRecall(line, target) &&
      (!line.trimStart().startsWith('/') || (lines.length === 1 && /^\/me(?:\s|$)/i.test(line))),
  )
}

interface SnapshotImage {
  index: number
  key: string
  lifetime?: number
  linkAt?: number
}

interface SnapshotItem {
  image: SnapshotImage
  text: string
}

export function clearReloadDrafts() {
  try {
    sessionStorage.removeItem(storageKey)
    sessionStorage.removeItem(previousKey)
  } catch {
    // Storage may be blocked.
  }
  try {
    if (history.state?.[storageKey] || history.state?.[previousKey]) {
      const state = { ...history.state }
      delete state[storageKey]
      delete state[previousKey]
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
    if (draft.busy || draft.editingImage || draft.preparingImages) complete = false
    if (!draft.text && !draft.unsent && !draft.image) continue
    if (draft.private) {
      complete = false
      continue
    }
    const target = key.slice(key.indexOf('/') + 1)
    const multiline = !draft.image && (draft.text.includes('\n') || draft.unsent.includes('\n'))
    const text = eligible(draft.text, target, multiline) ? draft.text : ''
    const unsent = eligible(draft.unsent, target, multiline) ? draft.unsent : ''
    if (text !== draft.text || unsent !== draft.unsent) complete = false
    if (!draft.image) {
      if (text || unsent) records.push({ key, text, unsent, multiline: multiline || undefined })
      continue
    }
    if (draft.editingImage || draft.preparingImages || draft.busy || draft.unsent) {
      complete = false
      continue
    }
    const group = pictures(draft)
    const copies: SnapshotItem[] = []
    const sealed: Blob[] = []
    for (const item of group) {
      if (item.image.state !== 'ready' || item.image.published || !eligible(item.text, target))
        break
      const copy = imageCopy(item.image)
      if (!copy) break
      copies.push({
        text: item.text,
        image: {
          index: images.length + sealed.length,
          key: copy.key,
          lifetime: item.lifetime,
          linkAt: item.image.linkAt,
        },
      })
      sealed.push(copy.data)
    }
    // Store a complete batch or none of it. Never restore only a caption,
    // reorder approved links, or silently omit an image before sending.
    if (copies.length !== group.length || images.length + copies.length > maxImages) {
      complete = false
      continue
    }
    images.push(...sealed)
    const index = draft.gallery?.index ?? 0
    const [selected] = copies.splice(index, 1)
    records.push({
      key,
      text,
      unsent,
      image: selected!.image,
      gallery: copies.length ? { index, others: copies } : undefined,
    })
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

async function restoreAttachments(
  draft: Draft,
  items: SnapshotItem[],
  index: number,
  blobs: unknown,
) {
  const pending = draft.image
  if (pending?.state !== 'preparing') return
  try {
    const pictures: CaptionedImage[] = []
    for (const { text, image } of items) {
      if (draft.image !== pending) return
      const blob = Array.isArray(blobs) ? blobs[image.index] : undefined
      const recovered = await recoverImage(image.key, blob)
      recovered.linkAt = image.linkAt
      pictures.push({ text, lifetime: image.lifetime, image: recovered })
    }
    if (draft.image === pending) selectPicture(draft, pictures, index)
  } catch {
    if (draft.image !== pending) return
    draft.image = undefined
    draft.unsent = draft.text
    draft.text = ''
    draft.failure =
      items.length > 1
        ? 'Couldn’t restore the image group. Reattach the images before sending.'
        : 'Couldn’t restore this image. Attach it again before sending.'
  } finally {
    draft.preparingImages = undefined
  }
}

function savedPictures(value: unknown, target: string, used: Set<number>) {
  if (!Array.isArray(value) || value.length > maxAttachments) return
  const indexes = new Set<number>()
  for (const item of value) {
    const image = item?.image
    if (
      !image ||
      !eligible(item.text, target) ||
      !Number.isInteger(image.index) ||
      image.index < 0 ||
      image.index >= maxImages ||
      used.has(image.index) ||
      indexes.has(image.index) ||
      typeof image.key !== 'string' ||
      (image.linkAt !== undefined &&
        (!Number.isInteger(image.linkAt) || image.linkAt < 0 || image.linkAt > item.text.length)) ||
      (image.lifetime !== undefined &&
        !imageLifetimes.some((option) => option.hours === image.lifetime))
    )
      return
    indexes.add(image.index)
  }
  for (const index of indexes) used.add(index)
  return value as SnapshotItem[]
}

export function restoreReloadDrafts(rooms: Map<string, Chat>, drafts: Map<string, Draft>) {
  let raw: string | null
  let images: unknown
  try {
    raw = sessionStorage.getItem(storageKey)
    // Keep image blobs paired with the keys from the same tab snapshot.
    const source = raw === null ? previousKey : storageKey
    if (raw === null) raw = sessionStorage.getItem(source)
    images = history.state?.[source]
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
    if (!chat || chat.history?.sensitive || drafts.has(record.key)) continue
    const { key, text, unsent, image, gallery } = record
    const multiline = !image && record.multiline === true
    if (!eligible(text, chat.target, multiline) || !eligible(unsent, chat.target, multiline))
      continue
    if (
      gallery &&
      (!image ||
        !Array.isArray(gallery.others) ||
        !gallery.others.length ||
        gallery.others.length >= maxAttachments ||
        !Number.isInteger(gallery.index) ||
        gallery.index < 0 ||
        gallery.index > gallery.others.length)
    )
      continue
    if (image && (chat.kind === 'server' || unsent)) continue
    const index = gallery?.index ?? 0
    const group = gallery ? [...gallery.others] : []
    if (image) group.splice(index, 0, { text, image })
    const items = savedPictures(group, chat.target, used)
    if (!items) continue
    if (!text && !unsent && !image) continue
    drafts.set(key, {
      ...emptyDraft(),
      text,
      unsent,
      failure: unsent ? 'A previous message wasn’t sent. Restore it or dismiss it.' : '',
    })
    const draft = drafts.get(key)
    if (draft && image) {
      draft.image = { state: 'preparing' }
      draft.preparingImages = true
      // Decode one image at a time to limit peak memory on phones.
      decoding = decoding.then(() => restoreAttachments(draft, items, index, images))
    }
  }
}
