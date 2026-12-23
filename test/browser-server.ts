// Only in the verify image. The browser driver supplies a setup digest then
// synthetic server events on stdin. There is no test route in the web app.
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createWeb } from '../server/app.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'
import { Pastes } from '../server/pastes.ts'
import { Uploads } from '../server/uploads.ts'
import { syntheticIRC } from './irc-server.ts'
import { clip, portrait, sunset } from './preview-sample.ts'

const irc = await syntheticIRC()
irc.unknownModeOnce('#radio')
const store = new Store(':memory:', randomBytes(32))
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]()
const digest = (await input.next()).value
if (!digest || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Expected a test digest')
store.sql.run`UPDATE owner SET setup_hash=${digest}`
const sessionSocket = '/tmp/ghostlight-browser-' + process.pid + '.sock'
const sessions = await startSessions(store, sessionSocket, {
  dial: irc.dial,
  inspectCertificate: irc.inspectCertificate,
})
const pasteDirectory = mkdtempSync('/tmp/ghostlight-pastes-')
let videoUnavailable = true
const app = createWeb(store, {
  sessionSocket,
  origin: process.env.TEST_ORIGIN ?? '',
  publicDir: '/app/public',
  uploads: new Uploads('/tmp/images'),
  pastes: new Pastes(pasteDirectory),
  fetchPreview: async (url, _signal, _origin, _kind, range) => {
    if (url.href === 'https://pictures.example.org/large.webm' && range) {
      if (videoUnavailable) {
        videoUnavailable = false
        throw Error('Temporary failure')
      }
      // Pad the synthetic clip to exercise native playback through a stream.
      const total = 18 * 1024 * 1024
      const data = Buffer.alloc(Math.min(total, range.end + 1) - range.start)
      if (range.start < clip.length) clip.copy(data, 0, range.start)
      return { mime: 'video/webm', data, total }
    }
    if (url.href === 'https://pictures.example.org/clip.webm')
      return { mime: 'video/webm', data: portrait }
    if (
      url.href !== 'https://pictures.example.org/sunset.png?variant=small' &&
      url.href !== 'https://news.example.org/cover'
    )
      throw new Error('No image at this address')
    return { mime: 'image/png', data: sunset }
  },
  fetchPage: async (url) => {
    const html = new Map([
      [
        'https://news.example.org/stories/sunset',
        '<title>Evening &amp; light</title><meta name="description" content="A field guide to the evening sky."><meta property="og:image" content="/cover">',
      ],
      ['https://news.example.org/text-only', '<title>Notes from the observatory</title>'],
    ]).get(url.href)
    if (!html) throw new Error('No page at this address')
    return { mime: 'text/html', data: Buffer.from(html), url }
  },
})
app.server.listen(8080, '0.0.0.0', () => console.log('Ready'))
for await (const line of input) irc.send(line)
await app.stop()
rmSync(pasteDirectory, { recursive: true, force: true })
await sessions.stop()
irc.stop()
store.close()
