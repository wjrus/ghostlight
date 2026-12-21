import { finished } from 'node:stream/promises'
import { SAXParser } from 'parse5-sax-parser'
import { externalLink, type LinkCard } from '../previews.ts'
import type { fetchPage } from './preview-fetch.ts'

type Page = Awaited<ReturnType<typeof fetchPage>>
export interface PagePreview {
  card: LinkCard
  image?: URL
}

function clean(value: string, limit: number) {
  const plain = value
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (plain.length <= limit) return plain
  const points = Array.from(plain.slice(0, 2 * limit + 1))
  return points.length <= limit
    ? plain
    : points
        .slice(0, limit - 1)
        .join('')
        .trimEnd() + '…'
}

function decode({ data, charset }: Page) {
  try {
    return new TextDecoder(charset || 'utf-8').decode(data)
  } catch {
    return data.toString('utf8')
  }
}

const headTags = new Set([
  'html',
  'head',
  'script',
  'noscript',
  'style',
  'link',
  'meta',
  'base',
  'title',
])
const imageFields = [
  'og:image:secure_url',
  'og:image',
  'og:image:url',
  'twitter:image',
  'twitter:image:src',
  'image_src',
]

// Read only the head of a bounded response. The tokenizer handles character
// references and raw script text. Never evaluate scripts or return markup.
export async function parsePage(page: Page, origin: string): Promise<PagePreview | undefined> {
  const parser = new SAXParser()
  const fields = new Map<string, string>()
  let title = ''
  let inTitle = false
  let templateDepth = 0
  let base: URL | undefined
  parser.on('startTag', ({ tagName, attrs }) => {
    if (tagName === 'template') templateDepth++
    if (templateDepth) return
    if (!headTags.has(tagName)) return parser.stop()
    if (tagName === 'title' && !title) inTitle = true
    const attr = (key: string) => attrs.find((a) => a.name === key)?.value.trim() ?? ''
    if (tagName === 'base' && !base && attr('href'))
      base = URL.parse(attr('href'), page.url) ?? undefined
    if (
      tagName === 'link' &&
      attr('rel').toLowerCase().split(/\s+/).includes('image_src') &&
      !fields.has('image_src')
    )
      fields.set('image_src', attr('href'))
    if (tagName !== 'meta') return
    const key = (attr('property') || attr('name')).toLowerCase()
    const content = attr('content')
    if (content && !fields.has(key)) fields.set(key, content)
  })
  parser.on('endTag', ({ tagName }) => {
    if (tagName === 'template' && templateDepth) templateDepth--
    if (templateDepth) return
    if (tagName === 'title') inTitle = false
    if (tagName === 'head') parser.stop()
  })
  parser.on('text', ({ text }) => {
    if (inTitle && !templateDepth) title += text
  })
  const done = finished(parser)
  parser.end(decode(page))
  await done
  const heading = clean(fields.get('og:title') || fields.get('twitter:title') || title, 120)
  const description = clean(
    fields.get('og:description') ||
      fields.get('twitter:description') ||
      fields.get('description') ||
      '',
    300,
  )
  if (!heading && !description) return
  let image: URL | undefined
  for (const key of imageFields) {
    const value = fields.get(key)
    if (!value) continue
    const url = URL.parse(value, base ?? page.url)
    if (!url || (page.url.protocol === 'https:' && url.protocol !== 'https:')) continue
    image = externalLink(url.href, origin)
    if (image) break
  }
  return {
    card: {
      title: heading || page.url.hostname,
      description: heading === description ? '' : description,
      thumbnail: Boolean(image),
    },
    image,
  }
}
