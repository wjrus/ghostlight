/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

export async function exerciseUploads(page: Page, capture: (name: string) => Promise<void>) {
  const viewport = page.viewportSize()
  assert.ok(viewport)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const chat = page.getByRole('log', { name: '#radio' })
  const line = chat.locator('.own').filter({ hasText: 'Sunset at the radio station' })
  const link = line.locator('.formatted a')
  const url = await link.getAttribute('href')
  assert.ok(url)
  const other = await page.context().newPage()
  other.setDefaultTimeout(7500)
  async function confirm(accept: boolean) {
    await button('Expire link').click()
    const dialog = page.getByRole('dialog', { name: 'Expire image link?' })
    await dialog.getByText(/permanently deletes/).waitFor()
    if (accept) await capture('expire-image-phone')
    await dialog.getByRole('button', { name: accept ? 'Expire link' : 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
  }

  try {
    await other.goto(page.url())
    await other.getByTitle('#radio', { exact: true }).click()
    const preview = other.locator('.own').filter({ hasText: 'Sunset at the radio station' })
    await preview.getByRole('button', { name: 'View full image' }).click()
    const viewer = other.getByRole('dialog', { name: 'Image viewer' })
    await viewer.getByAltText('Full-size image').waitFor()
    await page.bringToFront()

    await page.setViewportSize({ width: 1366, height: 840 })
    await openSettingsSection(page, 'Files & system')
    await button('Uploaded media').click()
    const dialog = page.getByRole('dialog', { name: 'Uploaded media' })
    const thumbnail = dialog.locator('img')
    await thumbnail.waitFor()
    await thumbnail.evaluate((el: HTMLImageElement) => el.decode())
    assert.equal(await thumbnail.getAttribute('src'), url)
    await capture('uploaded-media')
    await confirm(false)
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)

    await page.setViewportSize({ width: 390, height: 844 })
    await capture('uploaded-media-phone')
    assert.ok(
      await dialog.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    await confirm(true)
    await dialog.getByText('Link expired and image deleted.').waitFor()
    await dialog.getByText('No active uploads.').waitFor()
    assert.equal((await fetch(url)).status, 404)
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 404)
    await button('Close dialog').click()
    await line.getByAltText('Shared image').waitFor({ state: 'detached' })
    assert.equal(await link.getAttribute('href'), url)
    await viewer.waitFor({ state: 'detached' })
    await preview.getByAltText('Shared image').waitFor({ state: 'detached' })
  } finally {
    await other.close()
    await page.setViewportSize(viewport)
  }
}
