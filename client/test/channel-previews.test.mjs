import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelPreferences } from '../src/channel-previews.ts'
import { displayPreferences } from '../src/preferences.ts'

test('channel previews follow account defaults or override only the selected behavior', () => {
  const prefs = Object.freeze(displayPreferences({ seconds: true, monospace: true, notify: true }))
  assert.equal(channelPreferences(prefs, 'default'), prefs)
  assert.deepEqual(channelPreferences(prefs, 'collapsed'), { ...prefs, previewsCollapsed: true })
  const hidden = { ...prefs, previewsCollapsed: true, linkPreviews: false }
  assert.deepEqual(channelPreferences(hidden, 'expanded'), prefs)
  assert.deepEqual(channelPreferences(hidden, 'collapsed'), { ...hidden, linkPreviews: true })
  assert.deepEqual(channelPreferences(prefs, 'off'), {
    ...prefs,
    imagePreviews: false,
    externalPreviews: false,
    linkPreviews: false,
  })
})

test('media-only preserves collapse preferences and no mode relaxes media limits', () => {
  for (const imagePreviews of [false, true]) {
    for (const externalPreviews of [false, true]) {
      for (const previewsCollapsed of [false, true]) {
        const prefs = Object.freeze(
          displayPreferences({
            imagePreviews,
            externalPreviews,
            previewsCollapsed,
            linkPreviews: true,
          }),
        )
        assert.deepEqual(channelPreferences(prefs, 'media'), { ...prefs, linkPreviews: false })
        for (const mode of ['default', 'expanded', 'media', 'collapsed', 'off']) {
          const result = channelPreferences(prefs, mode)
          assert.equal(result.imagePreviews, mode !== 'off' && imagePreviews)
          assert.equal(result.externalPreviews, mode !== 'off' && externalPreviews)
        }
      }
    }
  }
})
