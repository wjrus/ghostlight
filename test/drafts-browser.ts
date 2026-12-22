/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseDrafts(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()!
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const field = page.getByLabel('Compose as Alice', { exact: true })
  const chat = (name: string) => page.getByTitle(name, { exact: true }).click()
  const drafts = page.getByRole('dialog', { name: 'Drafts' })
  const writes: string[] = []
  function observe(request: Request) {
    const path = new URL(request.url()).pathname
    if (['/api/input', '/api/upload', '/api/paste'].includes(path)) writes.push(path)
  }
  page.on('request', observe)
  try {
    await field.fill('Return to this message')
    await chat('#coffee')
    await field.fill('/whois bob')
    const trigger = page.getByRole('button', { name: /^Drafts · \d+$/ })
    await trigger.click()
    await drafts.getByText('Return to this message').waitFor()
    await drafts.getByText('Preview hidden').waitFor()
    assert.ok(!(await drafts.innerHTML()).includes('/whois'))
    await button(/^Open draft for #radio on .*Return to this message$/).waitFor()
    await button(/^Open draft for #coffee on .*Preview hidden$/).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await drafts.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await capture('drafts-phone')
    await page.setViewportSize(viewport)
    const remove = button(/^Discard draft for #coffee on /)
    const warning = page.getByRole('dialog', { name: 'Discard draft?' })
    await remove.click()
    assert.ok(!(await warning.innerHTML()).includes('/whois'))
    await warning.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await field.inputValue(), '/whois bob')
    await remove.click()
    await warning.getByRole('button', { name: 'Discard draft' }).click()
    await remove.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), '')
    await button(/^Open draft for #radio on /).click()
    await page.getByRole('log', { name: '#radio' }).waitFor()
    assert.equal(await field.inputValue(), 'Return to this message')
    await field.clear()
    await trigger.waitFor({ state: 'hidden' })
    assert.deepEqual(writes, [])
  } finally {
    page.off('request', observe)
    await page.setViewportSize(viewport)
  }
}
