import type { ChannelPreviewMode } from '../../contract.ts'
import type { Preferences } from './preferences.ts'

// A channel can opt into page cards independently. The account's media
// permissions still apply to uploads, external images, videos and thumbnails.
export function channelPreferences(
  preferences: Preferences,
  mode: ChannelPreviewMode,
): Preferences {
  switch (mode) {
    case 'default':
      return preferences
    case 'expanded':
    case 'collapsed':
      return { ...preferences, linkPreviews: true, previewsCollapsed: mode === 'collapsed' }
    case 'media':
      return { ...preferences, linkPreviews: false }
    case 'off':
      return { ...preferences, linkPreviews: false, imagePreviews: false, externalPreviews: false }
  }
}
