/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import type { Page } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

export async function exerciseBackup(
  page: Page,
  capture: (name: string) => Promise<void>,
  password: string,
) {
  const viewport = page.viewportSize()!
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Backup and restore' })
  await openSettingsSection(page, 'Files & system')
  await button('Backup and restore').click()
  await dialog.getByText(/Restore requires an empty installation/).waitFor()
  assert.equal(await button('Restore backup').count(), 0)
  const history = dialog.getByRole('checkbox', { name: /Include message history/ })
  assert.ok(!(await history.isChecked()))
  await history.check()
  await capture('backup')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('backup-phone')
  assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await page.setViewportSize(viewport)
  const field = (label: string) => dialog.getByLabel(label, { exact: true })
  const phrase = randomBytes(20).toString('hex')
  await field('Current account password').fill(password)
  await field('Backup passphrase').fill(phrase)
  const save = button('Download backup')
  assert.ok(await save.isDisabled())
  await field('Repeat backup passphrase').fill(phrase)
  // A navigation attempt during the export must not unmount the form.
  const resume = Promise.withResolvers<void>()
  await page.route(
    '**/api/backup',
    async (route) => {
      await resume.promise
      await route.continue()
    },
    { times: 1 },
  )
  await save.click()
  const pending = page.waitForEvent('download')
  try {
    assert.ok(await dialog.getByRole('tab', { name: 'Appearance' }).isDisabled())
    await button('Back to Settings').click()
    await page.keyboard.press('Escape')
    await button('Close dialog').click()
    assert.ok(await dialog.isVisible())
  } finally {
    resume.resolve()
  }
  const download = await pending
  assert.match(download.suggestedFilename(), /^ghostlight-\d{4}-\d{2}-\d{2}\.ghostlight$/)
  const data = await buffer(await download.createReadStream())
  assert.equal(data.subarray(0, 11).toString(), 'GHOSTLIGHT1')
  assert.ok(!data.includes(password) && !data.includes(phrase))
  await download.delete()
  await dialog.getByText(/Backup created/).waitFor()
  assert.equal(await field('Current account password').inputValue(), '')
  assert.equal(await field('Backup passphrase').inputValue(), '')
  await button('Close dialog').click()
}
