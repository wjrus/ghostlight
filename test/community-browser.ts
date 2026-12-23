import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import type { Page } from 'playwright-core'
import type { Session } from '../contract.ts'
import { checkAccessibility } from './accessibility.ts'
import { browserFixture } from './browser-fixture.ts'
import { network } from './fixture.ts'

// Use real HTTP routing so the worker's EventSource takes the same path as
// the page. Only the public, signed-out session and failed login are stubs.
async function community(t: TestContext) {
  const { browser, origin, setup, password } = await browserFixture(t, (store) => {
    store.saveNetwork('private', { ...network, name: 'Private fixture' })
  })
  const setupContext = await browser.newContext()
  const response = await setupContext.request.post(origin + '/api/setup', {
    headers: { Origin: origin },
    data: { code: setup, password },
  })
  assert.equal(response.status(), 200)
  await setupContext.close()

  const stage: NonNullable<Session['stage']> = {
    ownerLogin: true,
    networkId: 'stage',
    enabled: true,
    signup: true,
    localOnly: true,
  }
  const session: Session = { authenticated: false, needsSetup: false, stage }
  const upstream = new URL(origin)
  const calls: string[] = []
  const proxy = createServer()
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const site = 'http://localhost:' + (proxy.address() as AddressInfo).port
  proxy.on('request', (req, res) => {
    const url = new URL(req.url ?? '/', site)
    const path = url.pathname
    if (path.startsWith('/api/') || path.startsWith('/owner/api/')) calls.push(path)
    if (path.startsWith('/api/')) {
      req.resume()
      const state = path === '/api/session' && req.method === 'GET'
      res.writeHead(state ? 200 : 401, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify(state ? session : { error: 'Public sign-in rejected.' }))
      return
    }
    const headers = { ...req.headers, host: upstream.host }
    if (headers.origin === site) headers.origin = origin
    const target =
      path === '/owner' || path === '/chat' ? '/' : path.replace(/^\/owner\/api\//, '/api/')
    const outgoing = request(
      upstream,
      { method: req.method, headers, path: target + url.search },
      (incoming) => {
        res.writeHead(incoming.statusCode ?? 502, incoming.headers)
        incoming.pipe(res)
      },
    )
    res.on('close', () => outgoing.destroy())
    outgoing.on('error', () => res.destroy())
    req.pipe(outgoing)
  })
  t.after(() => {
    proxy.close()
    proxy.closeAllConnections()
  })
  return { browser, site, stage, calls, password }
}

async function capture(page: Page, name: string) {
  await checkAccessibility(page, name)
  mkdirSync('test-results', { recursive: true })
  await page.screenshot({ path: 'test-results/community-' + name + '.png' })
}

const signin = (page: Page) => page.getByRole('dialog', { name: 'Sign in', exact: true })
const link = (page: Page, name: string) => signin(page).getByRole('link', { name, exact: true })
const submit = (page: Page) => signin(page).getByRole('button', { name: 'Sign in', exact: true })

test('A community can welcome visitors into its own named channel without rendering HTML', async (t) => {
  const { browser, site, stage } = await community(t)
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  stage.serverIdentity = {
    networkName: 'RadioClub',
    channel: '#radio',
    welcome: 'Welcome to the studio. <img src=x>',
  }
  await page.goto(site + '/chat')
  await page.getByRole('heading', { name: /#radio/ }).waitFor()
  await page.getByText('RadioClub IRC', { exact: true }).waitFor()
  await page.getByText(stage.serverIdentity.welcome, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Join #radio', exact: true }).waitFor()
  assert.equal(await page.locator('img[src=x]').count(), 0)
  assert.equal(await page.getByText(/#stage/).count(), 0)
  assert.equal(await page.title(), 'RadioClub · IRC')
  await capture(page, 'welcome')
  await page.setViewportSize({ width: 320, height: 640 })
  stage.serverIdentity = {
    networkName: 'M'.repeat(32),
    channel: '#' + 'W'.repeat(49),
    welcome: 'A'.repeat(240),
  }
  await page.reload()
  await page
    .getByRole('button', { name: 'Join ' + stage.serverIdentity.channel, exact: true })
    .waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await capture(page, 'welcome-phone')
})

test('The public workspace selects its welcome channel without overriding saved navigation', async (t) => {
  // Use real chat snapshots and label this isolated fixture as a public workspace.
  const { browser, origin, setup, password } = await browserFixture(t, (store) => {
    store.saveNetwork('stage', { ...network, channels: ['#other', '#Radio'] })
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const response = await page.request.post(origin + '/api/setup', {
    headers: { Origin: origin },
    data: { code: setup, password },
  })
  assert.equal(response.status(), 200)
  const session: Session = {
    authenticated: true,
    needsSetup: false,
    stage: {
      networkId: 'stage',
      enabled: true,
      localOnly: true,
      signup: true,
      identity: 'test-workspace',
      serverIdentity: { networkName: 'RadioClub', channel: '#radio', welcome: '' },
    },
  }
  // The first interaction refreshes the session. Returning the fixture's
  // private owner identity here would sign the public workspace out.
  await page.route('**/api/{session,activity}', (route) => route.fulfill({ json: session }))
  await page.goto(origin)
  await page.getByRole('log', { name: '#Radio', exact: true }).waitFor()
  const [activity] = await Promise.all([
    page.waitForResponse('**/api/activity'),
    page
      .getByRole('navigation')
      .getByTitle(/^#other/)
      .click(),
  ])
  assert.equal(activity.request().headers()['x-ghostlight-identity'], session.stage?.identity)
  const other = page.getByRole('log', { name: '#other', exact: true })
  await other.waitFor()
  await page.reload()
  await other.waitFor()
})

test('Community entrances show website links only when the public gateway hosts the website', async (t) => {
  const { browser, site, stage } = await community(t)
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true })
  page.setDefaultTimeout(6000)
  const marketing = page.locator('a[href^="/#"], a[href="/"], a[href^="https://"], footer')
  const join = page.getByRole('button', { name: 'Join #stage' })
  await page.goto(site)
  await join.waitFor()
  assert.equal(await marketing.count(), 0)
  await capture(page, 'chat-only-phone')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  stage.friends = true
  await page.reload()
  await page.getByText(/other servers on the linked IRC network/).waitFor()
  await page.getByRole('button', { name: '/whois' }).tap()
  await page.getByText(/Look up a nickname/).waitFor()
  await page.getByRole('button', { name: 'Sign in', exact: true }).tap()
  await signin(page)
    .getByText(/operators can see your IP address/)
    .waitFor()
  await link(page, 'Server owner').tap()
  await page.getByLabel('Owner password', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await marketing.count(), 0)
  stage.enabled = false
  await page.getByRole('link', { name: 'Public chat', exact: true }).tap()
  await page.getByRole('heading', { name: /Stage is/ }).waitFor()
  assert.equal(await marketing.count(), 0)

  stage.website = true
  await page.reload()
  await page.getByRole('link', { name: 'Back to Ghostlight' }).waitFor()
  stage.enabled = true
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('link', { name: 'Check again' }).click()
  await join.waitFor()
  for (const [name, href] of [
    ['Tour', '/#tour'],
    ['Features', '/#features'],
    ['Learn more', '/#questions'],
    ['Guides', '/guides.html'],
    ['Install Ghostlight', '/guides.html#install'],
  ]) {
    assert.equal(await page.getByRole('link', { name, exact: true }).getAttribute('href'), href)
  }
  await capture(page, 'with-website')
  await page.close()
})

test('Shared sign-in routes public and owner credentials, settings and live streams separately', async (t) => {
  const { browser, site, stage, calls, password } = await community(t)
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  context.setDefaultTimeout(6000)
  const page = await context.newPage()
  const account = page.getByLabel('Account name', { exact: true })
  const ownerPassword = page.getByLabel('Owner password', { exact: true })
  const workspace = page.getByRole('button', { name: 'Edit Private fixture' })
  await page.goto(site + '/chat?signin=1')
  await account.waitFor()
  assert.equal(await link(page, 'Public account').getAttribute('aria-current'), 'page')
  assert.equal(await link(page, 'Server owner').getAttribute('href'), '/owner')
  await capture(page, 'public')
  await signin(page).getByRole('button', { name: 'Sign up' }).click()
  const signup = page.getByRole('dialog', { name: 'Sign up' })
  await signup.getByRole('checkbox').waitFor()
  assert.equal(await signup.getByRole('link', { name: 'Server owner' }).count(), 0)
  await signup.getByRole('button', { name: 'Sign in' }).click()
  await account.fill('PublicUser')
  await signin(page).getByLabel('Password', { exact: true }).fill('public fixture password')
  await submit(page).click()
  await signin(page).getByText('Public sign-in rejected.').waitFor()
  assert.deepEqual(calls, ['/api/session', '/api/login'])

  await link(page, 'Server owner').click()
  await ownerPassword.waitFor()
  assert.equal(page.url(), site + '/owner')
  assert.equal(await account.count(), 0)
  assert.equal(await ownerPassword.inputValue(), '')
  assert.equal(await link(page, 'Server owner').getAttribute('aria-current'), 'page')
  await capture(page, 'owner')
  await link(page, 'Public account').click()
  await account.waitFor()
  assert.equal(page.url(), site + '/chat?signin=1')
  assert.equal(await ownerPassword.count(), 0)
  await link(page, 'Server owner').click()
  await ownerPassword.fill(password)
  const login = page.waitForResponse(site + '/owner/api/login')
  await submit(page).click()
  assert.ok((await login).ok())
  await workspace.waitFor()
  assert.ok(calls.includes('/owner/api/events'))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const seconds = page.getByRole('checkbox', { name: 'Show seconds in timestamps' })
  const before = await seconds.isChecked()
  const saved = page.waitForResponse(site + '/owner/api/preferences')
  await seconds.setChecked(!before)
  assert.ok((await saved).ok())
  await page.keyboard.press('Escape')
  await page.reload()
  await workspace.waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  assert.equal(await seconds.isChecked(), !before)
  await page.keyboard.press('Escape')

  // Even in this signed-in browser, the public URL starts in the public
  // signup form. It cannot reuse the private session or its workspace.
  const visitor = await context.newPage()
  await visitor.goto(site + '/chat?signup=1')
  await visitor.getByRole('dialog', { name: 'Sign up' }).waitFor()
  assert.equal(await visitor.locator('.workspace').count(), 0)
  await visitor.close()
  assert.deepEqual(
    calls.filter((path) => path.startsWith('/api/')),
    ['/api/session', '/api/login', '/api/session', '/api/session'],
  )
  await context.close()

  const phone = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true })
  phone.setDefaultTimeout(6000)
  await phone.goto(site + '/chat?signin=1')
  await link(phone, 'Public account').waitFor()
  await capture(phone, 'public-phone')

  // A closed public server must still let the owner sign in and reopen it.
  stage.enabled = stage.signup = false
  await phone.reload()
  await signin(phone)
    .getByText(/Public IRC is closed/)
    .waitFor()
  assert.equal(await signin(phone).getByRole('textbox').count(), 0)
  await capture(phone, 'closed-phone')
  await link(phone, 'Server owner').tap()
  const secret = phone.getByLabel('Owner password', { exact: true })
  await secret.waitFor()
  await capture(phone, 'owner-phone')
  await secret.fill(password)
  await submit(phone).tap()
  await phone.getByRole('button', { name: 'Open networks' }).waitFor()
  assert.equal(calls.filter((path) => path === '/owner/api/login').length, 2)
  await phone.close()
})
