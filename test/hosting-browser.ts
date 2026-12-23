import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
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

test('Owner settings start the local server, pause signups and close public IRC', async (t) => {
  const { page, button, dialog, password, publicOrigin, control } = await managed(t)
  const enable = dialog.getByRole('checkbox', { name: 'Enable local UnrealIRCd' })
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
  assert.equal(await dialog.getByRole('link').getAttribute('href'), publicOrigin + '/chat')
  await checkAccessibility(page, 'Owner server settings')

  await enable.check()
  await signup.check()
  await secret.fill('incorrect password')
  await button('Save changes').click()
  await dialog.getByRole('alert').waitFor()
  assert.ok(!existsSync(control + '/active'))
  await save()
  assert.ok(existsSync(control + '/active'))
  await page.reload()
  await open()
  assert.ok((await enable.isChecked()) && (await signup.isChecked()))
  await signup.uncheck()
  await save()
  assert.ok(existsSync(control + '/active'))
  await enable.uncheck()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /disconnects all clients/ })
    .waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await checkAccessibility(page, 'Stopping public IRC on mobile')
  await save()
  assert.ok(!existsSync(control + '/active'))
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
