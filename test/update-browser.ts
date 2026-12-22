/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseUpdate(page: Page, capture: (name: string) => Promise<void>) {
  const url = new URL('/build.txt', page.url()).href
  const current = await page.locator('meta[name="ghostlight-build"]').getAttribute('content')
  assert.ok(current && /^[a-f0-9]{64}$/.test(current))
  const build = await page.request.get(url)
  assert.equal(build.headers()['cache-control'], 'no-store')
  assert.equal((await build.text()).trim(), current)

  const box = page.getByLabel('Compose as Alice')
  const radio = page.getByTitle('#radio', { exact: true })
  const coffee = page.getByTitle('#coffee', { exact: true })
  const radioLog = page.getByRole('log', { name: '#radio' })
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
  async function confirmReload(accept: boolean) {
    await reload.click()
    const warning = page.getByRole('dialog', { name: 'Reload this tab?' })
    await warning.getByText(/Sensitive commands are excluded/).waitFor()
    await warning.getByRole('button', { name: accept ? 'Reload anyway' : 'Cancel' }).click()
  }

  const sent: string[] = []
  function track(request: Request) {
    if (request.method() === 'POST' && request.url().endsWith('/api/input'))
      sent.push(request.postDataJSON().target)
  }
  page.on('request', track)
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
    await coffee.click()
    assert.equal(await box.inputValue(), '')
    await box.fill('Another draft ☕')
    await Promise.all([page.waitForEvent('domcontentloaded'), reload.click()])
    await page.getByRole('log', { name: '#coffee' }).waitFor()
    assert.equal(await box.inputValue(), 'Another draft ☕')
    await radio.click()
    assert.equal(await box.inputValue(), 'Still writing here')
    assert.deepEqual(sent, [], 'Restoring drafts must not send them')

    await box.press('Enter')
    // The local preview can appear while the request is still protected by beforeunload.
    // Wait for both EPIC5's echo and the send receipt, which can arrive in either order.
    await radioLog
      .locator('[data-message-id]')
      .getByText('Still writing here', { exact: true })
      .waitFor()
    await page.getByRole('button', { name: 'Reload', exact: true, disabled: false }).waitFor()
    await page.reload()
    await radioLog.waitFor()
    assert.equal(await box.inputValue(), '', 'A sent draft must stay cleared')
    await coffee.click()
    assert.equal(await box.inputValue(), 'Another draft ☕')
    await box.clear()

    // An excluded command in another chat still needs a warning before an update.
    const command = '/msg NickServ identify synthetic-example'
    await radio.click()
    await box.fill(command)
    await coffee.click()
    await confirmReload(false)
    await radio.click()
    assert.equal(await box.inputValue(), command)
    served = current
    await Promise.all([page.waitForEvent('domcontentloaded'), confirmReload(true)])
    await radioLog.waitFor()
    assert.equal(await box.inputValue(), '', 'A credential command must never be restored')
    await coffee.click()
    assert.equal(await box.inputValue(), '', 'A discarded draft must stay cleared')
    await radio.click()
    assert.deepEqual(sent, ['#radio'])
    assert.equal(await reload.isVisible(), false)
  } finally {
    page.off('request', track)
    await page.unroute(url)
    await page.setViewportSize(viewport)
  }
}
