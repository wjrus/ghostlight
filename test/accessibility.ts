/// <reference lib="dom" />

import assert from 'node:assert/strict'
import axe from 'axe-core'
import { chromium, firefox, webkit, type Page } from 'playwright-core'

export function launchBrowser() {
  switch (process.env.GHOSTLIGHT_TEST_BROWSER) {
    case 'firefox':
      return firefox.launch()
    case 'webkit':
      return webkit.launch()
    case 'chrome':
    case undefined:
      return chromium.launch({ channel: 'chrome' })
    default:
      throw new Error('Choose chrome, firefox or webkit for the browser checks.')
  }
}

// Run inside a disposable browser page without changing the application's CSP.
// Report rule IDs and selectors only, never form contents or page HTML.
export async function checkAccessibility(page: Page, state = 'Page') {
  if (!(await page.evaluate(() => typeof axe !== 'undefined'))) await page.evaluate(axe.source)
  const failures = await page.evaluate(async () => {
    await document.fonts.ready
    // A partially transitioned palette is not the settled foreground and background.
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished),
    )
    const result = await axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    })
    return result.violations.flatMap(({ id, nodes }) =>
      nodes.map(({ target, failureSummary }) => [id, target.join(' '), failureSummary].join(' ')),
    )
  })
  assert.equal(failures.length, 0, state + '\n' + failures.join('\n'))
}
