/// <reference lib="dom" />

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { chromium, type Page } from 'playwright-core'
import { checkAccessibility } from './accessibility.ts'
import { openSettingsSection, selectSettingsSection } from './settings.ts'
import { exerciseScriptTools, exerciseWebUI } from './script-tools-browser.ts'
import { exerciseActivity, exerciseJoin } from './activity-browser.ts'
import { exercisePersonal } from './personal-browser.ts'
import { exerciseWatches } from './watches-browser.ts'
import { exerciseBackup } from './backup-browser.ts'
import { exerciseDrafts } from './drafts-browser.ts'
import { exerciseGallery } from './gallery-browser.ts'
import { exerciseComposeTools } from './compose-tools-browser.ts'
import { exerciseMessagePlan } from './message-plan-browser.ts'
import { exercisePaste } from './paste-browser.ts'
import { exerciseComposer } from './composer-browser.ts'
import { exerciseChatHistory } from './chat-history-browser.ts'
import { exerciseAdministration } from './administration-browser.ts'
import { exercisePresence } from './presence-browser.ts'
import { exercisePrivacy } from './privacy-browser.ts'
import { exerciseImages } from './image-browser.ts'
import { exerciseLinks, savePreference } from './link-browser.ts'
import { exerciseNotifications } from './notifications-browser.ts'
import { exerciseReading } from './reading-browser.ts'
import { exerciseScroll } from './scroll-browser.ts'
import { exerciseThemes } from './theme-browser.ts'
import { exerciseMobile } from './mobile-browser.ts'
import { exerciseShortcuts } from './shortcuts-browser.ts'
import { exerciseLayouts } from './layouts-browser.ts'
import { exerciseWorkspace } from './workspace-browser.ts'
import { exerciseUpdate } from './update-browser.ts'
import { exerciseUploads } from './uploads-browser.ts'

async function exerciseRestart(page: Page, capture: (name: string) => Promise<void>) {
  const settings = page.getByRole('dialog', { name: 'Network settings' })
  const restart = settings.getByRole('button', { name: 'Reconnect this network' })
  const warning = page.getByRole('dialog', { name: 'Reconnect this network?' })
  const path = '**/api/restart'
  const calls: { networkId: string; connectedAt: number }[] = []
  const viewport = page.viewportSize()!
  await page.route(path, (route) => {
    calls.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  try {
    await page.getByRole('button', { name: 'Edit Radio Room' }).click()
    await settings.getByText('Identity, SASL & connection').click()
    const username = settings.getByLabel('Username', { exact: true })
    assert.match((await username.getAttribute('aria-describedby')) ?? '', /.+/)
    await settings.getByText(/ident reply/).waitFor()
    await username.fill('alice_test')
    await settings.getByText('Saving reconnects this network.').waitFor()
    await restart.click()
    await warning
      .getByText(/Radio Room.*saved settings.*unsaved form changes.*shared interpreter/)
      .waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 2)
    assert.ok(
      await warning
        .getByRole('button', { name: 'Cancel' })
        .evaluate((el) => el === document.activeElement),
    )
    await capture('restart-confirmation')
    await page.keyboard.press('Escape')
    await warning.waitFor({ state: 'detached' })
    assert.ok(await restart.evaluate((el) => el === document.activeElement))
    assert.equal(await username.inputValue(), 'alice_test')
    await page.setViewportSize({ width: 320, height: 640 })
    await restart.click()
    assert.ok(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await capture('restart-confirmation-phone')
    await page.mouse.click(5, 5)
    await warning.waitFor({ state: 'detached' })
    assert.equal(await username.inputValue(), 'alice_test')
    await restart.click()
    await warning.getByRole('button', { name: 'Close dialog' }).click()
    await warning.waitFor({ state: 'detached' })
    assert.equal(calls.length, 0)
    await restart.click()
    await warning.getByRole('button', { name: 'Reconnect', exact: true }).click()
    await settings.waitFor({ state: 'detached' })
    assert.equal(calls.length, 1)
    assert.ok(calls[0].networkId && calls[0].connectedAt > 0)
  } finally {
    await page.unroute(path)
    await page.setViewportSize(viewport)
  }
}

async function exerciseSharedPreferences(page: Page, password: string) {
  const origin = new URL(page.url()).origin
  const radio = 'Radio Room'
  const alternate = 'alternate.example.org'
  const button = (tab: Page, name: string) => tab.getByRole('button', { name, exact: true })
  async function order(tab: Page, first: string, second: string) {
    const groups = tab.getByRole('navigation', { name: 'IRC networks' }).getByRole('region')
    await groups.first().getByText(first, { exact: true }).waitFor()
    assert.deepEqual(
      await groups.evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label'))),
      [first, second],
    )
  }
  async function settings(tab: Page, imagesOnly: boolean) {
    await openSettingsSection(tab, 'Previews')
    const select = (name: string) => tab.getByRole('radio', { name, exact: true })
    assert.equal(await select('Media only').isChecked(), !imagesOnly)
    await savePreference(tab, () => select(imagesOnly ? 'Media only' : 'Account defaults').check())
    async function togglePreference(name: string) {
      const toggle = tab.getByRole('checkbox', { name, exact: true })
      assert.equal(await toggle.isChecked(), imagesOnly, name)
      await savePreference(tab, () => toggle.setChecked(!imagesOnly))
    }
    await togglePreference('Preview external images and videos')
    await selectSettingsSection(tab, 'Appearance')
    await togglePreference('Collapse channel activity')
    await button(tab, 'Close dialog').click()
  }

  await order(page, radio, alternate)
  await savePreference(page, () =>
    button(page, 'Reorder ' + alternate).dragTo(button(page, 'Reorder ' + radio)),
  )
  await order(page, alternate, radio)
  await settings(page, true)

  // A separate browser context signs in without inheriting cookies or local preferences.
  const other = await page.context().browser()!.newPage()
  other.setDefaultTimeout(7500)
  const previews: string[] = []
  other.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (['/api/preview', '/api/link-preview', '/api/link-thumbnail'].includes(path))
      previews.push(path)
  })
  try {
    await other.goto(origin)
    await other.getByLabel('Password', { exact: true }).fill(password)
    await button(other, 'Sign in').click()
    await order(other, alternate, radio)
    await other.getByTitle('#radio', { exact: true }).click()
    const log = other.getByRole('log', { name: '#radio' })
    await log.getByText(/Signoff: eli/).waitFor()
    await log.getByAltText('Shared image').first().waitFor()
    assert.equal(await log.getByAltText('Shared image').count(), 1)
    assert.equal(await log.locator('.link-card').count(), 0)
    assert.deepEqual(previews, [], 'Saved settings apply before fetching previews')
    await other.getByTitle('#coffee', { exact: true }).click()
    await other.getByText('Evening & light', { exact: true }).waitFor()
    assert.equal(await other.getByAltText('Link thumbnail').count(), 0)

    await other.getByTitle('#radio', { exact: true }).click()
    await settings(other, false)
    await savePreference(other, () => button(other, 'Reorder ' + radio).press('ArrowUp'))
    await order(other, radio, alternate)
    await order(page, radio, alternate)
    await page.getByAltText('Link thumbnail').waitFor()
    await button(page, 'Show channel activity').first().waitFor()

    await openSettingsSection(page, 'Notifications')
    await page.locator('summary').filter({ hasText: 'Muted senders' }).click()
    await page.getByLabel('Nickname to mute').fill('BoB')
    await savePreference(page, () => button(page, 'Mute').click())
    await button(page, 'Unmute BoB').waitFor()
    await page.screenshot({ path: 'test-results/muted-senders.png' })
    await button(page, 'Close dialog').click()
    await other
      .getByRole('navigation', { name: 'IRC networks' })
      .getByTitle('bob', { exact: true })
      .click()
    await button(other, 'Unmute bob').waitFor()
    await other.reload()
    await savePreference(other, () => button(other, 'Unmute bob').click())
    await button(other, 'Mute bob').waitFor()
    await savePreference(other, () => button(other, 'Mute bob').click())
    await page
      .getByRole('navigation', { name: 'IRC networks' })
      .getByTitle('bob', { exact: true })
      .click()
    await button(page, 'Unmute bob').waitFor()
    await page.getByTitle('#radio', { exact: true }).click()
    await page
      .getByRole('log', { name: '#radio' })
      .getByRole('button', { name: 'bob', exact: true })
      .first()
      .click()
    await savePreference(page, () => button(page, 'Unmute notifications').click())
    await button(page, 'Close dialog').click()
    await button(other, 'Mute bob').waitFor()
  } finally {
    await other.close()
  }
}

test(
  'real browser, web service and EPIC5 interoperate with a local TLS network',
  { timeout: 240_000 },
  async (t) => {
    const image = process.env.TEST_IMAGE
    const volume = process.env.TEST_CONTROL
    if (!image || !volume) throw new Error('Use scripts/verify-engine --browser')
    const probe = createServer().listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const { port } = probe.address() as AddressInfo
    probe.close()
    await once(probe, 'close')
    const origin = 'http://127.0.0.1:' + port
    const code = randomBytes(32).toString('base64url')
    const password = randomBytes(24).toString('hex')
    const fixture = spawn(
      'docker',
      [
        'run',
        '--rm',
        '-i',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,noexec,size=32m',
        '--mount',
        `type=volume,src=${volume},dst=/run/ghostlight,readonly`,
        '--mount',
        `type=bind,src=${resolve('client/dist')},dst=/app/public,readonly`,
        '--publish',
        `127.0.0.1:${port}:8080`,
        '--env',
        'TEST_ORIGIN=' + origin,
        image,
        'node',
        'test/browser-server.ts',
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    )
    t.after(() => {
      fixture.stdin.end()
    })
    fixture.stdin.write(createHash('sha256').update(code).digest('hex') + '\n')
    const [ready] = await once(fixture.stdout, 'data', { signal: AbortSignal.timeout(10_000) })
    assert.equal(ready.toString().trim(), 'Ready')
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    t.after(() => browser.close())
    const context = await browser.newContext({ viewport: { width: 1366, height: 840 } })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('dialog', async (dialog) => {
      errors.push('Unexpected browser dialog ' + dialog.type())
      await dialog.dismiss()
    })
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push('Browser console error')
    })
    page.setDefaultTimeout(7500)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const label = (name: string) => page.getByLabel(name, { exact: true })
    const shown = (text: string) => page.getByText(text, { exact: true }).first().waitFor()
    const networkName = label('Network name')
    const network = (name: string) => page.getByRole('region', { name, exact: true })
    const networkHeading = (name: string) => network(name).getByText(name, { exact: true })
    const box = label('Compose as Alice')
    async function send(text: string, composer = box) {
      await composer.fill(text)
      await composer.press('Enter')
    }
    async function checkNickname(nick: string) {
      // The composer follows the live IRC identity. A fresh settings dialog
      // reads the saved nickname for the next connection.
      await label('Compose as ' + nick).waitFor()
      await button('Edit Radio Room').click()
      assert.equal(await label('Nickname').inputValue(), nick)
      await button('Cancel').click()
    }
    async function capture(name: string) {
      mkdirSync('test-results', { recursive: true })
      await page.evaluate('document.fonts.ready.then(() => true)')
      await page.screenshot({ path: 'test-results/' + name + '.png' })
      await checkAccessibility(page, name)
    }
    await page.goto(origin + '/#setup=' + code)
    await shown('Set up Ghostlight')
    assert.equal(page.url(), origin + '/')
    await capture('setup')
    await label('New password').fill(password)
    await label('Confirm password').fill(password)
    await button('Create password').click()
    await shown('Welcome to Ghostlight')
    assert.equal(
      await page.getByRole('link', { name: 'Which option should I choose?' }).getAttribute('href'),
      'https://ghostlight.chat/guides.html#first-run',
    )
    await capture('first-run')
    const desktop = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('first-run-phone')
    await button('Host a community').click()
    await page.getByText('HOSTING=1').waitFor()
    await capture('first-run-host-phone')
    await button('Back to options').click()
    await button('Restore a backup').click()
    await page.getByLabel('Encrypted backup').waitFor()
    await button('Close dialog').click()
    await page.setViewportSize(desktop)
    await button('Join an IRC network').click()
    const verifyCertificate = page.getByRole('checkbox', { name: 'Verify server certificate' })
    assert.equal(await verifyCertificate.isChecked(), true)
    await capture('connect')
    await label('IRC server').fill('irc.example.org')
    assert.ok(await networkName.isVisible())
    assert.equal(await label('Username').isVisible(), false)
    assert.equal(await networkName.getAttribute('placeholder'), 'irc.example.org')
    await networkName.fill('Radio Club')
    await label('Nickname').fill('Alice')
    await page.locator('[name=channels]').fill('#radio, #coffee')
    await button('Connect').click()
    await shown('Ghostlight integration test')
    await networkHeading('Radio Club').waitFor()
    await button('Edit Radio Club').click()
    assert.equal(await networkName.inputValue(), 'Radio Club')
    await networkName.fill('Radio Room')
    assert.equal(await page.getByText('Saving reconnects this network.').isVisible(), false)
    const save = page.waitForResponse((response) =>
      [origin + '/api/rename', origin + '/api/network'].includes(response.url()),
    )
    await button('Save changes').click()
    assert.equal((await save).url(), origin + '/api/rename')
    await networkHeading('Radio Room').waitFor()
    await exerciseRestart(page, capture)
    await send('/nick AliceFM')
    await checkNickname('AliceFM')
    const radioChanges = page.getByRole('log', { name: '#radio' }).locator('.line.event.own')
    await radioChanges.filter({ hasText: 'Your nickname changed from Alice to AliceFM.' }).waitFor()
    await page.reload()
    await checkNickname('AliceFM')
    await send('/nick Alice', label('Compose as AliceFM'))
    await checkNickname('Alice')
    await radioChanges.filter({ hasText: 'Your nickname changed from AliceFM to Alice.' }).waitFor()
    assert.equal(await radioChanges.count(), 2)
    await button('EPIC5 scripts').click()
    await button('Try an example').click()
    assert.equal(await button('Test draft').count(), 0)
    await page.getByLabel(/Autoload/).check()
    await button('Save & load').click()
    const editor = label('EPIC5 script')
    const original = await editor.inputValue()
    await page.locator('.report').filter({ hasText: 'No loader errors reported' }).waitFor()
    await page.locator('.mirror .command').filter({ hasText: 'alias' }).waitFor()
    await capture('scripts')
    await exerciseScriptTools(page, capture)
    await editor.fill('# first\nalias invalid {echo <img src=x>\n')
    assert.equal(await page.locator('.mirror img').count(), 0)
    await label('Wrap lines').check()
    await button('Save & load').click()
    await page.locator('.report').filter({ hasText: 'Unmatched brace' }).waitFor()
    await button('Go to line 2').click()
    assert.equal(await label('Wrap lines').isChecked(), false)
    assert.equal(
      await editor.evaluate((node: HTMLTextAreaElement) => node.selectionStart),
      '# first\n'.length,
    )
    await button('Revision history').click()
    await button('Restore to draft').click()
    await shown('Unsaved')
    assert.equal(await editor.inputValue(), original)
    assert.ok(
      await page.getByRole('checkbox', { name: /Autoload once when EPIC5 starts/ }).isChecked(),
    )
    await button('Save & load').click()
    await page.locator('.report').filter({ hasText: 'No loader errors reported' }).waitFor()
    await button('Close dialog').click()
    await send('/webhello')
    await shown('Hello from EPIC5-3.0.3!')
    await send('literal <img src=x> $T; /quit')
    await shown('literal <img src=x> $T; /quit')
    assert.equal(await page.locator('.transcript img').count(), 0)
    fixture.stdin.write(':bob!test@example.org PRIVMSG #radio :Hello Alice!\n')
    await shown('Hello Alice!')
    await exerciseWebUI(page, send)
    await send('/me waves')
    await shown('waves')
    await box.fill('bo')
    await box.press('Tab')
    assert.equal(await box.inputValue(), 'bob: ')
    await box.clear()
    await capture('conversation')
    await exerciseJoin(page, capture)
    const messageButton = page
      .getByRole('button', { name: 'Message actions', exact: true })
      .filter({ has: page.locator('svg.lucide-ellipsis') })
      .last()
    await messageButton.hover()
    const { offset, top, bottom } = await messageButton.evaluate((button) => {
      const outer = button.getBoundingClientRect()
      const icon = button.querySelector('svg')!.getBoundingClientRect()
      const row = button.closest('.line')!.getBoundingClientRect()
      return {
        offset: [
          icon.x + icon.width / 2 - outer.x - outer.width / 2,
          icon.y + icon.height / 2 - outer.y - outer.height / 2,
        ],
        top: outer.top - row.top,
        bottom: row.bottom - outer.bottom,
      }
    })
    assert.ok(
      top >= 2 && top <= 4 && Math.abs(top - bottom) <= 0.5,
      JSON.stringify({ top, bottom }),
    )
    assert.ok(
      offset.every((value) => Math.abs(value) <= 0.5),
      'Message icon offset in pixels ' + JSON.stringify(offset),
    )
    await messageButton.screenshot({ path: 'test-results/message-button.png' })
    await messageButton.locator('..').screenshot({ path: 'test-results/message-row.png' })
    await page
      .locator('.line')
      .filter({ hasText: 'Hello Alice!' })
      .getByRole('button', { name: 'Message actions' })
      .click()
    const actions = page.getByRole('dialog', { name: 'Message actions' })
    const excerpt = actions.locator('.excerpt')
    assert.equal((await excerpt.locator('strong').innerText()).trim(), 'bob')
    assert.equal(await excerpt.textContent(), 'bob Hello Alice!')
    const nickGap = await excerpt.evaluate((node) => {
      const message = document.createRange()
      message.selectNodeContents(node.lastChild!)
      return (
        message.getBoundingClientRect().left -
        node.querySelector('strong')!.getBoundingClientRect().right
      )
    })
    assert.ok(nickGap >= 4, 'Message should be separated from nickname')
    const icons = await Promise.all(
      [
        'Quote in reply',
        'Bookmark message',
        'Add private note',
        'Remind me',
        'Delete local copy…',
      ].map(async (name) => (await button(name).locator('svg').boundingBox())!.x),
    )
    assert.ok(Math.max(...icons) - Math.min(...icons) <= 0.5, 'Action icons should align')
    const reminder = (await button('Remind me').boundingBox())!
    const deletion = (await button('Delete local copy…').boundingBox())!
    assert.ok(deletion.y - reminder.y - reminder.height >= 16, 'Separate destructive actions')
    await actions.screenshot({ path: 'test-results/message-actions.png' })
    await button('Close dialog').click()
    await button('Connection details for Radio Room').click()
    const details = page.getByRole('dialog', { name: 'Radio Room · Connection details' })
    await details.getByText('CHANTYPES', { exact: true }).waitFor()
    await details.getByText('Connection history').click()
    await details
      .getByText(/Registered in \d+ ms/)
      .first()
      .waitFor()
    await capture('connection')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('connection-phone')
    assert.ok(await details.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    await button('Close dialog').click()
    await page.setViewportSize({ width: 1366, height: 840 })
    await openSettingsSection(page, 'System')
    await button('System health').click()
    const health = page.getByRole('dialog', { name: 'System health' })
    await health.getByText('IRC session service', { exact: true }).waitFor()
    await health.getByRole('heading', { name: 'Shared pastes' }).waitFor()
    await button('Clean up expired files').click()
    await health.getByText('Cleanup complete.').waitFor()
    await health.getByText('Stream diagnostics').click()
    await health.getByText('Replay buffer', { exact: true }).waitFor()
    await capture('health')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('health-phone')
    assert.ok(await health.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    await button('Close dialog').click()
    await page.setViewportSize({ width: 1366, height: 840 })
    await exercisePresence(page, capture, password)
    await exercisePrivacy(page, capture, (line) => fixture.stdin.write(line + '\n'), password)
    await exerciseWorkspace(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseMobile(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseLayouts(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseShortcuts(page, capture)
    await exerciseAdministration(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseComposer(page, capture)
    await exerciseComposeTools(page, capture)
    await exerciseDrafts(page, capture)
    await exerciseBackup(page, capture, password)
    await exercisePersonal(page, capture)
    await exerciseWatches(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exercisePaste(page, capture)
    await exerciseMessagePlan(page, capture)
    await exerciseUpdate(page, capture)
    await exerciseScroll(page)
    await exerciseReading(page)
    await exerciseNotifications(page, (line) => fixture.stdin.write(line + '\n'))
    await exerciseThemes(page, capture)
    await exerciseActivity(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseImages(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await exerciseChatHistory(page, capture)
    await exerciseLinks(page, capture, (line) => fixture.stdin.write(line + '\n'))
    await button('Search messages').click()
    await label('Search this chat').fill('literal')
    await button('Search').click()
    await page.locator('.results').waitFor()
    await shown('literal <img src=x> $T; /quit')
    await button('Close search').click()
    await shown('Hello Alice!')
    // Exercise the opt-in path on a second hostname that doesn't match
    // our fixture certificate. Checking a certificate never registers IRC.
    await button('Add network').click()
    await label('IRC server').fill('alternate.example.org')
    await networkName.fill('Coffee Club')
    await label('Nickname').fill('Second')
    await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: true }).click()
    await button('Review settings').click()
    await button('Inspect certificate').click()
    await shown('Self-signed certificate')
    await page
      .locator('.certificate')
      .getByText(/certificate name does not match/)
      .waitFor()
    assert.equal(await button('Trust this certificate').isDisabled(), true)
    await capture('certificate')
    await page.getByLabel(/I verified this fingerprint/).check()
    await button('Trust this certificate').click()
    await button('Save & connect').click()
    await page
      .locator('.subtitle')
      .filter({ hasText: 'alternate.example.org:6697 · online' })
      .waitFor()
    await button('Edit Coffee Club').click()
    await page.getByText(/Trusted fingerprint/).waitFor()
    await verifyCertificate.uncheck()
    await shown('An impostor could read your passwords and messages.')
    assert.equal(await button('Inspect certificate').count(), 0)
    assert.equal(await label('Use TLS').isChecked(), true)
    await capture('unverified-settings')
    await button('Save & connect').click()
    await shown('Unverified TLS')
    await page
      .locator('.subtitle')
      .filter({ hasText: 'alternate.example.org:6697 · online' })
      .waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('unverified-phone')
    await page.getByRole('button', { name: /^Unverified TLS/ }).click()
    assert.equal(await verifyCertificate.isChecked(), false)
    await capture('unverified-settings-phone')
    assert.equal(await page.evaluate('document.body.scrollWidth <= window.innerWidth'), true)
    await page.getByRole('combobox', { name: 'Port' }).selectOption({ label: '6698' })
    assert.equal(await verifyCertificate.isChecked(), true)
    await verifyCertificate.uncheck()
    await label('IRC server').fill('another.example.org')
    assert.equal(await verifyCertificate.isChecked(), true)
    await verifyCertificate.uncheck()
    await label('Use TLS').uncheck()
    const plaintext = page.getByRole('alert').filter({ hasText: 'Plaintext IRC' })
    await plaintext.waitFor()
    const warningId = await plaintext.getAttribute('id')
    assert.ok(warningId)
    assert.equal(await label('Use TLS').getAttribute('aria-describedby'), warningId)
    await label('Use TLS').check()
    assert.equal(await verifyCertificate.isChecked(), true)
    await page.setViewportSize({ width: 1366, height: 840 })
    await button('Cancel').click()
    await button('Edit Coffee Club').click()
    assert.equal(await verifyCertificate.isChecked(), false)
    await verifyCertificate.check()
    await shown('Standard verification')
    await button('Save & connect').click()
    await button('Review settings').click()
    assert.equal(await verifyCertificate.isChecked(), true)
    await verifyCertificate.uncheck()
    await button('Save & connect').click()
    await shown('Unverified TLS')
    await page
      .locator('.subtitle')
      .filter({ hasText: 'alternate.example.org:6697 · online' })
      .waitFor()
    // The console can address a different server without changing script scope.
    await button('EPIC5 scripts').click()
    const scripts = page.getByRole('dialog', { name: 'EPIC5 scripts' })
    await scripts.getByText(/Commands that run immediately use Coffee Club/).waitFor()
    assert.equal(await scripts.getByRole('combobox').count(), 0)
    await button('Console').click()
    await label('Console network').selectOption({ label: 'Radio Room' })
    await scripts.getByText(/Latest server output · Radio Room/).waitFor()
    await button('Load report').click()
    assert.equal(await scripts.getByRole('radio').count(), 0)
    await button('Review load').click()
    await scripts
      .getByRole('region', { name: 'Load report' })
      .getByText(/Commands that run immediately use Coffee Club/)
      .waitFor()
    await button('Close dialog').click()
    await button('Edit Coffee Club').click()
    await button('Disconnect').click()
    await shown('Disconnected from Coffee Club')
    await button('Edit Coffee Club').click()
    await networkName.clear()
    assert.equal(await networkName.getAttribute('placeholder'), 'alternate.example.org')
    await button('Save changes').click()
    await shown('Disconnected from alternate.example.org')
    await network('Radio Room')
      .getByRole('button', { name: /^#?radio/ })
      .first()
      .click()
    await shown('Hello Alice!')
    await send('/query bob')
    await page.getByRole('heading', { name: 'bob', level: 1 }).waitFor()
    await shown('DM as Alice · Radio Room')
    await send('Private hello')
    await shown('Private hello')
    await page.getByTitle('#radio', { exact: true }).click()
    await exerciseSharedPreferences(page, password)
    await page.getByTitle('#radio', { exact: true }).click()
    await page.goto('about:blank')
    fixture.stdin.write(':bob!test@example.org PRIVMSG #radio :Still here while you were away.\n')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(origin)
    await shown('Still here while you were away.')
    // The earlier member lookup can leave the phone reading above these
    // lazy previews. Bring both links in range before checking decoded images.
    await page
      .getByRole('link', { name: 'https://pictures.example.org/sunset.png?variant=small' })
      .scrollIntoViewIfNeeded()
    await page.getByAltText('Shared image').nth(1).waitFor()
    assert.equal(await page.getByAltText('Shared image').count(), 2)
    await page
      .getByText('Still here while you were away.', { exact: true })
      .scrollIntoViewIfNeeded()
    await capture('phone')
    assert.equal(await page.evaluate('document.body.scrollWidth <= window.innerWidth'), true)
    await exerciseUploads(page, capture)
    await page.getByRole('button', { name: /^Show members · \d+$/ }).click()
    await button('Close members').click()
    await button('Open networks').click()
    await networkHeading('Radio Room').waitFor()
    await networkHeading('alternate.example.org').waitFor()
    await openSettingsSection(page, 'Account')
    await page.locator('summary').filter({ hasText: 'Change password' }).click()
    await label('Current password').fill(password)
    await label('New password').fill(password + '2')
    await label('Confirm new password').fill(password + '2')
    await button('Change password').click()
    await shown('Password changed.')
    await button('Close dialog').click()
    fixture.stdin.write(
      ':carol!test@example.org PRIVMSG #radio :Reconnected after password change.\n',
    )
    await shown('Reconnected after password change.')
    await exerciseGallery(page, capture)
    await button('Open networks').click()
    await openSettingsSection(page, 'Account')
    await button('Sign out').click()
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()
    await capture('phone-login')
    assert.deepEqual(errors, [])
  },
)
