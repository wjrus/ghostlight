/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseLinks(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const origin = new URL(page.url()).origin
  const news = 'https://news.example.org'
  const story = news + '/stories/sunset'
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
  await page.route(news + '/**', (route) => {
    direct++
    return route.abort()
  })
  page.on('request', track)
  try {
    await button('Settings').click()
    assert.ok(await setting('Show link previews').isChecked())
    await setting('Start previews collapsed').check()
    await setting('Preview external images').uncheck()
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
    await button('Settings').click()
    await setting('Start previews collapsed').uncheck()
    assert.deepEqual(metadata, [story])
    assert.deepEqual(thumbnails, [], 'External images are disabled')
    await setting('Preview external images').check()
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
    assert.equal(direct, 0, 'The browser must not contact the linked site')
  } finally {
    page.off('request', track)
    await page.unroute(news + '/**')
    await page.setViewportSize(viewport)
  }
}
