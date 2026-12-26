import type { CaptionedImage, Draft } from './composer.ts'
import { bytesLeft } from './composer.ts'
import { expectedImageUrl, imageMessage } from './uploads.ts'

export const maxAttachments = 4

// The selected image owns the composer text field, including emoji completion.
// Other captions and lifetimes travel with their images during reordering.
export function pictures(draft: Draft) {
  const others = draft.gallery?.others.slice() ?? []
  if (draft.image)
    others.splice(draft.gallery?.index ?? 0, 0, {
      text: draft.text,
      lifetime: draft.lifetime,
      image: draft.image,
    })
  return others
}

export function selectPicture(draft: Draft, items: CaptionedImage[], index: number) {
  const current = items[index]
  if (!current) return
  draft.gallery =
    items.length > 1 ? { index, others: items.filter((_, i) => i !== index) } : undefined
  draft.image = current.image
  draft.text = current.text
  draft.lifetime = current.lifetime
}

export function movePicture(draft: Draft, direction: 1 | -1) {
  const gallery = draft.gallery
  if (!gallery) return
  const index = gallery.index + direction
  if (index >= 0 && index <= gallery.others.length) gallery.index = index
}

export function removePicture(draft: Draft) {
  const gallery = draft.gallery
  if (gallery)
    return selectPicture(draft, gallery.others, Math.min(gallery.index, gallery.others.length - 1))
  draft.lifetime = undefined
  draft.image = undefined
}

export function checkPictures(
  items: CaptionedImage[],
  target: string,
  origin: string,
  shareId?: string,
) {
  for (const [index, { text, image }] of items.entries()) {
    if (image.state !== 'ready')
      return { index, message: 'Wait for the images to finish preparing.' }
    if (text.trimStart().startsWith('/'))
      return { index, message: 'Remove the image before running an EPIC5 command.' }
    if (/[\r\n\0]/.test(text)) return { index, message: 'Use one line for each image caption.' }
    const left = bytesLeft(
      target,
      imageMessage(
        image.published ?? expectedImageUrl(origin, image.type, shareId),
        text,
        image.linkAt,
      ),
    )
    if (left < 0) return { index, message: 'Shorten this caption by ' + -left + ' UTF-8 bytes.' }
  }
  return undefined
}
