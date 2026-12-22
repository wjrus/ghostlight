/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type { Page } from 'playwright-core'
import { parseThemeDocument } from '../themes.ts'

export async function exerciseThemes(page: Page, capture: (name: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const label = (name: string) => page.getByLabel(name, { exact: true })
  const property = (p: Page, key: string) =>
    p
      .locator('.workspace')
      .evaluate((el, name) => getComputedStyle(el).getPropertyValue(name).trim(), key)
  const selected = (p: Page, id: string) =>
    p.locator('.workspace[data-theme="' + id + '"]').waitFor()
  const editor = page.getByRole('dialog', { name: 'Themes' })
  const apply = async () => {
    await button('Save & apply').click()
    await editor.waitFor({ state: 'hidden' })
  }
  const origin = page.url()
  const other = await page.context().newPage()
  other.setDefaultTimeout(7500)
  try {
    await other.goto(origin)
    await selected(other, 'midnight')
    await button('Themes').click()
    await button('Daylight').click()
    await selected(page, 'daylight')
    await button('Cancel').click()
    await selected(page, 'midnight')
    await button('Themes').click()
    await button('Add GoldenEye').click()
    assert.equal(await label('Theme name').inputValue(), 'GoldenEye')
    const watch = await page.locator('.workspace').getAttribute('data-theme')
    assert.ok(watch?.startsWith('custom-goldeneye-') && watch)
    assert.equal(
      await editor.getByRole('img', { name: 'Chat preview' }).getAttribute('data-theme'),
      watch,
    )
    await apply()
    await selected(other, watch)
    await other.goto(origin + '?theme=safe')
    await other.getByText('Using safe colors').waitFor()
    await selected(other, 'midnight')
    await other.goto(origin)
    await selected(other, watch)
    await capture('goldeneye')
    await page.keyboard.press('Alt+Shift+KeyT')
    await button('Phosphor').click()
    await selected(page, 'phosphor')
    await button('Duplicate theme').click()
    await label('Theme name').fill('Radio room')
    await label('Chat background hex').fill('#182333')
    assert.equal(await property(page, '--chat-bg'), '#182333')
    await button('Text').click()
    await page.getByRole('slider', { name: 'Chat text size' }).fill('17')
    await page.getByRole('combobox', { name: 'Chat font' }).selectOption('mono')
    await button('Layout').click()
    await button('Inline').click()
    await button('Nicknames').click()
    await label('Nickname 1 hex').fill('#fbadcd')
    await button('IRC').click()
    await label('IRC 0 hex').fill('#aabbcc')
    await button('Colors').click()
    await capture('themes')
    await button('Preview workspace').click()
    await button('Back to themes').click()
    await apply()
    const custom = await page.locator('.workspace').getAttribute('data-theme')
    assert.ok(custom?.startsWith('custom-') && custom)
    await selected(other, custom)
    for (const p of [page, other]) {
      assert.equal(await property(p, '--chat-bg'), '#182333')
      assert.equal(await property(p, '--font-size'), '17px')
      assert.equal(await property(p, '--nick-1'), '#fbadcd')
      assert.equal(await property(p, '--irc-0'), '#aabbcc')
      assert.equal(await p.locator('.workspace').getAttribute('data-layout'), 'inline')
    }
    await page.reload()
    await selected(page, custom)
    await button('Themes').click()
    const pending = page.waitForEvent('download')
    await button('Export theme').click()
    const download = await pending
    const bytes = await readFile(await download.path())
    const exported = parseThemeDocument(JSON.parse(bytes.toString()))
    assert.equal(exported.name, 'Radio room')
    assert.equal(exported.colors.chat, '#182333')
    await label('Theme file').setInputFiles({
      name: 'sample.json',
      mimeType: 'application/json',
      buffer: bytes,
    })
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLInputElement>('input[aria-label="Theme name"]')?.value ===
        'Radio room copy',
    )
    await label('Theme name').fill('Import test')
    await button('Delete theme').click()
    await button('Delete').click()
    await button('Cancel').click()
    await selected(page, custom)
    await other.goto(origin + '?theme=safe')
    await other.getByText('Using safe colors').waitFor()
    await selected(other, 'midnight')
    await other.goto(origin)
    await selected(other, custom)
    await other.getByRole('button', { name: 'Themes', exact: true }).click()
    await other.getByLabel('Theme name', { exact: true }).fill('Uncommitted')
    await button('Themes').click()
    await button('Midnight').click()
    await apply()
    await other.getByText(/Themes changed elsewhere/).waitFor()
    assert.equal(await other.getByRole('button', { name: 'Save & apply' }).isDisabled(), true)
    assert.equal(await other.getByLabel('Theme name', { exact: true }).inputValue(), 'Uncommitted')
    await other.getByRole('button', { name: 'Cancel', exact: true }).click()
    await selected(other, 'midnight')
  } finally {
    await other.close()
  }
}
