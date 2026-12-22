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
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()])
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
