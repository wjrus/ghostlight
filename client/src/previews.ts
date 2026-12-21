import { previewLink } from '../../contract.ts'
import { pageLink } from '../../previews.ts'
import type { Preferences } from './preferences.ts'

export type PreviewPreferences = Pick<
  Preferences,
  'linkPreviews' | 'imagePreviews' | 'externalPreviews' | 'previewsCollapsed'
>

export interface Preview {
  kind: 'upload' | 'external' | 'page'
  url: string
  ordinal: number
}

// Only consider canonical links already accepted by the IRC renderer. Number
// anchors before filtering, so a setting change cannot hide a different card.
export function previewSources(
  runs: readonly { link?: string }[],
  origin: string,
  settings: PreviewPreferences,
): Preview[] {
  const result: Preview[] = []
  const seen = new Set<string>()
  let ordinal = 0
  for (const { link } of runs) {
    if (!link) continue
    const index = ordinal++
    const image = previewLink(link, origin)
    if (image) {
      if (!settings.imagePreviews || (image === 'external' && !settings.externalPreviews)) continue
    } else if (!settings.linkPreviews || !pageLink(link, origin)) continue
    const resource = link.replace(/#.*$/, '')
    if (seen.has(resource)) continue
    seen.add(resource)
    result.push({ kind: image ?? 'page', url: image ? resource : link, ordinal: index })
    if (result.length === 3) break
  }
  return result
}

// Only explicitly hidden previews are remembered. A reveal when previews
// start collapsed applies to this visit, never to the next page load.
const historyKey = 'epic-collapsed-previews'
const maxHidden = 256
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^\d{1,16}\.\d{1,6}$/.test(id)

export function previewHistory(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  const hidden = new Set<string>()
  try {
    const saved = storage().getItem(historyKey)
    const parsed: unknown = saved && saved.length <= 8192 ? JSON.parse(saved) : []
    if (Array.isArray(parsed)) {
      for (const id of parsed.slice(-maxHidden)) if (validId(id)) hidden.add(id)
    }
  } catch {
    // Private browsing or invalid storage should not prevent manual hiding.
  }
  return {
    has: (id: string) => hidden.has(id),
    set(id: string, collapsed: boolean) {
      if (!validId(id)) return
      hidden.delete(id)
      if (collapsed) hidden.add(id)
      if (hidden.size > maxHidden) hidden.delete(hidden.values().next().value!)
      try {
        storage().setItem(historyKey, JSON.stringify([...hidden]))
      } catch {
        // Keep the in-memory choice until the tab is reloaded.
      }
    },
  }
}
