import { previewLink } from '../../contract.ts'

export interface Preview {
  kind: 'upload' | 'external'
  url: string
}

// Work from the canonical URLs already accepted by the IRC link renderer.
// Fragments stay on the original anchors. Two fragments share one image.
export function previewSources(
  runs: readonly { link?: string }[],
  origin: string,
  external: boolean,
): Preview[] {
  const result: Preview[] = []
  for (const { link } of runs) {
    if (!link) continue
    const kind = previewLink(link, origin)
    if (!kind || (kind === 'external' && !external)) continue
    const url = link.replace(/#.*$/, '')
    if (!result.some((image) => image.url === url)) result.push({ kind, url })
    if (result.length === 3) break
  }
  return result
}
