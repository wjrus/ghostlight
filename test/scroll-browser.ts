/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright-core'

export async function exerciseScroll(page: Page) {
  const tab = await page.context().newPage()
  tab.setDefaultTimeout(7500)
  const log = tab.getByRole('log', { name: '#radio' })
  const rows = log.locator('.messages > div')
  const jump = tab.getByRole('button', { name: 'Jump to latest' })
  const png = await tab.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 280
    return canvas.toDataURL().split(',')[1]
  })
  let images = Promise.withResolvers<void>()
  // Isolate the image-heavy transcript from the rest of the fixture's history.
  await tab.route('**/api/read', (route) => route.fulfill({ json: { ok: true } }))
  await tab.route('**/api/history?*', (route) => {
    const { origin, searchParams } = new URL(route.request().url())
    if (searchParams.get('target') !== '#radio') return route.continue()
    const messages = Array.from({ length: 30 }, (_, i) => ({
      networkId: searchParams.get('networkId'),
      target: '#radio',
      id: i + 1,
      time: Date.now(),
      kind: 'message',
      nick: 'bob',
      text: origin + '/uploads/' + String(i).padStart(32, 'A') + '.png',
      self: false,
      highlight: false,
    }))
    return route.fulfill({ json: { messages, hasMore: false } })
  })
  await tab.route('**/uploads/*.png', async (route) => {
    await images.promise
    // Stagger responses across frames so the next image can grow before
    // Chrome delivers the scroll event for the preceding adjustment.
    await delay(Number(route.request().url().at(-5)) * 7)
    await route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
  })
  async function atEnd() {
    await rows.last().getByAltText('Shared image').waitFor()
    await tab.waitForFunction(() => {
      const node = document.querySelector('[role="log"]')!
      return (
        !node.querySelector('.pending img') &&
        node.scrollHeight - node.scrollTop - node.clientHeight <= 1
      )
    })
    assert.equal(await jump.isVisible(), false)
  }
  try {
    await tab.goto(page.url())
    await tab.getByTitle('#radio', { exact: true }).click()
    await rows.last().locator('img').waitFor({ state: 'attached' })
    await tab.reload()
    images.resolve()
    await atEnd()

    images = Promise.withResolvers<void>()
    await tab.getByTitle('#coffee', { exact: true }).click()
    await tab.getByTitle('#radio', { exact: true }).click()
    await rows.last().locator('img').waitFor({ state: 'attached' })
    const session = await tab.context().newCDPSession(tab)
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    await tab.bringToFront()
    await page.bringToFront()
    assert.equal(await tab.evaluate(() => document.hasFocus()), false)
    images.resolve()
    await rows.last().getByAltText('Shared image').waitFor()
    await tab.bringToFront()
    await atEnd()

    // Loading the image above the visible row must preserve the reading position.
    images = Promise.withResolvers<void>()
    const row = rows.nth(10)
    await row.evaluate((node) => node.scrollIntoView({ block: 'start' }))
    await jump.waitFor()
    const top = await row.evaluate((node) => node.getBoundingClientRect().top)
    await page.bringToFront()
    images.resolve()
    await rows.nth(9).getByAltText('Shared image').waitFor()
    await tab.bringToFront()
    assert.equal(await row.evaluate((node) => node.getBoundingClientRect().top), top)

    // Jump while another group of images is still loading above the viewport.
    images = Promise.withResolvers<void>()
    await log.evaluate((node) => (node.scrollTop = 0))
    await rows.first().locator('img').waitFor({ state: 'attached' })
    await jump.click()
    images.resolve()
    await rows.first().getByAltText('Shared image').waitFor()
    await atEnd()
  } finally {
    images.resolve()
    await tab.close()
    await page.bringToFront()
  }
}
