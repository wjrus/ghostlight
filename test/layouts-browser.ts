/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseLayouts(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const desktop = page.viewportSize()!
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const divider = (name: string) => page.getByRole('separator', { name, exact: true })
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const settings = async () => {
    await button('Settings').click()
    await button('Workspace layouts').click()
  }
  const palette = async (text: string) => {
    await page.keyboard.press('Control+k')
    const input = page.getByLabel('Filter chats')
    await input.fill('>' + text)
    await input.press('Enter')
  }
  const dialog = page.getByRole('dialog', { name: 'Workspace layouts' })
  const width = async (id: string) => (await page.locator('#pane-' + id).boundingBox())!.width
  const emitted: string[] = []
  function observe(request: Request) {
    const path = new URL(request.url()).pathname
    if (/^\/api\/(input|join|part|query|connect|network|close|preferences)$/.test(path))
      emitted.push(path)
  }
  page.on('request', observe)
  try {
    const side = divider('Sidebar width')
    const members = divider('Member list width')
    // Wait for the mobile drawer to become a desktop pane before measuring it.
    await side.waitFor()
    const original = await width('sidebar')
    const start = (await side.boundingBox())!
    await page.mouse.move(start.x + 4, start.y + 120)
    await page.mouse.down()
    await page.mouse.move(start.x + 24, start.y + 120, { steps: 3 })
    await page.mouse.up()
    assert.equal(await width('sidebar'), original + 20)
    const right = await width('members')
    await members.press('ArrowLeft')
    assert.equal(await width('members'), right + 10)
    await settings()
    await dialog.getByText('Panel widths', { exact: true }).click()
    const sidebarWidth = dialog.getByRole('spinbutton', { name: /^Sidebar width/ })
    await sidebarWidth.fill('1')
    await sidebarWidth.press('Tab')
    await dialog
      .getByRole('alert')
      .filter({ hasText: /Sidebar width needs/ })
      .waitFor()
    assert.equal(await width('sidebar'), original + 20)
    await sidebarWidth.fill('215')
    await sidebarWidth.press('Tab')
    assert.equal(await width('sidebar'), 215)
    await sidebarWidth.fill(String(original + 20))
    await sidebarWidth.press('Tab')
    await page.setViewportSize({ width: 320, height: 640 })
    assert.ok(
      await dialog.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    await page.setViewportSize(desktop)
    await button('Done').click()
    await box.fill('Draft while arranging windows')
    await button('Chat options').click()
    await button('Open split view').click()
    await page.getByRole('dialog').getByText('#coffee', { exact: true }).click()
    const watching = divider('Watching pane width')
    await watching.press('Home')
    assert.equal(await watching.getAttribute('aria-valuenow'), '30')
    await page.setViewportSize({ width: 1051, height: 720 })
    assert.ok((await width('split')) >= 300)
    await watching.press('End')
    assert.ok((await page.locator('main.chat').boundingBox())!.width >= 380)
    await page.setViewportSize(desktop)
    await watching.press('Home')
    const watchWidth = await width('split')
    await settings()
    await dialog.getByLabel('Density').selectOption('compact')
    await dialog.getByRole('combobox', { name: 'Timestamps' }).selectOption('12h')
    await dialog.getByLabel('Group consecutive messages by sender').check()
    await dialog.getByLabel('Layout name').fill('Evening')
    await button('Save layout').click()
    const evening = button('Apply layout Evening Split')
    await evening.waitFor()
    const stored = await page.evaluate(() => localStorage.getItem('ghostlight-layouts'))
    assert.ok(stored && !/radio|coffee|Draft while/i.test(stored))
    await capture('workspace-layouts')
    await button('Done').click()
    receive(':bob!test@example.org PRIVMSG #radio :Opening the window')
    receive(':bob!test@example.org PRIVMSG #radio :And the curtains')
    const continuation = page.locator('.line').filter({ hasText: 'And the curtains' })
    await continuation.locator('.grouped-author').waitFor({ state: 'attached' })
    const stamp = continuation.locator('time')
    assert.ok(
      await stamp.evaluate((el) => {
        const period = new Intl.DateTimeFormat([], { hour: 'numeric', hourCycle: 'h12' })
          .formatToParts(new Date(el.getAttribute('datetime')!))
          .find((part) => part.type === 'dayPeriod')
        return period && el.textContent?.includes(period.value)
      }),
    )
    const action = continuation.getByRole('button', { name: 'Message actions' })
    await action.hover()
    const row = (await continuation.boundingBox())!
    const target = (await action.boundingBox())!
    assert.ok(target.height >= Math.min(24, row.height))
    assert.ok(Math.abs(target.y + target.height / 2 - row.y - row.height / 2) <= 0.5)
    await capture('workspace-density')
    await button('Swap chats').click()
    await button('Close split view').click()
    await box.fill('Other unsent draft')
    await page.reload()
    await page.locator('h1').getByText('coffee').waitFor()
    assert.equal(await box.inputValue(), 'Other unsent draft')
    assert.equal(await width('sidebar'), original + 20)
    assert.equal(await width('members'), right + 10)
    await palette('layouts')
    assert.equal(await dialog.getByLabel('Density').inputValue(), 'compact')
    await dialog.getByRole('combobox', { name: 'Timestamps' }).selectOption('hidden')
    await button('Done').click()
    assert.equal(await page.locator('.workspace').getAttribute('data-time'), 'false')
    await settings()
    await button('Reset appearance').click()
    await evening.click()
    await page.locator('h1').getByText('radio').waitFor()
    await watching.waitFor()
    assert.equal(await width('split'), watchWidth)
    assert.equal(await box.inputValue(), 'Draft while arranging windows')
    await palette('focus')
    await button('Exit focus mode').waitFor()
    assert.equal(await side.count(), 0)
    assert.equal(await watching.count(), 0)
    await continuation.waitFor()
    await capture('workspace-focus')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Exit focus mode').click()
    await button('Open networks').click()
    await settings()
    const longName = 'Morning broadcasts and listener requests'
    await dialog.getByLabel('Layout name').fill(longName)
    await button('Save layout').click()
    await page.getByRole('button', { name: 'Apply layout ' + longName }).waitFor()
    assert.ok(
      await dialog.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    await capture('workspace-layouts-phone')
    const replacement = page.getByRole('dialog', { name: 'Replace layout?' })
    await dialog.getByLabel('Layout name').fill(longName)
    await button('Save layout').click()
    await replacement.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await dialog.getByLabel('Layout name').inputValue(), longName)
    await button('Save layout').click()
    await replacement.getByRole('button', { name: 'Replace layout' }).click()
    await page.locator('[aria-label="Layout name"]:placeholder-shown').waitFor()
    for (const name of [longName, 'Evening']) {
      await button('Delete layout ' + name).click()
      const removal = page.getByRole('dialog', { name: 'Delete layout?' })
      assert.ok((await removal.innerText()).includes(name))
      await removal.getByRole('button', { name: 'Delete layout' }).click()
    }
    await evening.waitFor({ state: 'detached' })
    await button('Reset appearance').click()
    await button('Done').click()
    assert.equal(await page.getByRole('separator').count(), 0)
    await page.setViewportSize(desktop)
    await button('Swap chats').click()
    assert.equal(await box.inputValue(), 'Other unsent draft')
    await box.clear()
    await button('Swap chats').click()
    await button('Close split view').click()
    assert.equal(await box.inputValue(), 'Draft while arranging windows')
    await box.clear()
    assert.equal(await width('sidebar'), original)
    assert.equal(await width('members'), right)
    assert.deepEqual(emitted, [])
  } finally {
    page.off('request', observe)
    await page.setViewportSize(desktop)
  }
}
