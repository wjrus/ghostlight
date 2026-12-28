/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright-core'
import { wizardRelease } from '../scripts/wizard-release.ts'
import { renderCompose, type WizardRelease } from '../site/wizard-compose.ts'
import { checkAccessibility, launchBrowser } from './accessibility.ts'

const site = new URL('../site/dist/', import.meta.url)
const origin = 'https://ghostlight.test'
const install = origin + '/install.html'

async function checkLayout(page: Page, step: string) {
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await checkAccessibility(page, `Wizard ${step} at ${width}px`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), step)
    // Keep the offscreen, fixed skip link outside the full-page capture.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: `test-results/wizard-${step}-${width}.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 849, height: 844 })
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), step)
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'))
  await page.setViewportSize({ width: 1440, height: 844 })
}

async function checkError(page: Page, id: string) {
  assert.ok(await page.locator('#' + id + ':focus[aria-invalid=true]').isVisible())
  const error = page.locator('#' + id + '-error.error')
  assert.ok(await error.isVisible())
  assert.ok((await error.innerText()).trim())
}

async function wizard(t: TestContext) {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const assets = new Set(readdirSync(site).map((file) => '/' + file))
  const errors: string[] = []
  t.after(() => assert.deepEqual(errors, []))
  mkdirSync('test-results', { recursive: true })
  return async function open(javaScriptEnabled: boolean, fixture?: string) {
    const page = await browser.newPage({ javaScriptEnabled, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        request.method() !== 'GET' ||
        url.origin !== origin ||
        url.search ||
        !assets.has(url.pathname) ||
        ['fetch', 'xhr', 'ping'].includes(request.resourceType())
      ) {
        errors.push('Unexpected ' + request.resourceType() + ' request')
        return route.abort()
      }
      return route.fulfill({
        ...(fixture && url.pathname === '/wizard.js'
          ? { body: fixture, contentType: 'text/javascript' }
          : { path: fileURLToPath(new URL(url.pathname.slice(1), site)) }),
        headers: {
          'Content-Security-Policy':
            "default-src 'self'; base-uri 'none'; form-action 'self'; script-src 'self'",
        },
      })
    })
    // Never touch the operator's clipboard. Deny the second copy to exercise manual selection.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value: string) {
            if (document.body.dataset.copied) throw Error('Permission denied')
            document.body.dataset.copied = value
          },
        },
      })
    })
    await page.goto(install + (fixture ? '#upgrade' : ''))
    return page
  }
}

test('personal install choices stay in the browser and produce a usable Compose download', async (t) => {
  const open = await wizard(t)
  const manual = await open(false)
  assert.ok(await manual.locator('#wizard').isHidden())
  assert.ok(await manual.getByRole('link', { name: 'use prebuilt images manually' }).isVisible())
  assert.equal(
    await manual.locator('#fallback a').last().getAttribute('href'),
    '/guides.html#install',
  )
  await manual.close()

  const page = await open(true)
  const next = page.getByRole('button', { name: 'Continue to access' })
  const generate = page.getByRole('button', { name: 'Create Compose file' })
  const edit = page.getByRole('button', { name: 'Edit choices' })
  const yaml = page.locator('#preview textarea')
  const instructions = page.locator('#instructions')
  async function reset() {
    await page.getByRole('button', { name: 'Start over' }).click()
    await page.locator('#host-title:focus').waitFor()
    assert.ok(await page.getByRole('radio', { name: /This computer/ }).isChecked())
    assert.equal(await page.locator('#summary-host').innerText(), 'This computer')
    assert.equal(await page.locator('#port').inputValue(), '8787')
    assert.equal(await yaml.inputValue(), '')
  }
  assert.ok(await page.locator('#fallback').isHidden())
  await checkLayout(page, 'host')
  await next.press('Enter')
  assert.ok(await page.locator('#access-title:focus').isVisible())
  await page.locator('#port').fill('65536')
  await generate.press('Enter')
  await checkError(page, 'port')
  await page.locator('#port').fill('8787')
  await page.keyboard.press('Enter')
  assert.ok(await page.locator('#ready-title:focus').isVisible())
  const local = await yaml.inputValue()
  assert.match(local, /"127\.0\.0\.1:8787:8080"/)
  assert.doesNotMatch(local, /type: bind|build:/)
  assert.match(
    await instructions.innerText(),
    /docker compose exec web node server\/owner\.ts --create/,
  )
  const downloading = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download compose.yaml' }).press('Enter')
  const download = await downloading
  assert.equal(download.suggestedFilename(), 'compose.yaml')
  assert.ok(download.url().startsWith('blob:' + origin))
  assert.equal(readFileSync(await download.path(), 'utf8'), local)
  const command = instructions.locator('.command').first()
  await command.getByRole('button', { name: 'Copy' }).click()
  assert.equal(
    await page.locator('body').getAttribute('data-copied'),
    'docker compose up -d --wait',
  )
  await command.getByRole('button').click()
  assert.equal(await page.evaluate(() => getSelection()?.toString()), 'docker compose up -d --wait')
  await page.evaluate(() => document.body.removeAttribute('data-copied'))
  await page.locator('#copy').click()
  assert.equal(await page.locator('body').getAttribute('data-copied'), local)
  await page.locator('#copy').click()
  assert.ok(await yaml.isVisible())
  assert.ok(
    await yaml.evaluate(
      (el: HTMLTextAreaElement) =>
        el === document.activeElement &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length,
    ),
  )

  await edit.click()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('radio', { name: /This computer/ }).press('ArrowRight')
  assert.ok(await page.getByRole('radio', { name: /Server or NAS/ }).isChecked())
  await next.click()
  await page.locator('#port').fill('8877')
  await generate.click()
  assert.match(await yaml.inputValue(), /"127\.0\.0\.1:8877:8080"/)
  assert.match(await instructions.innerText(), /ssh .*8877:127\.0\.0\.1:8877/)

  await reset()
  await page.getByRole('radio', { name: /Stack manager/ }).check()
  await next.click()
  await generate.click()
  assert.match(await instructions.innerText(), /node server\/owner\.ts --create/)
  assert.doesNotMatch(await instructions.innerText(), /docker compose exec/)

  await reset()
  await page.getByRole('radio', { name: /Unraid/ }).check()
  await page.locator('#project').fill('radio-club')
  for (const folder of [
    '/mnt/user/appdata/radio',
    '/mnt/disk1/appdata/radio',
    "/mnt/cache/appdata/ra'dio",
  ]) {
    await page.locator('#appdata').fill(folder)
    await next.click()
    await checkError(page, 'appdata')
  }
  await page.locator('#appdata').fill('/mnt/cache/appdata/radio')
  await next.click()
  await page.getByRole('radio', { name: /Reverse proxy/ }).check()
  await page.locator('#route').selectOption('lan')
  await page.locator('#origin').fill('https://Chat.example.org:443/')
  await page.locator('#lanIp').fill('0.0.0.0')
  await generate.click()
  await checkError(page, 'lanIp')
  await page.locator('#lanIp').fill('192.168.1.20')
  await checkLayout(page, 'access')
  await generate.click()
  const lan = await yaml.inputValue()
  assert.match(lan, /^name: "radio-club"$/m)
  assert.ok(lan.includes('source: "/mnt/cache/appdata/radio/data"'))
  assert.ok(lan.includes('ORIGIN: "https://chat.example.org"'))
  assert.ok(lan.includes('"192.168.1.20:8787:8080"'))
  const prep = await instructions.locator('code').first().innerText()
  assert.match(prep, /^mountpoint -q '\/mnt\/cache' &&/)
  assert.ok(prep.includes("mkdir -m 0700 '/mnt/cache/appdata/radio' &&"))
  assert.ok(prep.includes("'/mnt/cache/appdata/radio/keys'"))
  assert.ok((await instructions.innerText()).includes('192.168.1.20'))
  assert.match(await instructions.innerText(), /forward TCP 443 from your gateway to the proxy/)
  await checkLayout(page, 'install')

  await edit.click()
  await page.locator('#route').selectOption('docker')
  await page.locator('#network').fill('radio-edge')
  await generate.click()
  assert.ok((await yaml.inputValue()).includes('name: "radio-edge"'))
  assert.doesNotMatch(await yaml.inputValue(), /ports:|192\.168\.1\.20/)
  await edit.click()
  await page.getByRole('radio', { name: /Cloudflare Tunnel/ }).check()
  await page.locator('#tokenFile').fill('/home/alice/.ghostlight-tunnel/token')
  await generate.click()
  assert.ok((await yaml.inputValue()).includes('/home/alice/.ghostlight-tunnel/token'))
  assert.doesNotMatch(await yaml.inputValue(), /ports:|radio-edge/)
  await reset()
  assert.equal(await page.locator('#summary-storage').innerText(), 'Docker volumes')
  assert.equal(await page.locator('#tokenFile').inputValue(), '')
  assert.equal(page.url(), install)
  assert.deepEqual(
    await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]),
    [0, 0, ''],
  )
  await page.getByRole('link', { name: 'Upgrade', exact: true }).press('Enter')
  await page.locator('#import-title:focus').waitFor()
  await checkLayout(page, 'check')
  const check = page.getByRole('button', { name: 'Check for updates' })
  await check.click()
  await page.locator('#import-error:focus').waitFor()
  const picker = page.locator('#current-file')
  const upload = (text: string) =>
    picker.setInputFiles({
      name: 'compose.yaml',
      mimeType: 'application/yaml',
      buffer: Buffer.from(text),
    })
  await upload('x'.repeat(65537))
  await check.click()
  assert.match(await page.locator('#import-error').innerText(), /64 KiB/)
  await upload(lan + '# synthetic-private-value\n')
  await check.click()
  await page.locator('#import-error:focus').waitFor()
  assert.match(await page.locator('#import-error').innerText(), /unmodified/)
  assert.doesNotMatch(await page.locator('body').innerText(), /synthetic-private-value/)
  assert.equal(await page.locator('#download').getAttribute('href'), null)
  await upload(lan)
  await check.press('Enter')
  await page.getByRole('heading', { name: 'Your file is up to date.' }).waitFor()
  assert.equal(await picker.inputValue(), '')
  assert.equal(await page.locator('#summary-project').innerText(), 'radio-club')
  assert.equal(await page.locator('#summary-address').innerText(), 'https://chat.example.org')
  assert.equal(await page.locator('#summary-access').innerText(), 'LAN proxy · 192.168.1.20:8787')
  assert.equal(await page.locator('#summary-storage').innerText(), '/mnt/cache/appdata/radio')
  assert.ok(await page.locator('#output').isHidden())
  assert.equal(await page.locator('#download').getAttribute('href'), null)
  await checkLayout(page, 'current')
  await page.getByRole('button', { name: 'Check another file' }).click()
  assert.ok(await page.locator('#import-title:focus').isVisible())
  await page.goBack()
  await page.locator('#host-title:focus').waitFor()
  assert.equal(page.url(), install)
  assert.ok(await page.locator('#import').isHidden())
  assert.equal(await page.locator('#summary-project').innerText(), 'ghostlight-selfhost')
})

test('a new release upgrades saved YAML in place without repeating owner setup', async (t) => {
  const open = await wizard(t)
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const { previous = [], ...current }: WizardRelease & { previous?: WizardRelease[] } = JSON.parse(
    read('site/wizard-release.json'),
  )
  const history = [current, ...previous]
  const beta = history.find((item) => item.version === '0.1.0-beta.10')
  assert.ok(beta)
  // Simulate the next publication without distributing any unpublished images.
  const next = {
    ...wizardRelease(read('compose.yaml'), '1.2.3', 'a'.repeat(40)),
    cloudflare: read('docs/compose.cloudflare.yaml'),
    caddyfile: read('docs/Caddyfile.cloudflare'),
  }
  const module = read('site/dist/wizard.js')
    .replace(/^export const release = .*$/m, () => 'export const release = ' + JSON.stringify(next))
    .replace(
      /^export const previous = .*$/m,
      () => 'export const previous = ' + JSON.stringify(history),
    )
  const page = await open(true, module)
  const options = {
    project: 'radio-club',
    access: 'lan' as const,
    lanIp: '192.168.1.20',
    origin: 'https://chat.example.org',
    port: '9876',
    appdata: '/mnt/cache/appdata/radio',
    network: '',
    tokenFile: '',
  }
  const source = renderCompose(beta, options)
  const updated = renderCompose(next, options)
  await page
    .locator('#current-file')
    .setInputFiles({ name: 'invalid.yml', mimeType: 'text/plain', buffer: Buffer.from('invalid') })
  await page.locator('#paste summary').press('Enter')
  await page.locator('#current-yaml').fill(source.trimEnd())
  assert.equal(await page.locator('#current-file').inputValue(), '')
  await page.getByRole('button', { name: 'Check for updates' }).press('Enter')
  await page.getByRole('heading', { name: 'Your upgrade is ready.' }).waitFor()
  assert.equal(await page.locator('#current-yaml').inputValue(), '')
  assert.equal(await page.locator('#preview textarea').inputValue(), updated)
  const instructions = page.locator('#instructions')
  assert.deepEqual(await instructions.locator('code').allTextContents(), [
    'docker compose ps',
    'docker compose rm --stop --force lab',
    'docker compose pull && docker compose up -d --wait',
  ])
  assert.doesNotMatch(await instructions.innerText(), /--create|--remove-orphans|down -v/)
  await checkLayout(page, 'upgrade')
  const download = page.waitForEvent('download')
  await page.locator('#download').click()
  assert.equal(readFileSync(await (await download).path(), 'utf8'), updated)
  await page.locator('#manager').selectOption('stack')
  assert.match(await instructions.innerText(), /existing stack named radio-club/)
  assert.doesNotMatch(await instructions.innerText(), /docker compose|--create/)
  await page.locator('#copy').click()
  assert.equal(await page.locator('body').getAttribute('data-copied'), updated)
  await page.getByRole('link', { name: 'New install' }).click()
  await page.locator('#host-title:focus').waitFor()
  assert.equal(await page.locator('#download').getAttribute('href'), null)
  assert.equal(await page.locator('#preview textarea').inputValue(), '')
  assert.equal(await page.locator('#summary-address').textContent(), '')
  assert.deepEqual(
    await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]),
    [0, 0, ''],
  )
  assert.equal(page.url(), install + '#new')
})
