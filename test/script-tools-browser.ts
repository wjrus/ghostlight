/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseScriptTools(page: Page, capture: (name: string) => Promise<void>) {
  const editor = page.getByRole('dialog', { name: 'EPIC5 scripts' })
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const count = { input: 0, load: 0, writes: 0 }
  function track(request: Request) {
    const path = new URL(request.url()).pathname
    if (path === '/api/input') count.input++
    if (path === '/api/load') count.load++
    if (request.method() === 'POST' && ['/api/script', '/api/delete-script'].includes(path))
      count.writes++
  }
  page.on('request', track)
  try {
    await button('Explore').click()
    await editor.getByLabel('Search EPIC5 names').fill('webhello')
    await editor
      .getByRole('region', { name: 'Live EPIC5 names' })
      .getByText('webhello', { exact: true })
      .waitFor()
    assert.ok(
      await editor.getByLabel('Search EPIC5 names').evaluate((node) => node.clientWidth > 200),
    )
    await capture('script-explorer')
    await editor.getByRole('button').filter({ hasText: 'Line 1' }).click()
    const field = editor.getByLabel('EPIC5 script', { exact: true })
    assert.equal(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart), 0)
    await editor.getByText('alias name { … }', { exact: true }).waitFor()
    await button('Networks').click()
    await editor.getByRole('radio', { name: 'Load using Radio Room' }).check()
    await editor.getByText(/EPIC5 loads the script once/).waitFor()
    await capture('script-loads')
    await button('Review load').click()
    assert.equal(count.load, 0)
    await button('Load script').click()
    await editor.getByText('Sent /load using Radio Room.').waitFor()
    await editor.getByText('Waiting for a new EPIC5 report…').waitFor({ state: 'hidden' })
    assert.equal(count.load, 1)
    await button('Console').click()
    const command = editor.getByLabel('Live EPIC5 command')
    await command.fill('/echo Synthetic console check')
    await button('Review command').click()
    await button('Edit').click()
    await button('Review command').click()
    assert.equal(count.input, 0)
    await button('Run command').click()
    await editor
      .getByRole('log', { name: 'EPIC5 server output' })
      .getByText(/Synthetic console check/)
      .waitFor()
    assert.equal(count.input, 1)
    const viewport = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    await capture('script-console-phone')
    await page.setViewportSize(viewport)
    await button('Source').click()

    const original = await field.inputValue()
    const name = await editor.getByLabel('Script filename').inputValue()
    const imported = '# Imported for review\n'.repeat(80) + '# Last line'
    await editor.locator('input[type=file]').setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(imported),
    })
    const replace = page.getByRole('dialog', { name: 'Import script?' })
    await replace.getByRole('button', { name: 'Import to draft' }).click()
    await editor.getByText('Unsaved', { exact: true }).waitFor()
    assert.equal(await field.inputValue(), imported)

    // The virtualized mirror must still show the final line at custom text spacing.
    const spacing = await page.evaluateHandle(() => {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(
        '.source * {line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important}',
      )
      document.adoptedStyleSheets.push(sheet)
      return sheet
    })
    try {
      await field.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      const last = editor.locator('.mirror .code').filter({ hasText: '# Last line' })
      await last.waitFor()
      assert.equal(
        await last.evaluate((el) => el.clientHeight),
        await field.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight)),
      )
    } finally {
      await spacing.evaluate((sheet) => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet)
      })
    }

    const discard = page.getByRole('dialog', { name: 'Discard script edits?' })
    await button('Close dialog').click()
    await discard.waitFor()
    await capture('script-discard')
    await discard.getByRole('button', { name: 'Cancel' }).dispatchEvent('keydown', {
      key: 's',
      ctrlKey: true,
    })
    await page.keyboard.press('Escape')
    await discard.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), imported)

    await button('Delete script').click()
    const remove = page.getByRole('dialog', { name: 'Delete script?' })
    await remove.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await field.inputValue(), imported)

    await editor.getByTitle(name, { exact: true }).click()
    await discard.getByRole('button', { name: 'Discard edits' }).click()
    await editor.getByText('Saved', { exact: true }).waitFor()
    assert.equal(await field.inputValue(), original)
    assert.equal(count.writes, 0)
  } finally {
    page.off('request', track)
  }
}
