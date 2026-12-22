/// <reference lib="dom" />
import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'
import { savePreference } from './link-browser.ts'
import { openSettingsSection } from './settings.ts'

export async function exerciseChatHistory(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const phone = async (name: string) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await capture(name + '-phone')
    assert.ok(
      await page
        .locator('dialog[open] .modal-body')
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    )
    await page.setViewportSize(viewport)
  }
  const log = page.getByRole('log', { name: '#radio' })
  const picture = 'https://pictures.example.org/sunset.png?variant=small'
  const bob = log.locator('.line').filter({ hasText: picture })
  await bob.getByRole('button', { name: 'bob', exact: true }).click()
  await button('Focus conversation').click()
  await button('Clear focus').waitFor()
  assert.equal(await bob.evaluate((node) => node.classList.contains('dimmed')), false)
  assert.equal(await log.locator('.own.dimmed').count(), 0)
  assert.ok((await log.locator('.dimmed').count()) > 0)
  await capture('conversation-focus')
  await button('Clear focus').click()
  assert.equal(await log.locator('.dimmed').count(), 0)

  await button('Search messages').click()
  await button('Go to date').click()
  const calendar = page.getByRole('dialog', { name: 'Go to date' })
  const today = calendar.locator('button[aria-current=date]:enabled')
  await today.waitFor()
  await button('Previous month').click()
  await calendar.getByText('No messages retained for this month.').waitFor()
  await button('This month').click()
  await today.waitFor()
  await capture('activity-calendar')
  await phone('activity-calendar')
  await today.click()
  const jump = log.locator('[aria-current=location]')
  await jump.waitFor()
  await button('Return to reading').click()
  await jump.waitFor({ state: 'detached' })

  const links = page.getByRole('dialog', { name: 'Links & media' })
  const remote = links.locator('article').filter({ hasText: picture })
  const external = page.getByRole('checkbox', { name: 'Preview external images and videos' })
  await openSettingsSection(page, 'Previews')
  await savePreference(page, () => external.uncheck())
  await button('Close dialog').click()
  await button('Search messages').click()
  await button('Links & media').click()
  await remote.waitFor()
  assert.equal(await remote.locator('a').getAttribute('href'), picture)
  assert.equal(await remote.locator('.inline-image').count(), 0)
  await button('Close dialog').click()
  await button('Close search').click()
  await openSettingsSection(page, 'Previews')
  await savePreference(page, () => external.check())
  await button('Close dialog').click()
  await bob.getByAltText('Shared image').waitFor()
  await button('Search messages').click()
  const previews: string[] = []
  const track = (req: Request) => {
    const url = new URL(req.url())
    if (url.host === 'pictures.example.org' || /^\/api\/(?:link-|preview)/.test(url.pathname))
      previews.push(url.pathname)
  }
  page.on('request', track)
  try {
    await button('Links & media').click()
    await remote.waitFor()
    await button('Videos').click()
    await links.getByText('No matching links.').waitFor()
    await button('Images').click()
    await remote.waitFor()
    await capture('shared-links')
    await phone('shared-links')
    await links.getByLabel('Filter links and messages').fill('sunset.png')
    await remote.waitFor()
    assert.equal(await links.locator('article').count(), 1)
    assert.deepEqual(previews, [])
    await remote.getByRole('button', { name: 'Show image preview' }).click()
    const img = remote.getByAltText('Shared image')
    await img.waitFor()
    assert.match((await img.getAttribute('src')) ?? '', /^blob:/)
    assert.deepEqual(previews, ['/api/preview'])
  } finally {
    page.off('request', track)
  }
  await remote.getByRole('button', { name: 'View message' }).click()
  await jump.filter({ hasText: picture }).waitFor()
  await button('Return to reading').click()
  await jump.waitFor({ state: 'detached' })
}
