import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import type { Page, Locator } from 'playwright-core'
import { legacyNamespace } from '../compat.ts'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { network } from './fixture.ts'
import { openSettingsSection } from './settings.ts'
import './chat-settings-browser.ts'

test('a new owner restores a downloaded backup from first run and stays offline', async (t) => {
  const source = await browserFixture(t, (store) => {
    store.saveNetwork('original', network)
    store.saveScript({ name: 'welcome.epic', content: 'alias hi { echo hello }', autoload: true })
  })
  const target = await browserFixture(t)
  const phrase = randomBytes(20).toString('hex')
  async function start({ browser, origin, setup, password }: typeof source) {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(origin + '/#setup=' + setup)
    await page.getByLabel('New password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Create password' }).click()
    return page
  }

  const original = await start(source)
  await openSettingsSection(original, 'System')
  await original.getByRole('button', { name: 'Backup and restore' }).click()
  await original.getByLabel('Current account password').fill(source.password)
  await original.getByLabel('Backup passphrase', { exact: true }).fill(phrase)
  await original.getByLabel('Repeat backup passphrase').fill(phrase)
  const pending = original.waitForEvent('download')
  await original.getByRole('button', { name: 'Download backup' }).click()
  const download = await pending
  const bytes = await buffer(await download.createReadStream())
  await download.delete()
  assert.equal(bytes.subarray(0, 11).toString(), 'GHOSTLIGHT1')
  assert.ok(!bytes.includes(network.host))

  const fresh = await start(target)
  await fresh.setViewportSize({ width: 390, height: 844 })
  const restore = fresh.getByRole('button', { name: 'Restore a backup', exact: true })
  await restore.click()
  await fresh.getByLabel('Encrypted backup').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/octet-stream',
    buffer: bytes,
  })
  await checkAccessibility(fresh, 'First-run restore on a phone')
  const password = fresh.getByLabel('Current account password')
  const passphrase = fresh.getByLabel('Backup passphrase')
  const confirm = fresh.getByLabel('Type RESTORE to confirm')
  const submit = fresh.getByRole('button', { name: 'Restore backup' })
  // The new owner authorizes the restore. A failed attempt keeps the file for retry.
  await password.fill(source.password)
  await passphrase.fill(phrase)
  assert.ok(await submit.isDisabled())
  await confirm.fill('RESTORE')
  await submit.click()
  const alert = fresh.getByRole('alert').filter({ hasText: 'Incorrect password' })
  await alert.waitFor()
  assert.ok(await alert.evaluate((el) => el.getBoundingClientRect().top >= 0))
  assert.equal(target.store.networks().length, 0)
  await password.fill(target.password)
  await passphrase.fill(phrase)
  await confirm.fill('RESTORE')
  await submit.click()
  await fresh
    .getByText('Backup restored. Review your networks and scripts before connecting.')
    .waitFor()
  await fresh.getByRole('button', { name: 'Done' }).click()
  const offline = fresh.getByText('Disconnected from ' + network.name, { exact: true })
  await offline.waitFor()
  assert.equal(await restore.count(), 0)
  const [restored] = target.store.networks()
  assert.equal(restored.config.host, network.host)
  assert.equal(restored.config.autoConnect, false)
  assert.equal(target.store.script('welcome.epic').autoload, false)
  await fresh.reload()
  await offline.waitFor()
})

// Build the client first. Use Chrome's disposable virtual authenticator on
// localhost, with no real account, network configuration or hardware prompt.
test(
  'passkey enrollment, login, device revocation, passkey removal and password fallback',
  { timeout: 60000 },
  async (t) => {
    const { origin, browser, setup, password, store } = await browserFixture(t)
    const page = await browser.newPage({ viewport: { width: 1260, height: 820 } })
    const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
    const security = async (p: Page) => {
      await openSettingsSection(p, 'Account')
      await button(p, 'Account security').click()
      await button(p, 'Refresh security details').waitFor()
    }
    const description = (locator: Locator) =>
      locator.evaluate((el) => {
        const id = el.getAttribute('aria-describedby')
        return id ? (document.getElementById(id)?.textContent ?? '') : ''
      })
    const confirm = async (p: Page) => {
      assert.ok(await description(p.getByLabel('Current password', { exact: true })))
      await p.getByLabel('Current password', { exact: true }).fill(password)
      await button(p, 'Confirm').click()
    }
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.name))
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
    await page.goto(origin)
    await page.getByRole('heading', { name: 'Set up Ghostlight' }).waitFor()
    assert.equal(await page.title(), 'Ghostlight · IRC')
    assert.equal(await page.locator('.wordmark').textContent(), 'Ghostlight')
    const manifest = await (await page.request.get(origin + '/manifest.webmanifest')).json()
    assert.equal(manifest.name, 'Ghostlight')
    assert.equal(manifest.short_name, 'Ghostlight')
    for (const [path, type] of [
      ['/stage.webp', 'image/webp'],
      ['/ghostlight.svg', 'image/svg+xml'],
      ...manifest.icons.map(({ src }: { src: string }) => [src, 'image/png']),
    ]) {
      const image = await page.request.get(origin + path)
      assert.equal(image.status(), 200)
      assert.equal(image.headers()['content-type'], type)
    }
    // The notification worker may already have opened an empty database
    // before the first signed-in tab can import this device's preferences.
    await page.evaluate(async (prior) => {
      for (const name of [prior, 'ghostlight']) {
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open(name + '-alerts', 1)
          req.onupgradeneeded = () => {
            const settings = req.result.createObjectStore('settings')
            if (name === prior) settings.put({ tone: 'drop' }, 'options')
          }
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            req.result.close()
            resolve()
          }
        })
      }
    }, legacyNamespace)
    const command = page.getByText('docker compose exec web node server/owner.ts --create')
    await command.waitFor()
    assert.equal(await page.locator('input').count(), 0)
    const waiting = await browser.newPage()
    const wrongAddress = await waiting.goto(origin.replace('localhost', '127.0.0.1'))
    assert.equal(wrongAddress?.status(), 403)
    await waiting.getByRole('link', { name: 'Open ' + origin }).click()
    assert.equal(waiting.url(), origin + '/')
    // Keep this temporary tab's copy action off the system clipboard.
    await waiting.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value: string) {
            if (document.body.dataset.copied) throw Error('Permission denied')
            document.body.dataset.copied = value
          },
        },
      })
    })
    await button(waiting, 'Copy command').click()
    await waiting.getByRole('status').filter({ hasText: 'Command copied' }).waitFor()
    assert.equal(
      await waiting.evaluate(() => document.body.dataset.copied),
      await command.innerText(),
    )
    await button(waiting, 'Copy command').click()
    await waiting.getByRole('status').filter({ hasText: 'copy it manually' }).waitFor()
    await button(waiting, 'Check again').click()
    await waiting.getByRole('status').filter({ hasText: 'Still waiting' }).waitFor()
    await page.goto(origin + '/#setup=' + setup)
    await command.waitFor({ state: 'detached' })
    assert.equal(page.url(), origin + '/')
    await page.getByLabel('New password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password', { exact: true }).fill(password)
    await button(page, 'Create password').click()
    await openSettingsSection(page, 'Notifications')
    await button(waiting, 'Check again').click()
    await waiting.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.ok(
      await waiting
        .getByLabel('Password', { exact: true })
        .evaluate((el) => el === document.activeElement),
    )
    await waiting.close()
    await page.getByText('Sounds and quiet hours', { exact: true }).click()
    await t.waitFor(async () =>
      assert.equal(await page.getByLabel('Alert sound').inputValue(), 'drop'),
    )
    await button(page, 'Close dialog').click()
    await security(page)
    await button(page, 'Add passkey').click()
    await confirm(page)
    await page.getByText('Passkey added.', { exact: true }).waitFor()
    const credentials = await cdp.send('WebAuthn.getCredentials', { authenticatorId })
    assert.equal(credentials.credentials.length, 1)
    assert.equal(credentials.credentials[0].rpId, 'localhost')
    await page.getByLabel('Idle timeout').selectOption('5')
    await button(page, 'Apply').click()
    await confirm(page)
    await page.getByText('Security settings updated.', { exact: true }).waitFor()
    await button(page, 'Close dialog').click()
    await openSettingsSection(page, 'Account')
    await button(page, 'Sign out').click()
    await button(page, 'Sign in with a passkey').click()
    await security(page)
    await page.getByText('In use', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Idle timeout').inputValue(), '5')
    mkdirSync('test-results', { recursive: true })
    await page.screenshot({ path: 'test-results/account-security.png' })
    await page.setViewportSize({ width: 390, height: 790 })
    await page.screenshot({ path: 'test-results/account-security-phone.png' })
    const dialog = page.getByRole('dialog')
    assert.equal(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth), false)
    await page.setViewportSize({ width: 1260, height: 820 })
    const other = await browser.newPage()
    const passwordLogin = async (p: Page) => {
      await p.getByLabel('Password', { exact: true }).fill(password)
      await button(p, 'Sign in').click()
      await button(p, 'Settings').waitFor()
    }
    await other.goto(origin)
    await passwordLogin(other)
    await button(page, 'Refresh security details').click()
    await button(page, 'Revoke').waitFor()
    assert.match(await description(button(page, 'Revoke')), /Signed in/)
    await button(page, 'Revoke').click()
    await confirm(page)
    await other.getByLabel('Password', { exact: true }).waitFor()
    await passwordLogin(other)
    await security(other)
    await button(other, 'Remove').waitFor()
    assert.match(await description(button(other, 'Remove')), /Added/)
    await button(other, 'Remove').click()
    await confirm(other)
    await page.getByLabel('Password', { exact: true }).waitFor()
    assert.equal(store.sql.get`SELECT count(*) AS n FROM passkeys`?.n, 0)
    await passwordLogin(page)
    assert.deepEqual(errors, [])
  },
)
