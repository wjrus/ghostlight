/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Locator, Page, Request } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

const news = 'https://news.example.org'
const story = news + '/stories/sunset'
const picture = 'https://pictures.example.org/sunset.png?variant=small'

async function checkVideo(locator: Locator, width: number, height: number) {
  const decoded = await locator.evaluate(async (video: HTMLVideoElement) => {
    if (!video.paused || video.autoplay || !video.controls) throw Error('Unexpected video controls')
    video.muted = true
    await video.play()
    video.pause()
    return [video.videoWidth, video.videoHeight]
  })
  assert.deepEqual(decoded, [width, height])
  const box = await locator.boundingBox()
  assert.ok(box && Math.abs(box.width - (box.height * width) / height) < 1)
}

async function checkVideoScroll(log: Locator, video: Locator) {
  // A quick scroll pauses the clip without throwing away the player or seek.
  const prior = await video.elementHandle()
  const playback = await video.evaluate(async (element: HTMLVideoElement) => {
    const viewport = element.closest('[role="log"]')!
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    element.currentTime = 0.25
    await element.play()
    if (element.paused) throw Error('Clip did not start')
    viewport.scrollTop = 0
    // Observe playback state after scrolling, even if the pause event has
    // already fired. Check the actual distance past the preload margin.
    const deadline = performance.now() + 1500
    while (element.isConnected && !element.paused && performance.now() < deadline) await frame()
    const distance = element.getBoundingClientRect().top - viewport.getBoundingClientRect().bottom
    viewport.scrollTop = viewport.scrollHeight
    await frame()
    await frame()
    return {
      distance,
      connected: element.isConnected,
      paused: element.paused,
      ended: element.ended,
      time: element.currentTime,
    }
  })
  assert.ok(playback.distance > 80, 'Clip must scroll beyond the preload margin')
  assert.equal(playback.connected, true)
  assert.equal(playback.paused, true)
  assert.equal(playback.ended, false)
  assert.ok(playback.time >= 0.2)
  await video.scrollIntoViewIfNeeded()
  // A sustained departure releases the source. A delayed event from the old
  // player must have no effect on its replacement.
  await log.evaluate((node) => (node.scrollTop = 0))
  await video.waitFor({ state: 'detached' })
  assert.equal(await prior.getAttribute('src'), null)
  await log.evaluate((node) => (node.scrollTop = node.scrollHeight))
  await video.waitFor()
  await prior.dispatchEvent('error')
  await checkVideo(video, 180, 320)
  await prior.dispose()
}

export async function savePreference(page: Page, change: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        reply.request().method() === 'POST' && new URL(reply.url()).pathname === '/api/preferences',
    ),
    change(),
  ])
  assert.equal(response.status(), 200)
}

async function checkTabSelections(page: Page, radioLink: string) {
  const coffee = page.getByRole('log', { name: '#coffee' })
  const other = await page.context().newPage()
  other.setDefaultTimeout(7500)
  try {
    await other.goto(new URL(page.url()).origin)
    await other.getByTitle('#radio', { exact: true }).click()
    const radio = other.getByRole('log', { name: '#radio' })
    await radio.waitFor()
    await page.reload()
    await coffee.getByAltText('Link thumbnail').waitFor()
    await other.reload()
    await radio.getByRole('link', { name: radioLink }).waitFor()
    assert.equal(await radio.locator('.link-card').count(), 0)
    assert.ok(await coffee.isVisible())

    // A stale tab should choose an open chat without trying to rejoin the old one.
    await other.evaluate(() => {
      const key = 'ghostlight-active-chat'
      const selected = sessionStorage.getItem(key)
      if (!selected?.endsWith('/#radio')) throw new Error('Missing tab selection')
      sessionStorage.setItem(key, selected.replace(/#radio$/, '#closed'))
    })
    const attempts: string[] = []
    other.on('request', (request) => {
      const url = new URL(request.url())
      if (
        ['/api/join', '/api/query'].includes(url.pathname) ||
        url.searchParams.get('target') === '#closed'
      )
        attempts.push(url.pathname)
    })
    await other.reload()
    await radio.getByRole('link', { name: radioLink }).waitFor()
    assert.deepEqual(attempts, [])
    assert.ok(
      await other.evaluate(() =>
        sessionStorage.getItem('ghostlight-active-chat')?.endsWith('/#radio'),
      ),
    )
  } finally {
    await other.close()
  }
}

async function exerciseChannelOverride(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
  requestCount: () => number,
) {
  async function choose(channel: string, name: string) {
    const label = 'Link previews for ' + channel
    const trigger = page.getByRole('button', { name: label, exact: true })
    assert.equal(await trigger.getAttribute('title'), label)
    assert.equal(await trigger.innerText(), '')
    assert.ok(await trigger.locator('svg').isVisible())
    await trigger.click()
    const radio = page.getByRole('radio', { name, exact: true })
    assert.equal(await radio.isChecked(), false)
    await savePreference(page, () => radio.check())
    if (channel === '#radio' && name === 'Media only') await capture('channel-settings')
    if (name === 'Click to expand') await capture('channel-settings-phone')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
  }

  const radio = page.getByRole('log', { name: '#radio' })
  const upload = await radio.locator('.formatted a[href*="/uploads/"]').getAttribute('href')
  assert.ok(upload)
  async function checkImages(scope: Locator) {
    const images = scope.getByAltText('Shared image')
    await images.nth(1).waitFor()
    assert.equal(await images.first().getAttribute('src'), upload)
    assert.match((await images.nth(1).getAttribute('src')) ?? '', /^blob:/)
  }

  const before = requestCount()
  await choose('#radio', 'Media only')
  await radio.locator('.link-card').first().waitFor({ state: 'detached' })
  assert.equal(await radio.getByRole('link', { name: story }).getAttribute('href'), story)
  await checkImages(radio)
  const fresh = news + '/latest'
  receive(':bob!test@example.org PRIVMSG #radio :' + fresh)
  const link = radio.getByRole('link', { name: fresh })
  await link.scrollIntoViewIfNeeded()
  assert.equal(await link.getAttribute('href'), fresh)
  assert.equal(await radio.locator('.link-card').count(), 0)
  await page.reload()
  await link.waitFor()
  await checkImages(radio)
  assert.equal(await radio.locator('.link-card').count(), 0)
  assert.equal(requestCount(), before, 'No page or thumbnail requests in images-only channels')

  // The same page still gets a card in a different channel. Toggling there
  // must preserve both kinds of image and all three anchors in a mixed row.
  await page.getByTitle('#coffee', { exact: true }).click()
  const coffee = page.getByRole('log', { name: '#coffee' })
  await coffee.waitFor()
  // These wrap on the phone, leaving enough history to scroll past the
  // player without resizing the viewport or flooding the fixture with rows.
  const earlier = 'A little channel history before the clip. '.repeat(6)
  for (let i = 0; i < 6; i++) receive(':bob!test@example.org PRIVMSG #coffee :' + earlier + i)
  const links = [story, upload, picture]
  receive(':bob!test@example.org PRIVMSG #coffee :' + links.join(' '))
  const mixed = coffee.locator('.line .body').filter({ hasText: story })
  const thumbnail = mixed.getByAltText('Link thumbnail')
  await mixed.scrollIntoViewIfNeeded()
  await thumbnail.waitFor()
  await checkImages(mixed)
  const after = requestCount()
  await choose('#coffee', 'Media only')
  await mixed.locator('.link-card').waitFor({ state: 'detached' })
  await checkImages(mixed)
  const anchors = await mixed
    .locator('.formatted a')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))
  assert.deepEqual(anchors, links)
  assert.equal(requestCount(), after)
  const url = 'https://pictures.example.org/clip.webm'
  const video = coffee.getByLabel('Shared video')
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await choose('#coffee', 'Click to expand')
  const requests: string[] = []
  const track = (request: Request) => {
    if (request.url().endsWith('/api/preview')) requests.push(request.postDataJSON().url)
  }
  page.on('request', track)
  receive(':bob!test@example.org PRIVMSG #coffee :' + url)
  const show = coffee.getByRole('button', { name: 'Show video preview' })
  await show.waitFor()
  assert.deepEqual(requests, [])
  assert.equal(requestCount(), after)
  await show.click()
  await video.waitFor()
  assert.match((await video.getAttribute('src')) ?? '', /^blob:/)
  await checkVideo(video, 180, 320)
  assert.deepEqual(requests, [url])
  await video.scrollIntoViewIfNeeded()
  await capture('video-phone')
  await checkVideoScroll(coffee, video)
  assert.deepEqual(requests, [url, url])
  await coffee.getByRole('button', { name: 'Hide video preview' }).click()
  await show.waitFor()
  await show.click()
  await video.waitFor()
  await choose('#coffee', 'Off')
  await coffee.locator('.preview-list').first().waitFor({ state: 'detached' })
  assert.equal(await coffee.getByRole('link', { name: url }).getAttribute('href'), url)
  await page.reload()
  await coffee.getByRole('link', { name: url }).waitFor()
  assert.equal(await coffee.locator('.preview-list').count(), 0)
  assert.equal(requestCount(), after)
  assert.deepEqual(requests, [url, url, url])
  page.off('request', track)
  await choose('#coffee', 'Media only')
  await video.waitFor()
  assert.equal(await coffee.locator('.link-card').count(), 0)
  assert.ok(await coffee.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const large = 'https://pictures.example.org/large.webm'
  receive(':bob!test@example.org PRIVMSG #coffee :' + large)
  const row = coffee.locator('.line .body').filter({ hasText: large })
  const retry = row.getByRole('button', { name: 'Retry video preview' })
  await retry.waitFor()
  assert.equal(await row.getByRole('link').getAttribute('href'), large)
  await capture('video-retry-phone')
  const reserved = await row.locator('.player').boundingBox()
  await retry.click()
  const stream = row.getByLabel('Shared video')
  await stream.waitFor()
  assert.match(
    (await stream.getAttribute('src')) ?? '',
    /^\/api\/preview\?video=[A-Za-z0-9_-]{32}$/,
  )
  await checkVideo(stream, 320, 180)
  const loaded = await stream.boundingBox()
  assert.ok(reserved && loaded && Math.abs(reserved.height - loaded.height) < 1)
  await capture('video-stream-phone')
  await row.getByRole('button', { name: 'Hide video preview' }).click()
  await stream.waitFor({ state: 'detached' })
  assert.equal(await row.getByText('Video unavailable').count(), 0)
  await page.setViewportSize(viewport)
  await choose('#coffee', 'Expand automatically')
  await thumbnail.waitFor()
  await choose('#coffee', 'Account defaults')

  await checkTabSelections(page, fresh)
  await page.getByTitle('#radio', { exact: true }).click()
  await link.waitFor()
  assert.equal(await radio.locator('.link-card').count(), 0)
  await choose('#radio', 'Account defaults')
  await radio.getByAltText('Link thumbnail').waitFor()
}

export async function exerciseLinks(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const origin = new URL(page.url()).origin
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const setting = (name: string) => page.getByRole('checkbox', { name, exact: true })
  const metadata: string[] = []
  const thumbnails: string[] = []
  const track = (request: Request) => {
    if (request.method() !== 'POST') return
    if (request.url() === origin + '/api/link-preview') metadata.push(request.postDataJSON().url)
    if (request.url() === origin + '/api/link-thumbnail')
      thumbnails.push(request.postDataJSON().url)
  }
  async function incoming(url: string) {
    receive(':bob!test@example.org PRIVMSG #radio :' + url)
    const row = page.locator('.transcript .line .body').filter({ hasText: url })
    const link = row.locator('.formatted a')
    await link.scrollIntoViewIfNeeded()
    assert.equal(await link.getAttribute('href'), url)
    return row
  }

  let direct = 0
  const external = /^https:\/\/(?:news|pictures)\.example\.org\//
  await page.context().route(external, (route) => {
    direct++
    return route.abort()
  })
  page.on('request', track)
  try {
    await openSettingsSection(page, 'Previews')
    assert.ok(await setting('Show link previews').isChecked())
    await setting('Start previews collapsed').check()
    await setting('Preview external images and videos').uncheck()
    await button('Close dialog').click()

    const row = await incoming(story)
    const show = row.getByRole('button', { name: 'Show link preview' })
    const title = row.getByText('Evening & light', { exact: true })
    const thumbnail = row.getByAltText('Link thumbnail')
    await show.waitFor()
    await capture('link-collapsed')
    assert.deepEqual(metadata, [], 'Collapsed links must stay local until expanded')
    assert.deepEqual(thumbnails, [])

    await show.click()
    await title.waitFor()
    await row.getByText('A field guide to the evening sky.', { exact: true }).waitFor()
    assert.equal(await row.locator('.link-card a').getAttribute('href'), story)
    assert.equal(await thumbnail.isVisible(), false)
    await openSettingsSection(page, 'Previews')
    await setting('Start previews collapsed').uncheck()
    assert.deepEqual(metadata, [story])
    assert.deepEqual(thumbnails, [], 'External images are disabled')
    await setting('Preview external images and videos').check()
    await button('Close dialog').click()

    await thumbnail.waitFor()
    const src = await thumbnail.evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      return img.currentSrc
    })
    assert.match(src, /^blob:/)
    assert.deepEqual(thumbnails, [story])
    await row.getByRole('button', { name: 'Hide link preview' }).click()
    await title.waitFor({ state: 'hidden' })
    assert.equal(await row.locator('.formatted a').getAttribute('href'), story)
    await show.click()
    await thumbnail.waitFor()

    const notes = await incoming(news + '/text-only')
    await notes.getByText('Notes from the observatory', { exact: true }).waitFor()
    assert.equal(await notes.locator('img').count(), 0)
    const unavailable = news + '/broken'
    const [reply, broken] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === origin + '/api/link-preview' &&
          response.request().postDataJSON().url === unavailable,
      ),
      incoming(unavailable),
    ])
    assert.equal(reply.status(), 204)
    await broken.locator('.link-card').waitFor({ state: 'detached' })
    assert.ok(await broken.locator('.formatted a').isVisible())

    await capture('link-previews')
    await page.setViewportSize({ width: 390, height: 844 })
    await row.locator('.link-card').scrollIntoViewIfNeeded()
    await capture('link-previews-phone')
    const bounds = await row.locator('.link-card').boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
    assert.ok(await page.getByRole('log').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.setViewportSize(viewport)
    await exerciseChannelOverride(page, capture, receive, () => metadata.length + thumbnails.length)
    assert.equal(direct, 0, 'The browser must not contact the linked site')
  } finally {
    page.off('request', track)
    await page.context().unroute(external)
    await page.setViewportSize(viewport)
  }
}
