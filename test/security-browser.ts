import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { chromium, type Page } from 'playwright-core'
import { createWeb } from '../server/app.ts'
import { startSessions } from '../server/session-server.ts'
import { Store } from '../server/store.ts'

// Build the client first. Use Chrome's disposable virtual authenticator on
// localhost, with no real account, network configuration or hardware prompt.
test(
  'passkey enrollment, login, device revocation, passkey removal and password fallback',
  { timeout: 60000 },
  async (t) => {
    const directory = mkdtempSync('/tmp/epic-security-')
    const store = new Store(':memory:', randomBytes(32))
    const socket = directory + '/irc.sock'
    const setup = randomBytes(32).toString('base64url')
    const password = randomBytes(18).toString('hex')
    store.sql.run`UPDATE owner SET setup_hash=${createHash('sha256').update(setup).digest('hex')}`
    const sessions = await startSessions(store, socket)
    const reserve = createServer()
    reserve.listen(0, '127.0.0.1')
    await once(reserve, 'listening')
    const port = (reserve.address() as AddressInfo).port
    await new Promise<void>((resolve) => reserve.close(() => resolve()))
    const origin = 'http://localhost:' + port
    const app = createWeb(store, { origin, sessionSocket: socket, publicDir: 'client/dist' })
    app.server.listen(port, '127.0.0.1')
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    t.after(async () => {
      await browser.close()
      await app.stop()
      await sessions.stop()
      store.close()
      rmSync(directory, { recursive: true, force: true })
    })
    const page = await browser.newPage({ viewport: { width: 1260, height: 820 } })
    const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
    const security = async (p: Page) => {
      await button(p, 'Settings').click()
      await button(p, 'Account security').click()
      await button(p, 'Refresh security details').waitFor()
    }
    const confirm = async (p: Page) => {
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
    const help = page.getByText('Setting up your own server?')
    await help.click()
    await page.getByText('docker compose exec web node server/owner.ts --create').waitFor()
    await page.goto(origin + '/#setup=' + setup)
    await help.waitFor({ state: 'detached' })
    await page.getByLabel('New password', { exact: true }).fill(password)
    await page.getByLabel('Confirm password', { exact: true }).fill(password)
    await button(page, 'Create password').click()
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
    await button(page, 'Settings').click()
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
    await button(page, 'Revoke').click()
    await confirm(page)
    await other.getByLabel('Password', { exact: true }).waitFor()
    await passwordLogin(other)
    await security(other)
    await button(other, 'Remove').click()
    await confirm(other)
    await page.getByLabel('Password', { exact: true }).waitFor()
    assert.equal(store.sql.get`SELECT count(*) AS n FROM passkeys`?.n, 0)
    await passwordLogin(page)
    assert.deepEqual(errors, [])
  },
)
