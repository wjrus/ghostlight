/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

export async function exerciseComposer(page: Page, capture: (name: string) => Promise<void>) {
  const box = page.getByLabel('Compose as Alice')
  const log = page.getByRole('log', { name: '#radio' })
  const menu = page.getByRole('listbox', { name: 'Emoji suggestions' })
  const selected = menu.getByRole('option', { selected: true })
  const viewport = page.viewportSize()
  assert.ok(viewport)

  // Playwright normally keeps even background pages focused in headless Chrome.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  const other = await page.context().newPage()
  async function switchTabs() {
    await other.bringToFront()
    assert.equal(await page.evaluate(() => document.hasFocus()), false)
    await page.bringToFront()
  }
  try {
    await page.bringToFront()
    await box.fill('hi !')
    await box.press('ArrowLeft')
    await log.focus()
    await switchTabs()
    assert.ok(await box.evaluate((node) => node === document.activeElement))
    await page.keyboard.type(':smile:')
    await switchTabs()
    await page.keyboard.press('Tab')
    assert.equal(await box.inputValue(), 'hi 😄!')
    await page.keyboard.type(' there')
    assert.equal(await box.inputValue(), 'hi 😄 there!')

    await log.focus()
    await page.keyboard.press('PageUp')
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await page.keyboard.type('x')
    assert.equal(await box.inputValue(), 'hi 😄 therex!')

    await log.focus()
    await log.evaluate((node) => window.getSelection()?.selectAllChildren(node))
    await switchTabs()
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await page.evaluate(() => window.getSelection()?.removeAllRanges())

    await page.getByRole('button', { name: 'Search messages' }).click()
    await switchTabs()
    await page.keyboard.type('needle')
    assert.equal(await page.getByLabel('Search this chat').inputValue(), 'needle')
    await page.getByRole('button', { name: 'Close search' }).click()

    const command = '/echo Approved pasted command'
    await box.clear()
    await box.evaluate((entry, text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      entry.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    }, command)
    await page.keyboard.insertText(command)
    await box.press('Enter')
    const warning = page.getByRole('dialog', { name: 'Run pasted command?' })
    await warning.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await box.inputValue(), command)
    const output = log.getByText('Approved pasted command', { exact: true })
    assert.equal(await output.count(), 0)
    await box.press('Enter')
    await warning.getByRole('button', { name: 'Run command' }).click()
    await output.waitFor()
    assert.equal(await output.count(), 1)

    await box.fill('hi :joy')
    await capture('emoji')
    await box.press('ArrowDown')
    assert.equal(await selected.locator('code').innerText(), ':joy_cat:')
    await box.press('Enter')
    assert.equal(await box.inputValue(), 'hi 😹')
    await page.keyboard.type(' :wave')
    await box.press('Escape')
    assert.equal(await menu.count(), 0)
    assert.equal(await box.inputValue(), 'hi 😹 :wave')

    await page.setViewportSize({ width: 390, height: 844 })
    await log.focus()
    await switchTabs()
    assert.ok(await log.evaluate((node) => node === document.activeElement))
    await box.fill('hello :hear')
    await menu.waitFor()
    assert.ok(await menu.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await capture('emoji-phone')
    await menu.getByRole('option', { name: ':heart:', exact: true }).click()
    assert.equal(await box.inputValue(), 'hello ❤️')
    await box.press('Enter')
    await log.getByText('hello ❤️', { exact: true }).waitFor()
  } finally {
    await other.close()
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await session.detach()
    await page.setViewportSize(viewport)
  }
}
