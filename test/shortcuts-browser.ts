/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'
import { openSettingsSection, selectSettingsSection } from './settings.ts'

export async function exerciseShortcuts(page: Page, capture: (name: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const setting = (name: string) => page.getByRole('combobox', { name, exact: true })
  const open = async () => {
    await openSettingsSection(page, 'Keyboard shortcuts')
    await setting('Switch chats').waitFor()
  }
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const picker = page.getByLabel('Filter chats', { exact: true })
  const desktop = page.viewportSize()!
  const sent: string[] = []
  const observe = (request: Request) => {
    const path = new URL(request.url()).pathname
    if (
      /^\/api\/(input|preferences|network|close|query|join|part)$/.test(path) &&
      request.method() === 'POST'
    )
      sent.push(path)
  }
  page.on('request', observe)
  try {
    await page.getByTitle('#radio', { exact: true }).click()
    await box.fill('Keep this draft')
    await open()
    const change = setting('Switch chats')
    assert.equal(await change.inputValue(), 'Mod+K')
    const drafts = setting('Drafts')
    assert.ok(await drafts.locator('option[value="Mod+K"]').isDisabled())
    assert.equal(await drafts.locator('option[value="Alt+Shift+2"]').count(), 0)
    await change.selectOption('Alt+Shift+W')
    await drafts.selectOption('Alt+Shift+D')
    await setting('Next chat').selectOption('Alt+Shift+N')
    await setting('Toggle focus mode').selectOption('Alt+Shift+G')
    await setting('Workspace layouts').selectOption('Alt+Shift+L')
    await setting('Themes').selectOption('')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    const content = settings.locator('.settings-content:visible')
    await content.evaluate((el) => el.scrollTo(0, 0))
    await capture('keyboard-shortcuts')
    await page.setViewportSize({ width: 390, height: 844 })
    await content.evaluate((el) => el.scrollTo(0, 0))
    await capture('keyboard-shortcuts-phone')
    await button('Reset keyboard shortcuts').scrollIntoViewIfNeeded()
    assert.ok(
      await content.evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1),
    )
    assert.ok(
      await settings.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && !el.scrollTop),
      'Scrolling shortcut settings should keep the dialog header in place',
    )
    assert.ok(
      await page.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    await selectSettingsSection(page, 'Chat & presence')
    for (const name of ['Swipe to open and close networks', 'Send delay']) {
      const label = (await settings.getByText(name, { exact: true }).boundingBox())!
      const control = (await settings.getByLabel(name, { exact: true }).boundingBox())!
      assert.ok(
        label.width > 0 && label.x + label.width < control.x,
        name + ' needs space before its control',
      )
    }
    assert.ok(
      await page.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    await page.setViewportSize(desktop)
    await button('Close dialog').click()
    const hint = button('Switch chats')
    assert.equal(await hint.getAttribute('aria-keyshortcuts'), 'Alt+Shift+W')
    assert.equal(await button('Themes').getAttribute('title'), 'Themes')
    const saved = await page.evaluate(() => localStorage.getItem('ghostlight-shortcuts'))
    assert.ok(saved && !/draft text|Keep this draft|radio|coffee/i.test(saved))
    await page.reload()
    await box.waitFor()
    assert.equal(await box.inputValue(), 'Keep this draft')
    assert.match((await hint.getAttribute('title')) ?? '', /Alt Shift W/)
    const ignored = await box.evaluate((field) =>
      [
        { ctrlKey: true, key: 'k', code: 'KeyK' },
        { altKey: true, shiftKey: true, key: 'T', code: 'KeyT' },
        { altKey: true, shiftKey: true, key: 'W', code: 'KeyW', isComposing: true },
        { ctrlKey: true, altKey: true, shiftKey: true, key: 'W', code: 'KeyW' },
      ].every((init) =>
        field.dispatchEvent(
          new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
        ),
      ),
    )
    assert.ok(ignored)
    await box.press('Alt+Shift+w')
    await picker.fill('>drafts')
    await page.getByRole('option').filter({ hasText: 'Alt Shift D' }).waitFor()
    await picker.press('Alt+Shift+d')
    assert.ok(await picker.isVisible(), 'workspace shortcuts pause inside a dialog')
    await picker.press('Escape')
    await box.press('Alt+Shift+d')
    await page.getByRole('dialog', { name: 'Drafts' }).waitFor()
    await button('Close dialog').click()
    await box.press('Alt+Shift+l')
    await page.getByRole('dialog', { name: 'Workspace layouts' }).waitFor()
    await button('Done').click()
    await box.press('Alt+Shift+g')
    await button('Exit focus mode').waitFor()
    await box.press('Alt+Shift+g')
    await hint.waitFor()
    await box.press('Alt+Shift+n')
    await page.locator('h1').getByText('coffee').waitFor()
    await box.press('Alt+ArrowUp')
    await page.locator('h1').getByText('radio').waitFor()
    assert.equal(await box.inputValue(), 'Keep this draft')
    await box.clear()
    await open()
    const reset = page.getByRole('dialog', { name: 'Reset shortcuts?' })
    await button('Reset keyboard shortcuts').click()
    await reset.getByRole('button', { name: 'Reset shortcuts' }).click()
    assert.equal(await change.inputValue(), 'Mod+K')
    assert.equal(await page.evaluate(() => localStorage.getItem('ghostlight-shortcuts')), null)
    await button('Close dialog').click()
    await box.press('Control+k')
    await picker.waitFor()
    await picker.press('Escape')
    const other = await page.context().newPage()
    try {
      await other.goto(new URL('/build.txt', page.url()).href)
      await other.evaluate(() =>
        localStorage.setItem('ghostlight-shortcuts', JSON.stringify({ switch: 'Alt+Shift+J' })),
      )
      await page.locator('[aria-label="Switch chats"][aria-keyshortcuts="Alt+Shift+J"]').waitFor()
      await page.bringToFront()
      await open()
      await button('Reset keyboard shortcuts').click()
      await reset.waitFor()
      await other.evaluate(() =>
        localStorage.setItem('ghostlight-shortcuts', JSON.stringify({ switch: 'Alt+Shift+W' })),
      )
      await page.locator('[aria-label="Switch chats"][aria-keyshortcuts="Alt+Shift+W"]').waitFor()
      await reset.getByRole('button', { name: 'Reset shortcuts' }).click()
      assert.equal(await change.inputValue(), 'Alt+Shift+W', 'Protect changes from another tab')
      await button('Close dialog').click()
      await other.evaluate(() => localStorage.removeItem('ghostlight-shortcuts'))
      await page
        .locator('[aria-label="Switch chats"][aria-keyshortcuts="Control+K Meta+K"]')
        .waitFor()
    } finally {
      await other.close()
      await page.bringToFront()
    }
    assert.deepEqual(sent, [])
  } finally {
    page.off('request', observe)
    await page.setViewportSize(desktop)
  }
}
