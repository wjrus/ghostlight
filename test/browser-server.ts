// Only in the verify image. The browser driver supplies a setup digest then
// synthetic server events on stdin. There is no test route in the web app.
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { createApp } from '../server/app.ts'
import { Store } from '../server/store.ts'
import { Uploads } from '../server/uploads.ts'
import { syntheticIRC } from './irc-server.ts'
import { sunset } from './preview-sample.ts'

const irc = await syntheticIRC()
const store = new Store(':memory:', randomBytes(32))
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]()
const digest = (await input.next()).value
if (!digest || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Expected a test digest')
store.sql.run`UPDATE owner SET setup_hash=${digest}`
const app = createApp(store, {
  origin: process.env.TEST_ORIGIN ?? '',
  publicDir: '/app/public',
  uploads: new Uploads('/tmp/images'),
  fetchPreview: async (url) => {
    if (url.href !== 'https://pictures.example.org/sunset.png?variant=small')
      throw new Error('No image at this address')
    return { mime: 'image/png', data: sunset }
  },
  dial: irc.dial,
  inspectCertificate: irc.inspectCertificate,
})
app.server.listen(8080, '0.0.0.0', () => console.log('Ready'))
for await (const line of input) irc.send(line)
await app.stop()
irc.stop()
store.close()
