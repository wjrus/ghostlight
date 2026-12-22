/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

export async function exercisePaste(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const review = page.getByRole('dialog', { name: 'Review message' })
  const manager = page.getByRole('dialog', { name: 'Shared pastes' })
  const text = 'function greet() {\n  return "<strong>Hello ☕</strong>"\n}'
  let sends = 0
  const lifetimes: string[] = []
  function count(request: Request) {
    if (request.method() !== 'POST') return
    const path = new URL(request.url()).pathname
    if (path === '/api/input') sends++
    if (path === '/api/paste') lifetimes.push(request.headers()['x-ghostlight-lifetime'])
  }

  // Check Copy link without reading or overwriting the developer's clipboard.
  const clipboard = await page.evaluateHandle(() => {
    let copied = ''
    const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copied = value
        },
      },
    })
    return {
      read: () => copied,
      restore() {
        if (prior) Object.defineProperty(navigator, 'clipboard', prior)
        else Reflect.deleteProperty(navigator, 'clipboard')
      },
    }
  })
  page.on('request', count)
  try {
    await page.getByRole('log', { name: '#radio' }).waitFor()
    await box.fill(text)
    await box.press('Enter')
    await review.waitFor()
    await capture('review-message')
    await page.keyboard.press('Escape')
    await review.waitFor({ state: 'hidden' })
    assert.equal(await box.inputValue(), text)
    assert.deepEqual(lifetimes, [])
    assert.equal(sends, 0)

    await box.press('Enter')
    await review.getByLabel('Expires').selectOption('1')
    await button('Create paste').click()
    await review.waitFor({ state: 'hidden' })
    const url = await box.inputValue()
    assert.equal(new URL(url).origin, new URL(page.url()).origin)
    assert.match(new URL(url).pathname, /^\/uploads\/p\/[a-zA-Z0-9_-]{32}$/)
    assert.deepEqual(lifetimes, ['1'])
    assert.equal(sends, 0)
    await box.clear()

    // Read as an anonymous recipient. A markup-looking string stays plain text.
    const recipient = await page.context().browser()!.newPage()
    try {
      const response = await recipient.goto(url)
      assert.equal(response?.status(), 200)
      assert.equal(response.headers()['content-type'], 'text/html; charset=utf-8')
      assert.equal(await recipient.title(), 'Ghostlight paste · 3 lines')
      assert.equal(
        await recipient.locator('meta[property="og:title"]').getAttribute('content'),
        await recipient.title(),
      )
      assert.equal(await recipient.locator('pre code').textContent(), text)
      assert.equal(await recipient.locator('strong,script').count(), 0)
      await recipient.setViewportSize({ width: 390, height: 844 })
      await recipient.screenshot({ path: 'test-results/paste-recipient-phone.png' })
      await recipient.getByRole('link', { name: 'Raw text' }).click()
      await recipient.waitForURL('**/*.txt?raw=1')
      assert.equal(await recipient.locator('body').textContent(), text)
    } finally {
      await recipient.close()
      await page.bringToFront()
    }
    await openSettingsSection(page, 'Files & system')
    await button('Shared pastes').click()
    assert.equal(await manager.getByRole('link').getAttribute('href'), url)
    await capture('shared-pastes')
    await button('Copy link').click()
    await manager.getByText('Link copied.').waitFor()
    assert.equal(await clipboard.evaluate((value) => value.read()), url)
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('shared-pastes-phone')
    assert.ok(
      await manager.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    const expiry = page.getByRole('dialog', { name: 'Expire paste link?' })
    await button('Expire link').click()
    await expiry.getByRole('button', { name: 'Cancel' }).click()
    assert.ok(
      await manager
        .getByRole('button', { name: 'Expire link' })
        .evaluate((node) => node === document.activeElement),
    )
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
    await button('Expire link').click()
    await expiry.getByRole('button', { name: 'Expire link' }).click()
    await manager.getByText('Link expired and paste deleted.').waitFor()
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 404)
    assert.equal(sends, 0, 'Reviewing, publishing and expiring a paste never sends it to IRC')
    await button('Close dialog').click()
  } finally {
    page.off('request', count)
    await clipboard.evaluate((value) => value.restore())
    await clipboard.dispose()
    await page.setViewportSize(viewport)
  }
}
