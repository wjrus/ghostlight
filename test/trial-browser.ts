/// <reference lib="dom" />
import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
export async function exerciseTrial(page: Page, capture: (name: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = page.getByLabel('EPIC5 script', { exact: true })
  const original = await field.inputValue()
  await field.fill(original + '\nalias checklab {msg #lab test from $N}\n')
  const sent: string[] = []
  const record = (request: import('playwright-core').Request) => {
    const path = new URL(request.url()).pathname
    if (['/api/load', '/api/input', '/api/script'].includes(path) && request.method() === 'POST')
      sent.push(path)
  }
  page.on('request', record)
  try {
    await button('Test draft').click()
    const dialog = page.getByRole('dialog', { name: 'Test draft' })
    await dialog.getByLabel('Optional test inputs').fill('/webhello\n/checklab')
    await button('Run in lab').click()
    await dialog.getByText('Loaded without reported errors.').waitFor()
    await dialog.getByText('PRIVMSG #lab :test from Alice', { exact: true }).waitFor()
    await dialog.getByText(/Hello from EPIC5/).waitFor()
    await capture('script-lab')
    const viewport = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('script-lab-phone')
    assert.ok(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth))
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await page.setViewportSize(viewport)
    assert.deepEqual(sent, [])
  } finally {
    page.off('request', record)
  }
  await field.fill(original)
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
