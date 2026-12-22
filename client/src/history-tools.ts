import { previewLink, type Message } from '../../contract.ts'
import { videoLink } from '../../previews.ts'
import { previewSources, type PreviewPreferences } from './previews.ts'
import { fold, plainText, textRuns } from './chat.ts'

// Build each midnight in the browser's time zone. Adding 24 hours would
// shift a day's first message on either side of a clock change.
export function monthEdges(year: number, month: number): number[] {
  const days = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: days + 1 }, (_, index) => +new Date(year, month, index + 1))
}

export function inConversation(message: Message, nick: string, own = ''): boolean {
  if (!nick || message.self) return true
  const selected = fold(nick)
  const me = fold(own)
  if (fold(message.nick) === selected) return true
  // EPIC5 nick characters, including brackets and backslashes. Compare
  // complete tokens so "Ada" does not also focus "Adaline" or "Ada-away".
  for (const [token] of fold(plainText(message.text)).matchAll(/[A-}0-9-]+/g)) {
    if (token === selected || token === me) return true
  }
  return false
}

export type LinkKind = 'all' | 'image' | 'video'

// Match only links recognized by the transcript. Derive categories from
// URL syntax alone. Preview permissions are applied separately before use.
export function sharedLinks(text: string, origin: string, prefs: PreviewPreferences) {
  const runs = textRuns(text)
  const previews = previewSources(runs, origin, prefs)
  const links = new Set<string>()
  const items = []
  let ordinal = 0
  for (const { link: url } of runs) {
    if (!url) continue
    const index = ordinal++
    if (links.has(url)) continue
    links.add(url)
    const parsed = new URL(url)
    items.push({
      url,
      host: parsed.host,
      kind: previewLink(url, origin) ? 'image' : videoLink(url, origin) ? 'video' : 'link',
      preview: previews.find((preview) => preview.ordinal === index),
    })
  }
  return {
    caption: runs
      .filter((run) => !run.link)
      .flatMap((run) => run.fragments.map((fragment) => fragment.text))
      .join('')
      .trim(),
    links: items,
  }
}
