import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxBetween, clampPoint, viewport } from '../src/annotation.ts'
import { bytesLeft, emptyDraft } from '../src/composer.ts'
import { expectedImageUrl } from '../src/uploads.ts'
import {
  checkPictures,
  movePicture,
  pictures,
  removePicture,
  selectPicture,
} from '../src/gallery.ts'

const photo = (text, lifetime) => ({ text, lifetime, image: { state: 'ready', type: 'image/png' } })
const target = '#radio'
const origin = 'https://chat.example.org'

test('selecting, reordering and deleting images preserves individual captions and expirations', () => {
  const draft = emptyDraft()
  const items = [photo('one', 1), photo('two', 24), photo('three', 168), photo('four', 720)]
  selectPicture(draft, items, 1)
  assert.equal(draft.text, 'two')
  draft.text = 'new caption'
  movePicture(draft, -1)
  movePicture(draft, -1)
  assert.deepEqual(
    pictures(draft).map((item) => item.text),
    ['new caption', 'one', 'three', 'four'],
  )
  selectPicture(draft, pictures(draft), 3)
  movePicture(draft, -1)
  assert.deepEqual(
    pictures(draft).map((item) => item.lifetime),
    [24, 1, 720, 168],
  )
  removePicture(draft)
  assert.equal(draft.text, 'three')
  removePicture(draft)
  removePicture(draft)
  assert.equal(draft.text, 'new caption')
  assert.equal(draft.lifetime, 24)
  removePicture(draft)
  assert.equal(draft.text, 'new caption')
  assert.equal(draft.image, undefined)
  assert.equal(draft.gallery, undefined)
  assert.deepEqual(pictures(draft), [])
})

test('any invalid line prevents the entire image group from uploading', () => {
  for (const invalid of ['/quit', '  /me waves', 'line\nbreak', 'a\0b', '🙂'.repeat(150)]) {
    const items = [photo('yes', 1), photo(invalid, 24), photo('other', 720)]
    assert.equal(checkPictures(items, target, origin)?.index, 1)
  }
  assert.equal(checkPictures([photo('one'), photo('two')], target, origin), undefined)
})

test('inline images count both separators and cannot turn a caption into a command', () => {
  const caption = 'x'.repeat(bytesLeft(target, expectedImageUrl(origin, 'image/png')) - 2)
  const item = photo(caption)
  item.image.linkAt = 2
  const issue = () => checkPictures([item], target, origin)
  assert.equal(issue(), undefined)
  item.text += '🙂'
  assert.match(issue().message, /4 UTF-8 bytes/)
  for (const text of ['/quit', '  /msg bob hi', ' /me waves']) {
    item.text = text
    item.image.linkAt = text.length
    assert.match(issue().message, /EPIC5 command/)
  }
})

test('reverse selections cover whole pixels and subsequent edits are clamped to the crop', () => {
  const crop = { tool: 'crop', from: { x: 87.2, y: 60.9 }, to: { x: 12.5, y: 14.7 } }
  const size = { width: 100, height: 75 }
  assert.deepEqual(viewport(size, []), { x: 0, y: 0, ...size })
  const rect = boxBetween(crop)
  assert.deepEqual(rect, { x: 12, y: 14, width: 76, height: 47 })
  assert.deepEqual(viewport(size, [crop, { tool: 'arrow' }]), rect)
  assert.deepEqual(clampPoint(111, -3, rect), { x: 88, y: 14 })
})
