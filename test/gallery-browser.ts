/// <reference lib="dom" />

import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseGallery(page: Page, capture: (name: string) => Promise<void>) {
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const lifetime = page.getByRole('combobox', { name: 'Image link lifetime' })
  // The upload management test just expired an image in the other
  // channel. Use a fresh conversation for reload and new uploads.
  await button('Open networks').click()
  await page
    .getByRole('navigation', { name: 'IRC networks' })
    .getByTitle('bob', { exact: true })
    .click()
  await page.getByRole('log', { name: 'bob' }).waitFor()
  const requests: Request[] = []
  function track(request: Request) {
    if (request.method() === 'POST' && /\/api\/(upload|input)$/.test(request.url()))
      requests.push(request)
  }
  page.on('request', track)
  try {
    const original = await box.inputValue()
    await box.fill('First replace image')
    await box.evaluate(async (entry: HTMLTextAreaElement) => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 500
      const ctx = canvas.getContext('2d')!
      const clipboardData = new DataTransfer()
      for (const color of ['#166948', '#543877']) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 800, 500)
        ctx.fillStyle = 'white'
        ctx.font = 'bold 42px sans-serif'
        ctx.fillText('Studio report', 85, 110)
        ctx.fillText('Sample text', 285, 270)
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
        if (!blob) throw new Error('Missing image')
        clipboardData.items.add(new File([blob], 'sample.png', { type: 'image/png' }))
      }
      entry.setSelectionRange(6, 14)
      entry.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
      )
    })
    await button('Image 1 of 2').click()
    assert.equal(await box.inputValue(), 'First image')
    await box.press('Home')
    await box.pressSequentially('My ')
    await button('Image 2 of 2').click()
    await box.fill('Second image')
    await lifetime.selectOption('24')
    await button('Move image earlier').click()
    await button('Edit image').click()
    const editor = page.getByRole('dialog', { name: 'Edit image' })
    const canvas = editor.locator('canvas')
    await button('Redact').click()
    assert.ok(
      await editor.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    async function draw(left: number, top: number, right: number, bottom: number) {
      const bounds = await canvas.boundingBox()
      assert.ok(bounds)
      const { x, y, width, height } = bounds
      await page.mouse.move(x + left * width, y + top * height)
      await page.mouse.down()
      await page.mouse.move(x + right * width, y + bottom * height, { steps: 5 })
      await page.mouse.up()
    }
    // A pair of taps must produce the same redaction as dragging. The final
    // pixel check below verifies the edited upload, not just the preview.
    const bounds = (await canvas.boundingBox())!
    const tap = (x: number, y: number) =>
      canvas.click({ position: { x: x * bounds.width, y: y * bounds.height } })
    await tap(0.3, 0.4)
    assert.ok(await button('Apply edits').isDisabled())
    await button('Clear').click()
    assert.ok(await button('Undo').isDisabled())
    await tap(0.3, 0.4)
    await tap(0.75, 0.65)
    assert.ok(await button('Apply edits').isEnabled())
    await button('Draw').click()
    await draw(0.18, 0.76, 0.42, 0.84)
    await button('Undo').click()
    await button('Arrow').click()
    await draw(0.24, 0.78, 0.36, 0.61)
    await button('Crop').click()
    await draw(0.05, 0.05, 0.95, 0.95)
    await capture('edit-image-phone')
    await editor.getByRole('button', { name: 'Cancel' }).click()
    const discard = page.getByRole('dialog', { name: 'Discard edits?' })
    await discard.waitFor()
    await page.keyboard.press('Escape')
    await discard.waitFor({ state: 'detached' })
    assert.ok(await editor.isVisible())
    await button('Apply edits').click()
    await editor.waitFor({ state: 'hidden' })
    await capture('image-group-phone')
    await page.reload()
    await button('Image 2 of 2').click()
    assert.equal(await box.inputValue(), 'My First image')
    assert.equal(await lifetime.inputValue(), '720')
    await button('Image 1 of 2').click()
    assert.equal(await box.inputValue(), 'Second image')
    assert.equal(await lifetime.inputValue(), '24')
    assert.equal(requests.length, 0)
    await button('Send 2 images').click()
    await button('Remove image').waitFor({ state: 'hidden' })
    assert.deepEqual(
      requests.map((req) => new URL(req.url()).pathname),
      ['/api/upload', '/api/input', '/api/upload', '/api/input'],
    )
    assert.equal(requests[0].headers()['x-ghostlight-lifetime'], '24')
    assert.equal(requests[2].headers()['x-ghostlight-lifetime'], '720')
    assert.match(requests[1].postDataJSON().text, / Second image$/)
    assert.match(requests[3].postDataJSON().text, /^My First https?:\/\/\S+ image$/)
    const pixels = await page.evaluate(async (url) => {
      const blob = await (await fetch(url)).blob()
      const bitmap = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const { width, height } = canvas
      return { width, height, center: [...ctx.getImageData(width / 2, height / 2, 1, 1).data] }
    }, requests[1].postDataJSON().text.split(' ')[0])
    assert.ok(
      pixels.width < 800 && pixels.width > 650 && pixels.height < 500 && pixels.height > 400,
    )
    assert.deepEqual(pixels.center, [0, 0, 0, 255], 'redaction replaces the actual uploaded pixels')
    await box.fill(original)
  } finally {
    page.off('request', track)
  }
}
