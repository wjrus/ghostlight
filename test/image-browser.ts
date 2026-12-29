/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Locator, Page, Request, Route } from 'playwright-core'
import { openSettingsSection } from './settings.ts'

async function decoded(image: Locator) {
  await image.waitFor()
  return image.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    return el.currentSrc
  })
}

async function checkInlineAlignment(page: Page, row: Locator) {
  const desktop = page.viewportSize()!
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const aligned = async () => {
    const nick = await row.locator('.author').boundingBox()
    const frame = await row.locator('.inline-image').boundingBox()
    assert.ok(nick && frame && Math.abs(nick.x - frame.x) < 1, 'Preview starts under the nickname')
    assert.ok(await row.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }

  await button('Themes').click()
  await button('Phosphor').click()
  await page.locator('.workspace[data-layout="inline"][data-time="true"]').waitFor()
  await aligned()
  await page.setViewportSize({ width: 320, height: 640 })
  await aligned()
  await page.setViewportSize(desktop)
  await button('Layout').click()
  await page.getByLabel('Show timestamps', { exact: true }).uncheck()
  await row.locator('time').waitFor({ state: 'hidden' })
  await aligned()
  await button('Cancel').click()
}

async function checkImageRetry(page: Page, row: Locator) {
  const endpoint = new URL('/api/preview', page.url()).href
  const url = await row.locator('.formatted a').getAttribute('href')
  const button = (name: string) => row.getByRole('button', { name })
  const tall = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 30
    canvas.height = 384
    return canvas.toDataURL().split(',')[1]
  })
  let attempts = 0
  const respond = (route: Route) => {
    if (route.request().postDataJSON().url !== url) return route.fallback()
    return route.fulfill({
      contentType: 'image/png',
      body: ++attempts === 1 ? Buffer.from('invalid') : Buffer.from(tall, 'base64'),
    })
  }
  await page.route(endpoint, respond)
  try {
    await button('Hide image preview').click()
    await button('Show image preview').click()
    await button('Retry image preview').click()
    await decoded(row.getByAltText('Shared image'))
    await button('View full image').waitFor()
    assert.equal(attempts, 2)
    const frame = await row.locator('.inline-image').evaluate((node) => ({
      height: node.clientHeight,
      overflow: node.scrollWidth - node.clientWidth,
    }))
    assert.ok(frame.height <= 226)
    assert.equal(frame.overflow, 0)
  } finally {
    await page.unroute(endpoint, respond)
  }
}

async function incomingImage(
  page: Page,
  receive: (line: string) => void,
  url: string,
  status: number,
) {
  const endpoint = new URL('/api/preview', page.url()).href
  const response = page.waitForResponse(
    (reply) =>
      reply.url() === endpoint &&
      reply.request().method() === 'POST' &&
      reply.request().postDataJSON().url === url,
  )
  receive(':bob!test@example.org PRIVMSG #radio :' + url)
  const row = page.locator('.transcript .line').filter({ hasText: url })
  const link = row.locator('.formatted').getByRole('link', { name: url, exact: true })
  const [reply] = await Promise.all([response, link.scrollIntoViewIfNeeded()])
  assert.equal(reply.status(), status)
  assert.equal(await link.getAttribute('href'), url)
  return row
}

export async function exerciseImages(
  page: Page,
  capture: (name: string) => Promise<void>,
  receive: (line: string) => void,
) {
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const preview = page.getByAltText('Image preview')
  const lifetime = page.getByRole('combobox', { name: 'Image link lifetime' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const draft = await box.inputValue()
  const caption = 'Sunset at the radio station'
  const own = page.locator('.transcript .line.own').filter({ hasText: caption })
  const message = own.locator('.formatted')
  const requests: Request[] = []
  const track = (request: Request) => {
    if (request.method() === 'POST' && /\/api\/(upload|input)$/.test(request.url()))
      requests.push(request)
  }

  async function paste() {
    const handled = await box.evaluate(async (entry) => {
      const canvas = document.createElement('canvas')
      canvas.width = 160
      canvas.height = 90
      const ctx = canvas.getContext('2d')!
      const sky = ctx.createLinearGradient(0, 0, 0, 65)
      sky.addColorStop(0, '#51398e')
      sky.addColorStop(1, '#fe8b67')
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, 160, 90)
      ctx.fillStyle = '#ffdf91'
      ctx.arc(100, 52, 24, 0, 2 * Math.PI)
      ctx.fill()
      ctx.fillStyle = '#173954'
      ctx.fillRect(0, 62, 160, 28)
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!png) throw new Error('Canvas did not produce a PNG')
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([png], 'sunset.png', { type: png.type }))
      return !entry.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
      )
    })
    assert.ok(handled)
    await decoded(preview)
  }

  page.on('request', track)
  try {
    await box.fill(caption)
    await paste()
    assert.equal(await lifetime.inputValue(), '720')
    await lifetime.selectOption('168')
    await button('Remove image').click()
    await preview.waitFor({ state: 'hidden' })
    assert.equal(await box.inputValue(), caption)
    await box.press('End')
    await paste()
    // Later caret moves and a reload must not move the link to the front.
    await box.press('Home')
    assert.equal(await lifetime.inputValue(), '720')
    await lifetime.selectOption('1')
    await capture('image-preview')
    assert.equal(requests.length, 0, 'Pasting and removing images must stay local')
    await page.reload()
    await decoded(preview)
    assert.equal(await lifetime.inputValue(), '1')
    assert.equal(await box.inputValue(), caption)
    assert.equal(requests.length, 0, 'Restoring an image must not upload or send it')
    await button('Send').click()
    const link = message.getByRole('link')
    await link.waitFor()
    assert.deepEqual(
      requests.map((request) => new URL(request.url()).pathname),
      ['/api/upload', '/api/input'],
    )
    assert.equal(requests[1].postDataJSON().target, '#radio')
    assert.equal(requests[0].headers()['x-ghostlight-lifetime'], '1')
    const href = await link.getAttribute('href')
    assert.ok(href)
    const url = new URL(href)
    assert.equal(url.origin, new URL(page.url()).origin)
    assert.match(url.pathname, /^\/uploads\/[\w-]{32}\.png$/)
    assert.equal(requests[1].postDataJSON().text, caption + ' ' + href)
    assert.equal(await message.textContent(), caption + ' ' + href)
    await preview.waitFor({ state: 'hidden' })
    assert.equal(await box.inputValue(), '')

    const shared = own.getByAltText('Shared image')
    assert.equal(await decoded(shared), href)
    await capture('image-sent')
    await button('View full image').click()
    const dialog = page.getByRole('dialog', { name: 'Image viewer' })
    assert.equal(await decoded(dialog.getByAltText('Full-size image')), href)
    await capture('image-viewer')
    await button('Close dialog').click()
    await dialog.waitFor({ state: 'hidden' })
    await button('Hide image preview').click()
    await shared.waitFor({ state: 'hidden' })
    assert.equal(await link.getAttribute('href'), href)
    await button('Show image preview').click()
    assert.equal(await decoded(shared), href)

    // Node fetch has no access to the signed-in browser's cookies.
    const head = await fetch(url, { method: 'HEAD', redirect: 'error' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(head.headers.get('cache-control'), 'no-store')
    assert.equal(head.headers.get('set-cookie'), null)
    assert.match(head.headers.get('content-security-policy') ?? '', /sandbox/)
    assert.equal((await fetch(new URL('/uploads/', url))).status, 404)
    const image = await fetch(url, { redirect: 'error' })
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('content-type'), 'image/png')
    const bytes = Buffer.from(await image.arrayBuffer())
    assert.equal(Number(head.headers.get('content-length')), bytes.length)
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [160, 90])
    const viewer = await page.context().browser()!.newPage()
    try {
      await viewer.goto(href)
      assert.equal(
        await viewer.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth),
        160,
      )
    } finally {
      await viewer.close()
    }

    const viewport = page.viewportSize()
    assert.ok(viewport)
    const pictures = 'https://pictures.example.org/'
    let direct = 0
    await page.route(pictures + '**', (route) => {
      direct++
      return route.abort()
    })
    try {
      const remote = await incomingImage(page, receive, pictures + 'sunset.png?variant=small', 200)
      const photo = remote.getByAltText('Shared image')
      assert.match(await decoded(photo), /^blob:/)
      const blocked = await incomingImage(page, receive, pictures + 'unavailable.png', 204)
      await blocked.locator('.inline-image').waitFor({ state: 'detached' })
      assert.equal(await blocked.locator('.body img, .body button').count(), 0)
      await capture('inline-images')
      await checkInlineAlignment(page, remote)
      await checkImageRetry(page, remote)

      const external = page.getByRole('checkbox', { name: 'Preview external images and videos' })
      await openSettingsSection(page, 'Previews')
      await external.uncheck()
      await button('Close dialog').click()
      await photo.waitFor({ state: 'hidden' })
      assert.ok(await remote.locator('.formatted a').isVisible())
      assert.ok(await shared.isVisible())
      await openSettingsSection(page, 'Previews')
      await external.check()
      await button('Close dialog').click()
      assert.match(await decoded(photo), /^blob:/)

      await page.setViewportSize({ width: 390, height: 844 })
      await photo.scrollIntoViewIfNeeded()
      await capture('inline-images-phone')
      const bounds = await photo.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
      assert.ok(await page.getByRole('log').evaluate((el) => el.scrollWidth <= el.clientWidth))
      assert.equal(direct, 0, 'The browser must not fetch third-party images directly')
    } finally {
      await page.setViewportSize(viewport)
      await page.unroute(pictures + '**')
    }
  } finally {
    page.off('request', track)
    await box.fill(draft)
  }
}
