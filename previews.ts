import { previewHost, previewLink, validChannel, type Message } from './contract.ts'

// POST /api/link-preview {url} returns metadata or 204. The browser asks for
// /api/link-thumbnail with the same page URL. Image URLs stay on the server.
export interface LinkCard {
  title: string
  description: string
  thumbnail: boolean
}

export function externalLink(raw: string, origin: string): URL | undefined {
  if (raw.length > 4096 || !/^https?:\/\//i.test(raw) || /[\s\\\x00-\x1f\x7f]/u.test(raw)) return
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return
  }
  if (url.username || url.password || url.port || !previewHost(url.hostname)) return
  if (url.hostname === new URL(origin).hostname) return
  url.hash = ''
  return url
}

// Whole-file fallback for origins without range support. Seekable clips
// only need a small container probe and bounded reads during playback.
export const MAX_VIDEO_BYTES = 16 * 1024 * 1024
export const MAX_STREAM_VIDEO_BYTES = 128 * 1024 * 1024
export const VIDEO_PREFIX_BYTES = 256 * 1024
export const VIDEO_CHUNK_BYTES = 2 * 1024 * 1024
export const videoTypes = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg', 'video/x-m4v']
const videoFormat = /^(?:mp4|m4v|mov|webm|ogv)$/i

function hasVideoFormat(url: URL) {
  return (
    videoFormat.test(url.pathname.split('.').at(-1) ?? '') ||
    videoFormat.test(url.searchParams.get('format') ?? '') ||
    videoFormat.test(url.searchParams.get('fm') ?? '')
  )
}

export function videoLink(raw: string, origin: string): boolean {
  const url = externalLink(raw, origin)
  return !!url && hasVideoFormat(url) && !previewLink(raw, origin)
}

const file =
  /\.(?:avif|bmp|ico|svgz?|tiff?|heic|mp[34]|m4[av]|ogg|wav|mov|mkv|webm|avi|flac|pdf|docx?|xlsx?|pptx?|zip|gz|xz|rar|7z|bz2|tar|dmg|exe|msi|apk|iso|woff2?|css|js|json|xml|txt)$/i

export function pageLink(raw: string, origin: string): boolean {
  const url = externalLink(raw, origin)
  if (!url || previewLink(raw, origin) || file.test(url.pathname) || hasVideoFormat(url))
    return false
  // Avoid following common one-click actions or consuming sign-in links.
  if (
    /\/(?:logout|sign[-_]?out|unsubscribe|reset[-_]?password|magic[-_]?link)(?:\/|$)/i.test(
      url.pathname,
    )
  )
    return false
  for (const key of url.searchParams.keys()) {
    if (/^(?:.*[_-])?(?:token|password|secret|auth|signature|code|api[_-]?key)$/i.test(key))
      return false
  }
  return true
}

// Match EPIC5's stock channel announcements in both scrollback and live
// messages. Never infer activity from text that an IRC user can send as chat.
export function channelActivity(
  message: Message,
): 'join' | 'part' | 'quit' | 'nick' | 'mode' | undefined {
  if (message.kind !== 'event' || message.highlight || !validChannel(message.target)) return
  const text = message.text
  if (/^\*\*\* \S+ \(\S*\) has joined channel [#&]\S+(?: \(\+[ov]\)){0,2}$/.test(text))
    return 'join'
  if (/^\*\*\* \S+ has left channel [#&]\S+(?: because \(.*\))?$/.test(text)) return 'part'
  if (/^\*\*\* Signoff: \S+ \(.*\)$/.test(text)) return 'quit'
  if (/^\*\*\* \S+ is now known as \S+$/.test(text)) return 'nick'
  if (/^\*\*\* Mode change ".+" on channel [#&]\S+ by \S+$/.test(text)) return 'mode'
  return undefined
}
