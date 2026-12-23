import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Locator } from 'playwright-core'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { network } from './fixture.ts'

test('network errors stay with the relevant control on a phone', async (t) => {
  const { browser, origin, setup, password, store } = await browserFixture(t, (db) => {
    db.saveNetwork('n', network)
  })
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  const response = await page.request.post(origin + '/api/setup', {
    headers: { Origin: origin },
    data: { code: setup, password },
  })
  assert.equal(response.status(), 200)
  await page.goto(origin)
  await page.getByRole('button', { name: 'Add network', exact: true }).click()
  await page.setViewportSize({ width: 320, height: 640 })
  const form = page.getByRole('dialog').locator('.network-form')
  const label = (name: string) => form.getByLabel(name, { exact: true })
  const host = label('IRC server')
  const nick = label('Nickname')
  const channels = form.locator('[name=channels]')
  const details = form.locator('details.advanced')
  const save = form.getByRole('button', { name: 'Add network', exact: true })
  await label('Connect now and after restarts').uncheck()

  async function checkIssue(field: Locator, reason: RegExp, advanced = false) {
    await save.click()
    const alert = form.getByRole('alert').filter({ hasText: reason })
    await alert.waitFor()
    assert.equal(await details.evaluate((el) => el.hasAttribute('open')), advanced)
    assert.equal(await field.getAttribute('aria-invalid'), 'true')
    assert.equal(await field.getAttribute('aria-describedby'), await alert.getAttribute('id'))
    assert.ok(await field.evaluate((el) => el === document.activeElement))
    assert.ok(await form.evaluate((el) => el.scrollWidth <= el.clientWidth))
    for (const item of [field, alert]) {
      assert.ok(
        await item.evaluate((el) => {
          const bounds = el.getBoundingClientRect()
          return bounds.top >= 0 && bounds.bottom <= innerHeight
        }),
      )
    }
  }

  await checkIssue(host, /hostname/)
  await host.pressSequentially('irc.example.org:4430')
  await checkIssue(host, /Unsupported port/)
  assert.equal(await host.inputValue(), 'irc.example.org:4430')
  await checkAccessibility(page, 'Unsupported IRC port')

  await host.fill('irc.example.org:6667')
  assert.equal(await host.inputValue(), 'irc.example.org')
  assert.equal(await form.getByRole('combobox', { name: 'Port' }).inputValue(), '6667')
  assert.ok(await label('Use TLS').isChecked())
  assert.ok(await label('Verify server certificate').isChecked())
  await nick.fill('Blue Fox')
  await checkIssue(nick, /without spaces/)
  await nick.fill('BlueFox')
  await channels.fill('#music, music')
  await checkIssue(channels, /duplicate channels/)
  await channels.fill('#music, help')
  await details.locator('summary').click()
  await label('SASL account').fill('BlueFox')
  await details.locator('summary').click()
  await checkIssue(label('SASL password'), /both the SASL account and password/, true)
  await checkAccessibility(page, 'Missing SASL password')

  await label('SASL account').clear()
  await page.route(
    '**/api/network',
    (route) => route.fulfill({ status: 400, json: { error: 'Unable to save this profile.' } }),
    { times: 1 },
  )
  await host.press('Enter')
  const failed = form.getByRole('alert').filter({ hasText: 'Unable to save this profile.' })
  await failed.waitFor()
  assert.ok(await failed.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  await save.click()
  await form.waitFor({ state: 'hidden' })
  const saved = store.networks().find(({ id }) => id !== 'n')!.config
  assert.equal(saved.host, 'irc.example.org')
  assert.equal(saved.port, 6667)
  assert.equal(saved.tls, true)
  assert.equal(saved.autoConnect, false)
  assert.deepEqual(saved.channels, ['#music', '#help'])
})
