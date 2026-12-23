import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { createStage } from '../demo/gateway.ts'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { openSettingsSection } from './settings.ts'

async function managed(t: TestContext) {
  // Exercise the real control socket. No public listener, IRC daemon or network is needed.
  const control = mkdtempSync('/tmp/ghostlight-hosting-')
  const publicOrigin = 'https://ghostlight.example.org'
  const stage = createStage(publicOrigin, undefined, '127.0.0.1', { control })
  t.after(async () => {
    await stage.close()
    rmSync(control, { recursive: true, force: true })
  })
  await stage.ready
  const { browser, origin, password, setup, store } = await browserFixture(
    t,
    undefined,
    control + '/hosting.sock',
  )
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  await page.goto(origin + '/#setup=' + setup)
  await page.getByLabel('New password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password', { exact: true }).fill(password)
  await button('Create password').click()
  return { page, button, dialog, password, publicOrigin, control, store }
}

test('Owner settings start and stop public IRC before switching daemons', async (t) => {
  const { page, button, dialog, password, publicOrigin, control } = await managed(t)
  const daemon = dialog.getByRole('combobox', { name: 'IRC daemon' })
  const enable = dialog.getByRole('checkbox', { name: 'Enable local IRC' })
  const signup = dialog.getByRole('checkbox', { name: 'Allow public signups' })
  const secret = dialog.getByLabel('Password', { exact: true })
  async function open() {
    await openSettingsSection(page, 'Files & system')
    await button('Start a server').click()
    await enable.waitFor()
  }
  async function save() {
    await secret.fill(password)
    await button('Save changes').click()
    await dialog.getByText('Server settings saved.').waitFor()
    assert.equal(await secret.inputValue(), '')
  }
  await open()
  assert.ok(!(await enable.isChecked()) && (await signup.isDisabled()))
  assert.equal(await daemon.inputValue(), 'unrealircd')
  assert.deepEqual(await daemon.locator('option').allTextContents(), [
    'UnrealIRCd',
    'InspIRCd',
    'Ergo',
  ])
  assert.equal(await dialog.getByRole('link').getAttribute('href'), publicOrigin + '/chat')
  await checkAccessibility(page, 'Owner server settings')

  await daemon.selectOption('inspircd')
  await enable.check()
  await signup.check()
  await secret.fill('incorrect password')
  await button('Save changes').click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await dialog.getByText('Server settings saved.').count(), 0)
  assert.ok(!existsSync(control + '/active'))
  await save()
  assert.ok(await daemon.isDisabled())
  assert.equal(readFileSync(control + '/active', 'utf8').trim(), 'inspircd')
  await page.reload()
  await open()
  assert.equal(await daemon.inputValue(), 'inspircd')
  assert.ok((await enable.isChecked()) && (await signup.isChecked()))
  await signup.uncheck()
  await save()
  assert.ok(existsSync(control + '/active'))
  await signup.check()
  await save()
  await enable.uncheck()
  // An unsaved change to the switch must not unlock the running daemon.
  assert.ok(await daemon.isDisabled())
  await dialog
    .getByRole('alert')
    .filter({ hasText: /disconnects all clients/ })
    .waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await checkAccessibility(page, 'Stopping public IRC on mobile')
  await save()
  assert.ok(!existsSync(control + '/active'))
  assert.ok(await daemon.isEnabled())
  assert.ok(await signup.isChecked())
  await daemon.selectOption('ergo')
  await save()
  assert.ok(!existsSync(control + '/active'))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload()
  await open()
  assert.equal(await daemon.inputValue(), 'ergo')
  assert.ok(await signup.isChecked())
  await enable.check()
  await save()
  assert.equal(readFileSync(control + '/active', 'utf8').trim(), 'ergo')
})

test('Older hosts default to UnrealIRCd and cannot confirm a daemon switch', async (t) => {
  const { page, button, dialog, password, publicOrigin } = await managed(t)
  await page.route('**/api/hosting', (route) =>
    route.fulfill({
      json: { enabled: false, signup: false, clients: 0, url: publicOrigin + '/chat' },
    }),
  )
  await openSettingsSection(page, 'Files & system')
  await button('Start a server').click()
  const daemon = dialog.getByRole('combobox', { name: 'IRC daemon' })
  assert.equal(await daemon.inputValue(), 'unrealircd')
  await daemon.selectOption('ergo')
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await button('Save changes').click()
  await dialog.getByRole('alert').filter({ hasText: 'did not confirm' }).waitFor()
  assert.equal(await daemon.inputValue(), 'unrealircd')
  assert.equal(await dialog.getByText('Server settings saved.').count(), 0)
})

test('Local IRC is the default profile and saved profiles keep their IDs and secrets', async (t) => {
  const { page, button, dialog, store } = await managed(t)
  const initial = page.locator('.setup-form')
  const profile = dialog.getByRole('combobox', { name: 'Profile' })
  const connect = 'Connect now and after restarts'
  assert.equal(await initial.getByLabel('Profile').inputValue(), 'stage')
  assert.equal(await initial.getByLabel('Autojoin channels').inputValue(), '#stage')
  await initial.getByLabel('Nickname').fill('Owner')
  await initial.getByLabel(connect).uncheck()
  await initial.getByRole('button', { name: 'Add network' }).click()
  await button('Edit Local IRC').waitFor()
  assert.deepEqual(
    store.networks().map(({ id }) => id),
    ['stage'],
  )

  await button('Add network').click()
  assert.equal(await profile.inputValue(), 'stage')
  assert.equal(await dialog.getByLabel('IRC server', { exact: true }).count(), 0)
  assert.equal(await dialog.getByLabel('Server password', { exact: true }).count(), 0)
  await checkAccessibility(page, 'Saved local IRC profile')
  await dialog.getByLabel('Network name').fill('Studio')
  await button('Save changes').click()
  await button('Edit Studio').waitFor()

  await button('Add network').click()
  await profile.selectOption({ label: 'Custom network' })
  await dialog.getByLabel('IRC server', { exact: true }).fill('irc.example.org')
  await dialog.getByLabel('Nickname', { exact: true }).fill('Alice')
  await dialog.locator('details.advanced summary').click()
  const secret = dialog.getByLabel('Server password', { exact: true })
  await secret.fill('synthetic-example')
  await dialog.getByLabel(connect).uncheck()
  await dialog.getByRole('button', { name: 'Add network' }).click()
  await button('Edit irc.example.org').waitFor()
  const id = store.networks()[1]!.id

  await button('Add network').click()
  assert.equal(await profile.inputValue(), 'stage')
  await profile.selectOption(id)
  assert.equal(await secret.inputValue(), '')
  assert.ok(await dialog.getByRole('button', { name: 'Connect', exact: true }).isVisible())
  await dialog.getByLabel('Network name').fill('Saved profile')
  await button('Save changes').click()
  await button('Edit Saved profile').waitFor()
  const saved = store.networks()
  assert.deepEqual(
    saved.map(({ id }) => id),
    ['stage', id],
  )
  assert.equal(saved[1]!.config.serverPassword, 'synthetic-example')
})
