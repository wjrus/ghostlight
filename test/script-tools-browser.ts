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
    await editor.getByText(/Scripts are global across all your networks and channels/).waitFor()
    assert.equal(await button('Networks').count(), 0)
    assert.equal(await editor.getByRole('combobox').count(), 0)
    await button('Explore').click()
    assert.equal(await editor.getByLabel('Network context').count(), 0)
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
    await button('Load report').click()
    const report = editor.getByRole('region', { name: 'Load report' })
    assert.equal(await report.getByRole('radio').count(), 0)
    await report.getByText(/Saved revision.*No loader errors/).waitFor()
    await capture('script-loads')
    await button('Review load').click()
    await report.getByText(/Commands that run immediately use Radio Room/).waitFor()
    assert.equal(count.load, 0)
    const loaded = page.waitForResponse((response) => response.url().endsWith('/api/load'))
    await button('Load script').click()
    assert.ok((await loaded).ok())
    await report.getByText(/Sending \/load|No new report yet/).waitFor({ state: 'hidden' })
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

export async function exerciseWebUI(page: Page, send: (line: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const box = page.getByLabel('Compose as Alice', { exact: true })
  for (const text of [
    '/alias studio {echo Studio $*}',
    '/webui status ok On air',
    '/webui badge Live',
    '/webui button studio Check studio',
    '/webui context studio Studio member',
    '/webui form studio choice one|two Select room',
  ]) {
    const ack = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/input')
    await send(text)
    assert.ok((await ack).ok())
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>('[aria-label="Compose as Alice"]')?.value ===
        '',
    )
  }
  const bar = page.getByRole('group', { name: 'EPIC5 script actions' })
  await bar.getByText('On air').waitFor()
  await page.locator('.network-name .badge').filter({ hasText: 'Live' }).waitFor()
  await button('Check studio').click()
  assert.equal(await box.inputValue(), '/studio')
  await box.clear()
  await button('Select room…').click()
  await page.getByRole('combobox', { name: 'Select room', exact: true }).selectOption('two')
  await button('Insert command').click()
  assert.equal(await box.inputValue(), '/studio two')
  await box.clear()
  await page
    .getByRole('log', { name: '#radio' })
    .getByRole('button', { name: 'bob', exact: true })
    .first()
    .click()
  await button('EPIC5 · Studio member').click()
  assert.equal(await box.inputValue(), '/studio bob')
  await box.clear()
  await send('/webui clear')
  await bar.waitFor({ state: 'detached' })
}
