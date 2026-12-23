import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { MAX_PASTE_BYTES, pasteName } from '../contract.ts'
import { ExpiringFiles, type FileQuota } from './uploads.ts'
import { check } from './validation.ts'

export class Pastes extends ExpiringFiles {
  constructor(directory: string, quota: FileQuota = { maxCount: 256, maxBytes: 16 * 1024 * 1024 }) {
    super(directory, {
      ...quota,
      label: 'Paste',
      name: pasteName,
      fileBytes: MAX_PASTE_BYTES,
    })
  }

  async save(data: Buffer, hours: number, active: () => boolean) {
    check(data.length <= MAX_PASTE_BYTES, 'Paste exceeds 128 KiB.', 413)
    check(isUtf8(data), 'Share a UTF-8 text or code snippet.', 415)
    const text = data.toString('utf8')
    check(text.trim(), 'Enter some text to share.')
    // Preserve indentation and line endings. Reject binary data, terminal
    // escape sequences and direction controls that can disguise source code.
    check(
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Bidi_Control}]/u.test(text),
      'Remove control characters before sharing this paste.',
      415,
    )
    return this.publish(data, 'txt', hours, active)
  }

  protected mimeType() {
    return 'text/plain; charset=utf-8'
  }
}

// Existing text links keep their exact bytes by default. A browser or
// unfurler must explicitly prefer HTML to request the formatted view.
export function prefersPage(accept = '') {
  let html = 0,
    plain = 0
  for (const part of accept.toLowerCase().split(',')) {
    const [mime, ...params] = part.trim().split(';')
    const q = params.find((item) => item.trim().startsWith('q='))
    const weight = q ? Number(q.trim().slice(2)) : 1
    if (!(weight > 0 && weight <= 1)) continue
    if (mime.trim() === 'text/html') html = Math.max(html, weight)
    if (mime.trim() === 'text/plain') plain = Math.max(plain, weight)
  }
  return html > plain
}

const css = `
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;background:#f4f6f9;color:#1d293c}
body{max-width:66rem;margin:clamp(1.25rem,5vw,4rem) auto;padding:0 clamp(1rem,4vw,2.4rem)}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem}
h1{font-size:1.25rem;letter-spacing:-.02em;margin:0}
a{padding:.55rem .85rem;border-radius:.55rem;text-decoration:none;color:#fff;background:#066956;font-size:.9rem;font-weight:600}
a:hover{text-decoration:underline}
p{font-size:.88rem;color:#556377}
pre{margin:1.45rem 0 0;padding:clamp(.85rem,3vw,1.6rem);background:white;border:1px solid #ced7e1;border-radius:.75rem;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;font: .9375rem/1.6 ui-monospace,monospace}
@media(prefers-color-scheme:dark){:root{background:#10141b;color:#f2f6fd}pre{background:#191f2b;border-color:#344053}p{color:#a7b5c9}a{background:#75e0c8;color:#0a2228}}
`
export const pagePolicy =
  "default-src 'none'; frame-ancestors 'none'; sandbox; base-uri 'none'; style-src 'sha256-" +
  createHash('sha256').update(css).digest('base64') +
  "'"

// Use only counts and expiration in card metadata. The token has already
// passed the storage allowlist. Paste content appears in one escaped text node.
export function pastePage(name: string, data: Buffer, expiresAt: number, prefix = '/uploads/') {
  check(pasteName.test(name), 'Paste not found.', 404)
  check(/^\/(?:uploads|shared\/[a-f0-9]{32})\/$/.test(prefix), 'Paste not found.', 404)
  const value = data.toString('utf8')
  const lines = (value.match(/\r\n?|\n/g)?.length ?? 0) + Number(!/[\r\n]$/.test(value))
  const title = 'Ghostlight paste · ' + lines + (lines === 1 ? ' line' : ' lines')
  const description =
    'Plain text · ' +
    data.length.toLocaleString('en-US') +
    ' bytes · Expires ' +
    new Date(expiresAt).toISOString().slice(0, 16).replace('T', ' ') +
    ' UTC'
  const text = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return Buffer.from(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Ghostlight">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<style>${css}</style></head>
<body><header><h1>${title}</h1><a href="${prefix}${name}?raw=1">Raw text</a></header>
<p>${description}</p>
<main><pre><code>${text}</code></pre></main></body></html>`)
}
