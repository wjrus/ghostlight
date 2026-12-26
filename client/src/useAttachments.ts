import { computed, nextTick, onBeforeUnmount, watch } from 'vue'
import type { Chat } from '../../contract.ts'
import { errorText, uploadImage } from './api.ts'
import type { CaptionedImage, Draft } from './composer.ts'
import { prepareDraftImage } from './draftImages.ts'
import { checkPictures, maxAttachments, pictures, removePicture, selectPicture } from './gallery.ts'
import { ImageError, imageMessage } from './uploads.ts'
import { canUse, useStage } from './useStage.ts'

interface Source {
  draft: Draft
  chat: Chat
  online: boolean
  send: (text: string) => Promise<void>
}

export function useAttachments(
  props: Source,
  beforeImages: (captions: string[]) => Promise<boolean>,
  refocus: () => void,
  sent: () => void,
) {
  const hosted = useStage()
  const allowUploads = computed(() => canUse(hosted.value, 'uploads'))
  let mounted = true
  onBeforeUnmount(() => {
    mounted = false
  })
  const attached = computed(() => props.draft.image)
  const preparing = computed(
    () => props.draft.preparingImages || attached.value?.state === 'preparing',
  )
  const uploading = computed(() => !!attached.value && props.draft.busy)
  const canAttach = computed(
    () =>
      allowUploads.value &&
      !props.chat.history?.sensitive &&
      !props.draft.private &&
      props.chat.kind !== 'server' &&
      !props.draft.busy &&
      !props.draft.unsent &&
      !preparing.value &&
      !props.draft.editingImage &&
      pictures(props.draft).length < maxAttachments,
  )
  const count = computed(() => pictures(props.draft).length)

  // Keep the link ahead of text typed at the paste point. If the edit
  // precedes the link, move it with the unchanged right-hand caption.
  watch([attached, () => props.draft.text], ([image, text], [previous, before]) => {
    if (previous !== image || image?.state !== 'ready' || !image.linkAt) return
    if (text.startsWith(before.slice(0, image.linkAt))) return
    const right = before.slice(image.linkAt)
    image.linkAt = text.endsWith(right) ? text.length - right.length : text.length
  })

  async function attach(files: FileList, field?: HTMLTextAreaElement) {
    if (!allowUploads.value) return
    const draft = props.draft
    if (!files.length || draft.busy || draft.unsent || draft.editingImage || preparing.value) return
    if (props.chat.history?.sensitive || draft.private) {
      draft.failure = 'Uploads are disabled for sensitive chats.'
      return
    }
    if (props.chat.kind === 'server') {
      draft.failure = 'Choose a channel or conversation to share an image.'
      return
    }
    if (count.value + files.length > maxAttachments) {
      draft.failure = 'Choose up to ' + maxAttachments + ' images per message.'
      return
    }
    if (/[\r\n]/.test(draft.text)) {
      draft.failure = 'Finish this multiline draft before attaching an image.'
      return
    }
    const existing = !!draft.image
    // Only the first image inherits this draft. Later images get new captions.
    const selection =
      !existing && field && field.value === draft.text
        ? { start: field.selectionStart, end: field.selectionEnd, text: field.value }
        : undefined
    draft.failure = ''
    draft.preparingImages = true
    if (!existing) draft.image = { state: 'preparing' }
    const pending = draft.image
    const added: CaptionedImage[] = []
    refocus()
    try {
      // Copy the FileList before the picker is cleared, then decode one
      // file at a time. A failed batch leaves the previous draft intact.
      for (const file of Array.from(files))
        added.push({ image: await prepareDraftImage(file), text: '' })
    } catch (error) {
      if (draft.image !== pending) return
      if (!existing) draft.image = undefined
      draft.preparingImages = undefined
      draft.failure =
        error instanceof ImageError ? error.message : 'Couldn’t read this image. Try another file.'
      return
    }
    if (draft.image !== pending || draft.private) return
    draft.preparingImages = undefined
    const current = existing ? pictures(draft) : []
    const first = added[0]!
    if (!existing) first.text = draft.text
    if (selection && first.image.state === 'ready') {
      const { text, start, end } = selection
      if (draft.text !== text) {
        draft.image = undefined
        draft.failure = 'The draft changed while preparing the image. Paste it again.'
        return
      }
      first.text = text.slice(0, start) + text.slice(end)
      first.image.linkAt = start
    }
    selectPicture(draft, current.concat(added), current.length)
    if (selection && selection.start !== selection.end) {
      await nextTick()
      if (mounted && props.draft === draft && field === document.activeElement)
        field?.setSelectionRange(selection.start, selection.start)
    }
  }

  function removeImage() {
    const draft = props.draft
    if (draft.busy || preparing.value || draft.editingImage) return
    removePicture(draft)
    draft.failure = ''
    refocus()
  }

  function stillHere(draft: Draft) {
    return (
      mounted &&
      props.draft === draft &&
      allowUploads.value &&
      !props.chat.history?.sensitive &&
      !props.draft.private &&
      props.online &&
      (props.chat.kind === 'query' || (props.chat.kind === 'channel' && props.chat.joined))
    )
  }

  async function sendImages() {
    const draft = props.draft
    if (
      draft.busy ||
      draft.unsent ||
      draft.editingImage ||
      preparing.value ||
      !draft.image ||
      !props.online
    )
      return
    if (!stillHere(draft)) {
      draft.failure = 'Choose a conversation or join this channel before sharing an image.'
      return
    }
    const items = pictures(draft)
    const issue = checkPictures(items, props.chat.target, location.origin, hosted.value?.shareId)
    if (issue) {
      selectPicture(draft, items, issue.index)
      draft.failure = issue.message
      refocus()
      return
    }
    draft.busy = true
    draft.failure = ''
    try {
      if (!(await beforeImages(items.map((item) => item.text)))) return
      // Post one image and one line at a time. A navigation or uncertain
      // receipt stops the queue, leaving unsent items in the original chat.
      for (let index = 0; index < items.length; index++) {
        if (index) await new Promise((resolve) => window.setTimeout(resolve, 800))
        if (!stillHere(draft)) return
        selectPicture(draft, pictures(draft), 0)
        const { image, text: caption } = items[index]!
        if (image.state !== 'ready' || draft.image !== image || draft.text !== caption) return
        image.published ??= await uploadImage(image.blob, draft.lifetime, hosted.value?.shareId)
        await nextTick()
        if (draft.image !== image) return
        if (!stillHere(draft) || draft.text !== caption) {
          draft.failure = 'Image uploaded. The link is in this draft and hasn’t been sent.'
          return
        }
        await props.send(imageMessage(image.published, caption, image.linkAt))
        if (draft.image !== image) return
        if (draft.text === caption) draft.text = ''
        removePicture(draft)
        if (mounted && draft === props.draft) sent()
      }
    } catch (error) {
      draft.failure = errorText(error)
    } finally {
      const { image, text } = items.at(-1)!
      if (
        !draft.gallery &&
        draft.image === image &&
        draft.text === text &&
        image.state === 'ready' &&
        image.published
      ) {
        draft.text = imageMessage(image.published, text, image.linkAt)
        removePicture(draft)
      }
      draft.busy = false
    }
  }

  return {
    attached,
    preparing,
    uploading,
    canAttach,
    allowUploads,
    count,
    attach,
    removeImage,
    sendImages,
  }
}
