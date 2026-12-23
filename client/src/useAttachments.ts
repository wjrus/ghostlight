import { computed, nextTick, onBeforeUnmount } from 'vue'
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

  async function attach(files: FileList) {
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
    draft.failure = ''
    draft.preparingImages = true
    const existing = !!draft.image
    if (!existing) draft.image = { state: 'preparing' }
    refocus()
    try {
      const added: CaptionedImage[] = []
      // Copy the FileList before the picker is cleared, then decode one
      // file at a time. A failed batch leaves the previous draft intact.
      for (const file of Array.from(files))
        added.push({ image: await prepareDraftImage(file), text: '' })
      const current = existing ? pictures(draft) : []
      if (!existing) added[0]!.text = draft.text
      selectPicture(draft, current.concat(added), current.length)
      if (mounted) refocus()
    } catch (error) {
      if (!existing) draft.image = undefined
      draft.failure =
        error instanceof ImageError ? error.message : 'Couldn’t read this image. Try another file.'
    } finally {
      draft.preparingImages = undefined
    }
  }

  function removeImage() {
    const draft = props.draft
    if (draft.busy || preparing.value || draft.editingImage) return
    removePicture(draft)
    draft.failure = ''
    refocus()
  }

  function stillHere() {
    return (
      mounted &&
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
    if (!stillHere()) {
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
        if (!stillHere()) return
        selectPicture(draft, pictures(draft), 0)
        const image = draft.image
        if (image?.state !== 'ready') return
        image.published ??= await uploadImage(image.blob, draft.lifetime, hosted.value?.shareId)
        const text = imageMessage(image.published, draft.text)
        await nextTick()
        if (!stillHere()) {
          draft.failure = 'Image uploaded. The link is in this draft and hasn’t been sent.'
          return
        }
        await props.send(text)
        draft.text = ''
        removePicture(draft)
        if (mounted) sent()
      }
    } catch (error) {
      draft.failure = errorText(error)
    } finally {
      if (!draft.gallery && draft.image?.state === 'ready' && draft.image.published) {
        draft.text = imageMessage(draft.image.published, draft.text)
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
