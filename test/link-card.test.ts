import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { pageLink } from '../previews.ts'
import { createFrontend } from '../server/frontend.ts'
import { parsePage } from '../server/link-card.ts'
import { Previews } from '../server/previews.ts'
import { api, fixture, origin } from './fixture.ts'
import { sunset } from './preview-sample.ts'

const story = 'https://news.example.org/stories/one'
const image = { data: sunset, mime: 'image/png' }
const page = (html: string) => ({ url: new URL(story), mime: 'text/html', data: Buffer.from(html) })
const article = page('<title>Report</title><meta property="og:image" content="cover?size=small">')

test('only eligible external page URLs get cards, independent of image preferences', () => {
  for (const url of [story, story + '?id=10#chapter', 'http://example.org/'])
    assert.equal(pageLink(url, origin), true)
  for (const url of [
    story + '.png',
    story + '?format=webp',
    story + '.pdf',
    story + '.svg',
    story + '?access_token=example',
    story + '/unsubscribe',
    story + '#a\n',
    origin + '/api/session',
    origin + '/uploads/' + 'a'.repeat(32) + '.jpg',
    'http://ghostlight.example.org/',
    'http://127.0.0.1',
    'http://[::1]/',
    'http://server.internal',
    'https://name@example.org',
    'http://example.org:8080',
    'file:///test',
    'mailto:test@example.org',
    'https://news.example.org/' + 'a'.repeat(4096),
  ])
    assert.equal(pageLink(url, origin), false, url)
})

test('parse quoted, entity-encoded HTML, prefer Open Graph and resolve against the final document', async () => {
  const parsed = await parsePage(
    page(`<!doctype html><html><head>
    <title>Generic</title>
    <script>let text = '<meta property="og:title" content="script">'</script>
    <template><meta property="og:title" content="template"></template>
    <base href="../static/">
    <meta name="twitter:title" content="Social">
    <META content="  Coast   &amp;  sky &lt;today&gt; " PROPERTY='og:title'>
    <meta property="og:title" content="second">
    <meta name="description" content="Generic description">
    <meta name="og:description" content="A &#x1F307; &#10; by the sea.">
    <meta property="og:image" content="thumb?a=1&amp;b=2#anchor">
    </head><body>Read more</body>`),
    origin,
  )
  assert.deepEqual(parsed?.card, {
    title: 'Coast & sky <today>',
    description: 'A 🌇 by the sea.',
    thumbnail: true,
  })
  assert.equal(parsed?.image?.href, 'https://news.example.org/static/thumb?a=1&b=2')
  const basic = await parsePage(
    page(`<title>  Good &amp; bad </title><meta name=description content='Good &amp; bad'>
    <body><meta property=og:title content=bad>`),
    origin,
  )
  assert.deepEqual(basic?.card, { title: 'Good & bad', description: '', thumbnail: false })
  assert.equal(await parsePage(page('<body><title>Not metadata</title>'), origin), undefined)
})

test('bounded metadata supports charset labels, Unicode and Twitter fallbacks', async () => {
  const html = '<title>Café</title><meta name=twitter:description content="One&#x202e;two">'
  const parsed = await parsePage(
    { ...page(html), data: Buffer.from(html, 'latin1'), charset: 'iso-8859-1' },
    origin,
  )
  assert.equal(parsed?.card.title, 'Café')
  assert.equal(parsed?.card.description, 'One two')
  const text = '🌇'.repeat(500)
  const long = await parsePage(
    page(
      `<meta name="twitter:title" content="${text}"><meta name="description" content="${text} more">`,
    ),
    origin,
  )
  assert.equal(long?.card.title, '🌇'.repeat(119) + '…')
  assert.equal(long?.card.description, '🌇'.repeat(299) + '…')
})

test('image metadata cannot opt into local, non-web or downgraded connections', async () => {
  for (const target of [
    origin + '/cover',
    'file:///test',
    'javascript:void(0)',
    'data:image/png,img',
    'http://news.example.org/thumb',
    '//host.local/img',
    '//[::1]/',
    'https://user@news.example.org/',
  ]) {
    const result = await parsePage(
      page(`<title>Headline</title><meta property="og:image" content="${target}">`),
      origin,
    )
    assert.equal(result?.card.thumbnail, false, target)
    assert.equal(result?.image, undefined)
  }
})

test('page and image requests share limits, reuse metadata and only fetch advertised thumbnails on demand', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const pages: string[] = []
  const images: string[] = []
  const previews = new Previews(
    origin,
    async (url) => {
      images.push(url.href)
      return image
    },
    async (url) => {
      pages.push(url.href)
      if (url.href.endsWith('bad')) throw new Error('Unavailable')
      return article
    },
  )
  const active = () => true
  await assert.rejects(previews.thumbnail(story, active), { status: 409 })
  assert.equal(await previews.page(origin, active), undefined)
  const cards = await Promise.all([story, story + '#part'].map((url) => previews.page(url, active)))
  assert.deepEqual(cards[0], { title: 'Report', description: '', thumbnail: true })
  assert.equal(cards[0], cards[1])
  assert.deepEqual(pages, [story])
  assert.deepEqual(images, [])
  for (const url of [story, story + '#other'])
    assert.equal(await previews.thumbnail(url, active), image)
  assert.deepEqual(images, ['https://news.example.org/stories/cover?size=small'])
  assert.equal(await previews.page(story + '/bad', active), undefined)
  assert.equal(await previews.page(story + '/bad', active), undefined)
  assert.equal(pages.length, 2)
  for (let i = 0; i < 45; i++) await previews.get(story + '/' + i + '.jpg', active)
  await assert.rejects(previews.get(story + '/next.jpg', active), { status: 429 })
  assert.equal(images.length + pages.length, 48)
  t.mock.timers.tick(301_000)
  await assert.rejects(previews.thumbnail(story, active), { status: 409 })
  assert.deepEqual(await previews.page(story, active), cards[0])
  assert.equal(await previews.thumbnail(story, active), image)
})

test('standalone frontend has no IRC API and verifies sessions with the persistent service, even on cached previews', async (t) => {
  const app = await fixture()
  const { port } = app.server.address() as AddressInfo
  let pages = 0
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const frontend = createFrontend(
    {
      origin,
      fetchPage: async (url) => {
        pages++
        if (url.search) {
          started.resolve()
          await finish.promise
        }
        return article
      },
      fetchPreview: async () => image,
    },
    new URL('http://127.0.0.1:' + port),
  )
  frontend.server.listen(0, '127.0.0.1')
  await once(frontend.server, 'listening')
  t.after(async () => {
    finish.resolve()
    await frontend.close()
    await app.stop()
  })
  const http = api(frontend.server)
  const cookie = await app.login()
  const body = { url: story }
  assert.equal((await http('state', undefined, cookie)).status, 404)
  assert.equal((await http('logout', {}, cookie)).status, 404)
  assert.equal((await http('link-preview', body)).status, 401)
  assert.equal(
    (await http('link-preview', body, cookie, { Origin: 'https://other.example.org' })).status,
    403,
  )
  assert.equal(
    (await http('link-preview', body, cookie, { 'Sec-Fetch-Site': 'cross-site' })).status,
    403,
  )
  assert.equal((await http('link-thumbnail', body, cookie)).status, 409)
  assert.equal(pages, 0)
  const card = await http('link-preview', body, cookie)
  assert.equal(card.status, 200)
  assert.deepEqual(card.json, { title: 'Report', description: '', thumbnail: true })
  assert.equal(card.headers['cache-control'], 'no-store')
  const thumb = await http('link-thumbnail', body, cookie)
  assert.equal(thumb.headers['content-type'], 'image/png')
  assert.match(thumb.headers['content-security-policy'], /sandbox/)
  assert.deepEqual(thumb.bytes, sunset)
  const pending = http('link-preview', { url: story + '?pending' }, cookie)
  await started.promise
  await app.http('logout', {}, cookie)
  finish.resolve()
  assert.equal((await pending).status, 401)
  for (const path of ['link-preview', 'link-thumbnail', 'preview'])
    assert.equal((await http(path, body, cookie)).status, 401)
})
