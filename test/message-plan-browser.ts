import assert from 'node:assert/strict'
import type { Page, Request } from 'playwright-core'

export async function exerciseMessagePlan(page: Page, capture: (name: string) => Promise<void>) {
  const box = page.getByLabel('Compose as Alice', { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const review = page.getByRole('dialog', { name: 'Review message' })
  const sent: string[] = []
  function observe(request: Request) {
    if (new URL(request.url()).pathname === '/api/input') sent.push(request.postDataJSON().text)
  }
  page.on('request', observe)
  try {
    await box.fill('first')
    await box.press('Shift+Enter')
    await box.pressSequentially('second')
    assert.equal(await box.inputValue(), 'first\nsecond')
    await box.press('Enter')
    await button('Combine into one line').click()
    assert.equal(await box.inputValue(), 'first second')
    await box.fill('first\n/quit')
    await box.press('Enter')
    await review.waitFor()
    assert.equal(await review.getByRole('button', { name: /^Send/ }).count(), 0)
    await button('Edit').click()
    await box.fill('example\npassword=fixture')
    await box.press('Enter')
    await review.getByRole('alert').waitFor()
    assert.equal(await review.getByText('Create paste').count(), 0)
    await button('Edit').click()
    await button('Settings').click()
    await page.getByLabel('Send delay', { exact: true }).selectOption('3')
    await button('Close dialog').click()
    await box.fill('keep this draft')
    await box.press('Enter')
    await button('Cancel send').waitFor()
    await capture('send-delay')
    await button('Cancel send').click()
    assert.equal(await box.inputValue(), 'keep this draft')
    await button('Settings').click()
    await page.getByLabel('Send delay', { exact: true }).selectOption('0')
    await button('Close dialog').click()
    assert.deepEqual(sent, [])
    await box.fill('first line\nsecond line')
    await box.press('Enter')
    await button('Send 2 lines').click()
    await page
      .getByRole('log', { name: '#radio' })
      .getByText('second line', { exact: true })
      .waitFor()
    assert.deepEqual(sent, ['first line', 'second line'])
    await box.clear()
  } finally {
    page.off('request', observe)
  }
}
