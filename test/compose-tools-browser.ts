/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseComposeTools(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const requests: string[] = []
  const observe = (request: Request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/input' || request.url().includes('preview-only.png'))
      requests.push(url.pathname)
  }
  page.on('request', observe)
  try {
    await box.fill('hello there')
    await box.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(6, 11))
    await box.press('Control+b')
    assert.equal(await box.inputValue(), 'hello \x02there\x02')
    const preview = page.getByLabel('Formatting preview')
    await preview.locator('.irc-bold').waitFor()
    await button('Text color').click()
    await page.setViewportSize({ width: 375, height: 812 })
    await capture('composer-formatting-phone')
    const [bold, close, formatting, send] = await page.evaluate(() =>
      ['Bold', 'Close formatting', 'Formatting and templates', 'Send'].map((name) => {
        const rect = document
          .querySelector('button[aria-label="' + name + '"]')!
          .getBoundingClientRect()
        return rect.y + rect.height / 2
      }),
    )
    assert.ok(Math.abs(bold - close) <= 1, 'Keep the formatting controls on one line')
    assert.ok(Math.abs(formatting - send) <= 1, 'Center the composer buttons')
    await button('Blue').click()
    await preview.locator('.irc-fg12').waitFor()
    await button('Clear all formatting').click()
    assert.equal(await box.inputValue(), 'hello there')
    await box.press('Escape')
    await box.fill('https://images.example.org/preview-only.png')
    await button('Formatting and templates').click()
    assert.equal(await preview.locator('a, img, video').count(), 0)
    await box.fill('Hi Bob')
    await box.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(3, 6))
    await button('Message templates').click()
    await button('New template').click()
    await page.getByLabel('Template name').fill('Greeting')
    const field = page.getByRole('dialog').getByLabel('Message', { exact: true })
    await field.fill('/join #radio')
    assert.equal(await button('Save template').isEnabled(), false)
    await field.fill('{selection} in {chat} {cursor}from {nick}')
    await capture('composer-template-phone')
    await field.press('Enter')
    await button('Insert Greeting').click()
    assert.equal(await box.inputValue(), 'Hi Bob in #radio from Alice')
    assert.equal(await box.evaluate((field: HTMLTextAreaElement) => field.selectionStart), 17)
    await box.clear()
    await button('Formatting and templates').click()
    await button('Message templates').click()
    await button('Edit Greeting').click()
    await button('Delete template').click()
    const deletion = page.getByRole('dialog', { name: 'Delete template?' })
    await deletion.getByText(/Greeting/).waitFor()
    await deletion.getByRole('button', { name: 'Delete template' }).click()
    await button('New template').waitFor()
    await button('Close dialog').click()
    assert.deepEqual(requests, [])
  } finally {
    page.off('request', observe)
    await page.setViewportSize(viewport)
  }
}
