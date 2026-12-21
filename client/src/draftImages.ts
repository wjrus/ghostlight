import { MAX_UPLOAD_BYTES } from '../../contract.ts'
import { prepareImage, type PreparedImage } from './uploads.ts'

// A prepared screenshot can exceed the tab's string storage quota. Keep only
// ciphertext in the browser history entry, with a fresh key per attachment.
const copies = new WeakMap<Blob, { key: string; data: Blob }>()

export function imageCopy(image: PreparedImage) {
  return copies.get(image.blob)
}

export async function prepareDraftImage(file: Blob) {
  return protectImage(await prepareImage(file))
}

export async function protectImage(image: PreparedImage) {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt'])
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      await image.blob.arrayBuffer(),
    )
    copies.set(image.blob, {
      key: btoa(String.fromCharCode(...bytes)),
      data: new Blob([iv, sealed], { type: image.type }),
    })
  } catch {
    // Sharing still works without Web Crypto. Reload will warn about this attachment.
  }
  return image
}

export async function recoverImage(value: unknown, data: unknown) {
  if (
    typeof value !== 'string' ||
    value.length !== 44 ||
    !(data instanceof Blob) ||
    data.size > MAX_UPLOAD_BYTES + 28
  )
    throw new Error('Invalid image draft')
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt'])
  const iv = await data.slice(0, 12).arrayBuffer()
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    await data.slice(12).arrayBuffer(),
  )
  const image = await prepareImage(new Blob([raw], { type: data.type }))
  // Reuse the original sealed pixels so successive reloads don't accumulate
  // further compression loss.
  copies.set(image.blob, { key: value, data })
  return image
}
