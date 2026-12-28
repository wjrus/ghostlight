# Security, maintainability and accessibility review

Reviewed 22 December 2026, starting at [a1f817f](https://github.com/wjrus/ghostlight/commit/a1f817f71e7f1fb865544c5f3bd5be53a7bdef7a). The review covered the public source, locked npm packages, deployment scripts, client, standalone pages and marketing site. Tests used synthetic owners, local storage and an isolated IRC network. No production service, credentials or user history were inspected.

**Release assessment.** The fixes below have regression tests. Manual accessibility verification remains open. A clean scan alone cannot establish [WCAG 2.2 AA conformance](https://www.w3.org/TR/WCAG22/#conformance-reqs) for complete pages and processes. See [W3C guidance on testing tools](https://www.w3.org/WAI/test-evaluate/tools/).

## Security and reliability findings

Priority reflects the consequence for a single-owner installation and the conditions needed to trigger it.

| Priority | Finding and consequence | Change and regression test |
| --- | --- | --- |
| High | A failure to record sign-out could leave a working session on a shared device. | Revoke the session and clear the cookie before best-effort logging. [Sign-out test](../test/security.test.ts) forces a failed audit insert and retries the old session. |
| High | Starting a restored database without its web key could silently create a different identity, leaving personal content unreadable. | Stop before creating a replacement if notes, saved searches or watches exist. Avoid logging key contents on parse failure. [Recovery tests](../test/push.test.ts) cover all three tables, old key derivation and subscription-only recovery. |
| Medium | A canceled public download could retain an open file until garbage collection, putting pressure on the web service's descriptor limit. | Scope the handle to the request and check for disconnects after opening. The [HTTP test](../test/http.test.ts) cancels during open and checks that the descriptor closes. |
| Medium | Uncommitted or concurrent edits could make deployment helpers disagree with the archived tree. | Require a clean checkout and extract both helpers from the archive's commit. A [local SSH simulation](../test/deploy.test.ts) changes the working files in flight. |

## Boundaries to preserve

- **Owner access.** Review [HTTP policy](../server/http-site.ts), [authentication](../server/auth.ts) and [routing](../server/app.ts) together when adding endpoints. Keep origin checks, request limits, session expiry and revocation in the test matrix. Test password fallback and passkey removal with disposable credentials.
- **Community access.** The original assessment covered a single owner. When changing the [gateway](../demo/gateway.ts), verify the guest and member permissions separately, including [multi-device revocation](../test/stage-integration.ts), [file quotas](../test/stage-sharing.test.ts), [preview isolation](../test/member-previews.test.ts) and the [member script sandbox](engine.md#stage-guests-and-accounts).
- **Data recovery.** Back up the database and both matching keys, including on HTTP. A well-formed key from a different installation can pass startup validation. Verify a restore in isolation before reconnecting. If only push subscriptions remain and the key is lost, re-enable notifications. Chat history and uploads are readable to the host operator. See [data and credentials](operations.md#data-and-credentials).
- **Untrusted content.** Anyone with an unexpired upload or paste URL can read it. Keep these URLs out of logs. Retain the [preview proxy's address, redirect and response limits](../server/preview-fetch.ts), authenticated preview routes and [per-network IRC transport checks](../server/transport.ts). Review any change that adds an outbound request or a new file type.
- **Script execution.** Only the private owner can load code in the owner interpreter. Treat community scripts as untrusted. Keep the owner and community engines networkless and their control volumes separate. Recheck socket isolation and preservation of live connections when changing runtime inputs.
- **Supply chain.** Both npm audits reported zero known advisories during review. This covers the locked npm dependency trees. Base images, native dependencies, EPIC5 and host configuration still need separate review on upgrades. This exercise did not assess a deployed host or certify the upstream interpreter.

## Code quality and change control

The highest maintenance cost is in [Workspace.vue](../client/src/components/Workspace.vue) for focus, navigation and dialogs, [Transcript.vue](../client/src/components/Transcript.vue) for scrollback, live updates and selection, and [app.ts](../server/app.ts) for route dispatch and resource ownership. When changing these areas, add a behavior test first. Move one responsibility at a time, keeping the existing network and folded-target identity, keyboard position, request authorization and cleanup behavior under test.

This review consolidated the web identity read, shared the disposable browser fixture, removed duplicate indexed color tables and put IRC color resolution in [one tested function](../client/src/message-colors.ts). Stable emoji data is an eagerly loaded, independently cached asset so an open tab does not have to request a previous build later.

Run [verification](development.md#verify) before merging. The [read-only workflow](../.github/workflows/quality.yml) checks pushes to main and pull requests. It audits both lockfiles at the high severity threshold, runs type and formatting checks, exercises isolated services and deployment simulations, and runs Chrome tests. No release or deployment is part of this workflow.

## WCAG 2.2 AA coverage

The scope includes the supplied presets, both System outcomes, bundled GoldenEye, the theme editor, setup, authentication, the workspace, shared paste pages and the marketing site. Color combinations made by users in their own themes are outside this assessment. Keep the [safe theme recovery path](using.md#make-a-theme) available.

| Area | Evidence and fixes |
| --- | --- |
| Text and controls (1.4.1, 1.4.3, 1.4.11) | Underlined links, distinct control boundaries, clearer focus and higher contrast for secondary text. [Palette tests](../client/test/message-colors.test.mjs) check text and state colors, all 99 × 99 indexed IRC pairs per supplied palette, and samples of RGB and reverse video. Display adjustments preserve stored messages. |
| Reflow and spacing (1.4.10, 1.4.12) | [Browser checks](../test/accessibility-browser.ts) exercise desktop and 320 CSS pixels with increased line, letter, word and paragraph spacing. Fixes include the setup file, theme editor, settings and script editor. [Site checks](../test/site-browser.ts) include enlarged text and a no-script fallback. |
| Keyboard and focus (2.1.1, 2.1.2, 2.4.1, 2.4.3, 2.4.7) | Skip controls, focus return, Escape then Tab to leave completion, keyboard-accessible navigation and site tabs. [Composer](../test/composer-browser.ts) and [phone](../test/mobile-browser.ts) checks exercise actual focus. |
| Input (2.5.3, 2.5.7, 2.5.8) | Visible names match accessible labels on corrected controls. Numeric [panel widths](../test/layouts-browser.ts), [two-point image edits](../test/gallery-browser.ts) and a chart value list provide alternatives to dragging or dense targets. |
| Forms and announcements (1.3.1, 3.3.2, 4.1.2, 4.1.3) | Associated network warnings, device confirmations, draft labels, status messages and chart controls. The [passkey flow](../test/security-browser.ts) uses a virtual authenticator. |

The standalone accessibility and site suites passed in Chrome, Playwright Firefox and Playwright WebKit on macOS. The virtual passkey and live IRC scenarios use Chrome. [axe-core](../test/accessibility.ts) runs its WCAG A and AA rules through 2.2 against the page states in the tests, including captures from the [live local IRC scenario](../test/browser.ts). Violations fail the run. Incomplete results, actual speech output, content meaning and unvisited states still need human evaluation.

## Manual accessibility checks

These checks are pending. Record browser, OS, assistive technology, build, theme, steps and outcome for each pass. Use synthetic data. Follow each task through confirmation, error recovery and return to the previous view.

1. With VoiceOver and Safari, then NVDA with Firefox or Chrome, complete setup, sign-in, password and passkey recovery, connection, search, chat, image sharing and sign-out. Check names, reading order, errors and status announcements. Confirm password-manager use and paste work without a memory or transcription test.
2. Use only the keyboard through the sidebar, dialogs, editor, gallery and split view. Verify focus stays visible and unobscured by sticky controls or overlays, moves predictably on close and can always leave a widget. Check Escape, Tab, Shift+Tab and shortcut conflicts.
3. Read live messages at the bottom, then scroll back, search and switch networks. Check that updates do not steal focus, reread history or interrupt review. Verify that muted, disconnected and unread states are understandable without color.
4. Try 200% text resizing and 400% browser zoom from 1280 CSS pixels, increased spacing, high contrast and reduced motion. Check gradients, hover, focus, validation and disabled states in each supplied theme. Verify controls and text remain available without two-dimensional scrolling except where essential.
5. On a physical phone, test portrait and landscape with the keyboard open, screen reader gestures, one-finger controls and alternatives to swiping or dragging. Check labels and meaningful alternatives for screenshots, media, charts and edited images. Review the website tour, copy fallback and image viewer.

Resolve failures and review the remaining applicable A and AA criteria across complete processes before making a conformance claim.
