/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

export async function exerciseUpdate(page: Page, capture: (name: string) => Promise<void>) {
  const url = new URL('/build.txt', page.url()).href
  const current = await page.locator('meta[name="epic-build"]').getAttribute('content')
  assert.ok(current && /^[a-f0-9]{64}$/.test(current))
  const build = await page.request.get(url)
  assert.equal(build.headers()['cache-control'], 'no-store')
  assert.equal((await build.text()).trim(), current)

  const box = page.getByLabel('Compose as Alice')
  const reload = page.getByRole('button', { name: 'Reload', exact: true })
  const dismiss = page.getByRole('button', { name: 'Dismiss update', exact: true })
  const viewport = page.viewportSize()
  assert.ok(viewport)
  let served = current
  await page.route(url, (route) => route.fulfill({ contentType: 'text/plain', body: served }))
  async function check(id: string) {
    served = id
    const response = page.waitForResponse(url)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await (await response).finished()
  }

  try {
    await box.fill('Still writing')
    await check('invalid build')
    assert.equal(await reload.isVisible(), false)
    await check('a'.repeat(64))
    await reload.waitFor()
    assert.ok(await box.evaluate((node) => node === document.activeElement))
    await page.keyboard.type(' here')
    assert.equal(await box.inputValue(), 'Still writing here')
    await capture('update')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth))
    await capture('update-phone')
    await dismiss.click()
    await check('a'.repeat(64))
    assert.equal(await reload.isVisible(), false)
    await check('b'.repeat(64))
    await reload.waitFor()
    await check(current)
    await reload.waitFor({ state: 'hidden' })
    await check('c'.repeat(64))
    await reload.waitFor()

    await page.setViewportSize(viewport)
    // A draft in a different chat should still protect this tab from accidental reload.
    await page.getByTitle('#coffee', { exact: true }).click()
    assert.equal(await box.inputValue(), '')
    const warning = page.waitForEvent('dialog')
    const click = reload.click()
    const dialog = await warning
    await dialog.dismiss()
    await click
    assert.equal(dialog.type(), 'confirm')
    await page.getByTitle('#radio', { exact: true }).click()
    assert.equal(await box.inputValue(), 'Still writing here')
    await box.clear()
  } finally {
    await page.unroute(url)
    await page.setViewportSize(viewport)
  }

  await Promise.all([page.waitForEvent('domcontentloaded'), reload.click()])
  await page.getByRole('log', { name: '#radio' }).waitFor()
  assert.equal(await reload.isVisible(), false)
}
