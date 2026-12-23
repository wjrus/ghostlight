/// <reference lib="dom" />
import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseAdministration(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const click = async (name: string) => dialog.getByRole('button', { name, exact: true }).click()
  const sent: string[] = []
  const connections: number[] = []
  const viewport = page.viewportSize()
  const record = (request: Request) => {
    if (new URL(request.url()).pathname === '/api/input') {
      const data = request.postDataJSON() as { text: string; connectedAt: number }
      sent.push(data.text)
      connections.push(data.connectedAt)
    }
  }
  const checkPhone = async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(
      await dialog
        .locator('.modal-body')
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    )
  }
  page.on('request', record)
  try {
    await button('Join channel on Radio Room').click()
    await dialog.getByLabel('Channel on Radio Room').fill('radio')
    await click('Join channel')
    await dialog.waitFor({ state: 'hidden' })
    assert.ok(
      await page.getByLabel('Compose as Alice').evaluate((el) => el === document.activeElement),
    )
    await button('Join channel on Radio Room').click()
    await click('Browse channels')
    assert.deepEqual(sent, [])
    await click('Request channels')
    await dialog.getByText('Waiting for EPIC5…').waitFor()
    receive(':irc.example.org 321 Alice Channel :Users Name')
    receive(':irc.example.org 322 Alice #garden 5 :Plant exchange')
    receive(':irc.example.org 322 Alice #music 25 :Our station')
    receive(':irc.example.org 323 Alice :End of LIST')
    await dialog.getByText('Reply received.').waitFor()
    assert.deepEqual(sent, ['//list'])
    const channels = dialog.locator('.record strong')
    assert.deepEqual(await channels.allTextContents(), ['#music', '#garden'])
    await dialog.getByLabel('Sort channels').selectOption('name')
    assert.deepEqual(await channels.allTextContents(), ['#garden', '#music'])
    await capture('browse-channels')
    await dialog.getByLabel('Filter results').fill('station')
    await click('Join…')
    assert.equal(await dialog.getByLabel('Channel on Radio Room').inputValue(), '#music')
    await click('Close dialog')
    await button('Chat options').click()
    await click('Manage channel')
    await click('Read channel modes')
    await dialog.getByText('+nt', { exact: true }).waitFor()
    await dialog.getByRole('textbox', { name: 'Topic', exact: true }).fill('Temporary update')
    await click('Review topic')
    await dialog.getByText('/topic #radio Temporary update').waitFor()
    await click('Cancel')
    assert.deepEqual(sent, ['//list', '//mode #radio'])
    await click('Review mode')
    await dialog.getByText('/mode #radio +m').waitFor()
    await click('Send command')
    await dialog.getByText(/Sent to EPIC5/).waitFor()
    assert.equal(sent.at(-1), '/mode #radio +m')
    await checkPhone()
    const channelMode = dialog.getByLabel('Channel mode', { exact: true })
    assert.ok(
      (await channelMode.boundingBox())!.width >= 240,
      'Leave space to read the selected mode',
    )
    await capture('channel-mode-phone')
    await click('Access lists')
    assert.ok(await dialog.locator('option[value="q"]').isDisabled())
    await click('Read list')
    await dialog.getByText('Waiting for EPIC5…').waitFor()
    receive(':irc.example.org 367 Alice #radio *!*@bad.example.org Oper 1760000000')
    receive(':irc.example.org 368 Alice #radio :End of Channel Ban List')
    await dialog.getByText('Reply received.').waitFor()
    assert.equal(sent.at(-1), '//mode #radio +b')
    await checkPhone()
    await capture('administration-phone')
    await click('Remove')
    await dialog.getByText('/mode #radio -b *!*@bad.example.org').waitFor()
    await click('Send command')
    await dialog.getByText(/Sent to EPIC5/).waitFor()
    assert.equal(sent.at(-1), '/mode #radio -b *!*@bad.example.org')
    await dialog.getByLabel('Access list', { exact: true }).selectOption('e')
    await click('Read list')
    await dialog.getByText('Waiting for EPIC5…').waitFor()
    receive(':irc.example.org 482 Alice #radio :You are not a channel operator')
    await dialog
      .locator('pre')
      .filter({ hasText: 'channel operator' })
      .waitFor({ state: 'attached' })
    await click('Stop waiting')
    await dialog.locator('pre').filter({ hasText: 'channel operator' }).waitFor()
    await click('Members')
    assert.ok(await dialog.locator('option[value="quiet"]').isDisabled())
    await dialog.getByRole('combobox', { name: 'Nickname', exact: true }).fill('bob')
    await dialog.getByRole('combobox', { name: 'Action', exact: true }).selectOption('kick')
    await dialog.getByLabel('Reason (optional)').fill('Just a fixture')
    await click('Review action')
    await dialog.getByText('/kick #radio bob Just a fixture').waitFor()
    await capture('administration-review-phone')
    await click('Cancel')
    await click('Close dialog')
    assert.equal(sent.at(-1), '//mode #radio +e')
    assert.equal(sent.length, 6)
    assert.ok(connections[0] > 0 && connections.every((value) => value === connections[0]))
  } finally {
    page.off('request', record)
    if (viewport) await page.setViewportSize(viewport)
  }
}
