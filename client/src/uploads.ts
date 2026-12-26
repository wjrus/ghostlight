import { MAX_UPLOAD_BYTES } from '../../contract.ts'

const formats = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const
export const acceptedImages = Object.keys(formats).join(',')
export const imageLifetimes = [
  { hours: 1, label: '1 hour' },
  { hours: 24, label: '1 day' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
]
type Mime = keyof typeof formats

export interface PreparedImage {
  state: 'ready'
  // Clipboard images reserve a position in their caption until Send creates the URL.
  linkAt?: number
  // Keep a confirmed upload attached when an interrupted batch still has
  // more files. A manual retry can reuse the link without creating a copy.
  published?: string
  blob: Blob
  type: Mime
  width: number
  height: number
}

export type ImageAttachment = PreparedImage | { state: 'preparing' }
export class ImageError extends Error {}

export function imageSize(bytes: number) {
  return bytes < 1024 * 1024
    ? Math.max(1, Math.round(bytes / 1024)) + ' KiB'
    : (bytes / 1024 / 1024).toFixed(1) + ' MiB'
}

function supported(type: string): type is Mime {
  return Object.hasOwn(formats, type)
}

export function isShareId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
}

export function hasSharedLink(text: string) {
  return /\/(?:uploads|shared)\//i.test(text)
}

export function uploadPrefix(origin: string, shareId?: string) {
  if (shareId === undefined) return origin + '/uploads/'
  if (!isShareId(shareId)) throw new ImageError('Invalid sharing address.')
  return origin + '/shared/' + shareId + '/'
}

export function validUploadUrl(value: unknown, origin: string, shareId?: string): value is string {
  if (shareId !== undefined && !isShareId(shareId)) return false
  const prefix = uploadPrefix(origin, shareId)
  return (
    typeof value === 'string' &&
    value.startsWith(prefix) &&
    /^[A-Za-z0-9_-]{32}\.(png|jpg|webp)$/.test(value.slice(prefix.length))
  )
}

// Account for the complete link before a public upload is made.
export function expectedImageUrl(origin: string, type: Mime, shareId?: string) {
  return uploadPrefix(origin, shareId) + 'x'.repeat(32) + '.' + formats[type]
}

export function imageMessage(url: string, caption: string, linkAt = 0) {
  const text = caption.trim()
  if (!text) return url
  const at = linkAt - (caption.length - caption.trimStart().length)
  // Commands are rejected before upload. Never place a slash at the start of a retry either.
  if (at <= 0 || text.startsWith('/')) return url + ' ' + text
  if (at >= text.length) return text + ' ' + url
  const before = text.slice(0, at)
  const after = text.slice(at)
  return before + (/\s$/.test(before) ? '' : ' ') + url + (/^\s/.test(after) ? '' : ' ') + after
}

// Do not hand pasted HTML, SVG or a mislabeled file to the image decoder.
function matchesHeader(type: Mime, data: Uint8Array) {
  const starts = (signature: number[], offset = 0) =>
    signature.every((byte, i) => data[i + offset] === byte)
  if (type === 'image/png') return starts([137, 80, 78, 71, 13, 10, 26, 10])
  if (type === 'image/jpeg') return starts([255, 216, 255])
  return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8)
}

export async function checkImage(file: Blob) {
  if (file.size > MAX_UPLOAD_BYTES) throw new ImageError('Choose an image no larger than 8 MiB.')
  if (
    !supported(file.type) ||
    !matchesHeader(file.type, new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  )
    throw new ImageError('Choose a PNG, JPEG or WebP image.')
}

function encode(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.size) resolve(blob)
        else reject(new ImageError('Couldn’t prepare this image. Try a different file.'))
      },
      type,
      0.94,
    )
  })
}

export async function encodeImage(canvas: HTMLCanvasElement, type: string): Promise<PreparedImage> {
  const { width, height } = canvas
  let blob = await encode(canvas, type)
  if (blob.size > MAX_UPLOAD_BYTES && blob.type !== 'image/webp')
    blob = await encode(canvas, 'image/webp')
  if (blob.size > MAX_UPLOAD_BYTES)
    throw new ImageError('The prepared image exceeds 8 MiB. Try a smaller image.')
  if (!supported(blob.type)) throw new ImageError('This browser couldn’t encode the image.')
  return { state: 'ready', blob, type: blob.type, width, height }
}

// Draw only decoded pixels. The file name, location metadata, and additional
// animation frames never enter the upload or its preview.
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  await checkImage(file)
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    const { width, height } = image
    if (!width || !height || width > 8192 || height > 8192 || width * height > 24_000_000)
      throw new ImageError('Choose an image up to 24 megapixels and 8192 pixels per side.')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new ImageError('This browser couldn’t prepare the image.')
    context.drawImage(image, 0, 0)
    return await encodeImage(canvas, file.type)
  } finally {
    image.close()
    canvas.width = canvas.height = 0
  }
}
