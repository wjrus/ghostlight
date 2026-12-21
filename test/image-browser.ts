/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseImages(page: Page, capture: (name: string) => Promise<void>) {
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const preview = page.getByAltText('Image preview')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const draft = await box.inputValue()
  const caption = 'Sunset at the radio station'
  const message = page.locator('.transcript .line.own .body').filter({ hasText: caption })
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
    await preview.waitFor()
    await preview.evaluate((image: HTMLImageElement) => image.decode())
  }

  page.on('request', track)
  try {
    await box.fill(caption)
    await paste()
    await button('Remove image').click()
    await preview.waitFor({ state: 'hidden' })
    assert.equal(await box.inputValue(), caption)
    await paste()
    await capture('image-preview')
    assert.equal(requests.length, 0, 'Pasting and removing images must stay local')
    await button('Send').click()
    const link = message.getByRole('link')
    await link.waitFor()
    assert.deepEqual(
      requests.map((request) => new URL(request.url()).pathname),
      ['/api/upload', '/api/input'],
    )
    assert.equal(requests[1].postDataJSON().target, '#radio')
    const href = await link.getAttribute('href')
    assert.ok(href)
    const url = new URL(href)
    assert.equal(url.origin, new URL(page.url()).origin)
    assert.match(url.pathname, /^\/uploads\/[\w-]{32}\.png$/)
    assert.equal(await message.textContent(), href + ' ' + caption)
    await preview.waitFor({ state: 'hidden' })
    assert.equal(await box.inputValue(), '')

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
  } finally {
    page.off('request', track)
    await box.fill(draft)
  }
}
