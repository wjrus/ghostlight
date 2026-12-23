# Architecture and development

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

Start with a [local instance](install.md#run-locally) or go directly to [verification](#verify). Use Node 24.12 or newer in the Node 24 line for tests. The browser and IRC fixtures use synthetic accounts. See the [contributor guide](../AGENTS.md) for the repository layout.

## System health and recovery

In the owner workspace, open **Settings → System → System health** or search for **System health** in ⌘/Ctrl K. Check how long each network has been connected, whether the IRC service answers, local database space and file cleanup. **Stream diagnostics** shows how often a connection resumed, how much replay data the web service holds and this tab’s recent rendering delay. Samples measure frame timing in the visible tab. They exclude time in transit from IRC.

Tabs with the same session and client build can share a single connection using a SharedWorker. Browsers without this feature open a connection per tab. The server keeps a short replay window in memory. A dropped connection can resume for up to 30 seconds, within 512 events and 512 KiB per stream. If a gap is too large, the browser refreshes state and history. Replacing the web service clears replay data. Logging out retires the stream.

The transcript keeps a moving window of full rows with placeholders for distant lines. A focused row or selection can stay mounted. Load older pages in a chat search without keeping every earlier result on screen at once.

To recover an external connection, open its network settings and choose **Reconnect this network**. Ghostlight uses the saved settings and leaves other connections and unsent drafts in place. As long as another network uses the same interpreter, temporary aliases survive and autoload files stay loaded. Operators can [stage an individual engine](operations.md#stage-an-individual-engine) for one external network.

## How it works

- The `web` service authenticates browsers, handles uploads and forwards signed-in requests over a private Unix socket. A read-only worker searches SQLite with a bounded, disposable in-memory trigram index. Server-sent events carry snapshots, incremental messages, roster edits and read counts. After a web restart, browsers reconnect and fetch the latest state and history.
- The `irc` service owns the IRC connections, talks to EPIC5 and records messages in SQLite even while `web` is down. It verifies IRC certificates by default and handles optional password and SASL negotiation. Both services run on Node 24.
- `runner/` supervises one EPIC5 process for the owner in a separate, unprivileged container without an external network. Each network opens a separate stream on the private Unix socket for commands, display records and IRC data. The engine has no database, storage key, web credentials or Docker socket.
- The `lab` service runs the same EPIC5 binary with a separate socket, temporary filesystem and process namespace. It has no access to the live engine socket or persistent data. If it is unavailable, draft tests fail closed.
- [The EPIC5 adapter](engine.md) selects the network’s native server and window, then the channel or query, before dispatching input. The browser sees the messages EPIC5 displays after hooks. The relay separately tracks membership, nicks, channel topics and modes, including when scripts suppress display.
- `client/` builds a static application with local fonts and no remote asset dependencies. See [the API contract](../contract.ts) and [runner protocol](../protocol.ts).
- Each network can reconnect with backoff and restore up to 30 joined channels. A part or kick removes the channel from autojoin. Drafts stay in their browser tab. A lost send response triggers a check against the interpreter bridge’s recent acceptances. This cannot prove delivery to other IRC users. The browser never automatically resends an uncertain line.
- [Production deployments](operations.md#updates-without-interrupting-irc) serve browser assets and previews separately. Updating either `frontend` or `web` leaves IRC sockets and EPIC5 running.
- The optional [community project](../demo/README.md) has its own gateway, IRC daemon, live engine and draft lab. The gateway runs the API and IRC session logic for each browser workspace and saves encrypted account snapshots. A managed installation shares a control socket with the private owner for hosting settings and Local IRC. The public project serves chat alone by default. The [project website](../site/README.md) uses a separate build.

## Limits

The private owner can save up to 12 networks, including the optional Local IRC profile. External profiles support public DNS hostnames on the [listed IRC ports](../irc-rules.ts), `#` and `&` channels, and EPIC5-compatible ASCII nicknames up to 30 characters. Direct connections to private addresses are blocked. Plaintext IRC is opt-in and cannot use stored passwords. IRC keys or secrets typed into commands may be visible to scripts. Use the credential fields for account authentication.

Ghostlight manages one headless EPIC5 window per network. Full-screen terminal scripts, keyboard bindings, external DCC, detached jobs, language extensions and direct `/server` connections are outside this build. The private owner can use `/exec` inside the engine container. If EPIC5 crashes, every network using that process loses its connection. Restarting the host, `irc` or `engine` also interrupts IRC. History covers messages received by the running client. It cannot reconstruct messages sent during a network outage.

If history storage stalls, IRC can keep operating. A temporary queue per network holds up to 512 lines or 512 KiB of message fields. Retries preserve the original timestamps. A full buffer drops subsequent lines and reports a gap in the network console after recovery. The buffer cannot survive a process crash.

The script library accepts up to 32 files, 128 KiB each and 1 MiB total. Files written by owner scripts and ad-hoc aliases are temporary. Save durable source in the editor. The owner database retains approximately the last 100,000 displayed lines per network plus older lines in channels with permanent logging enabled. Age limits can shorten ordinary history. New unsolicited senders overflow into the network console at 256 visible chats. Close a chat to hide it. Removing a network deletes its history.

Guests and members use one local IRC network with up to eight rooms and a rolling history of about 1,000 messages. A member’s devices share one connection and interpreter. [Member scripting](engine.md#stage-guests-and-accounts) requires both sandbox checks to pass and blocks `/exec`, filesystem writes and new sockets. Guests use a limited set of commands. See [member access](../demo/README.md#member-access) for sharing, preview and notification limits.

## Verify

The [quality workflow](../.github/workflows/quality.yml) runs on pull requests and pushes to `main`. It has read-only repository access and runs deployment simulations locally. Both lint commands check formatting. Type checks, tests and browser checks run separately. See the [audit and manual accessibility checklist](audit.md) for the paths to exercise before a release.

```sh
npm ci --ignore-scripts
npm --prefix client ci --ignore-scripts
npm audit --audit-level=high && npm --prefix client audit --audit-level=high
npm run check && npm run lint && npm test
npm --prefix client run lint && npm --prefix client test && npm --prefix client run build
npm run site:build
node --test test/security-browser.ts test/accessibility-browser.ts test/site-browser.ts test/hosting-browser.ts test/community-browser.ts test/network-form-browser.ts
scripts/verify-compose
scripts/verify-deploy
scripts/verify-engine --browser
scripts/verify-stage
```

Chrome is the default for browser tests and is required for the virtual passkey and native IRC scenarios. For additional coverage after building the client and site, use the Playwright versions pinned in the root lockfile. The first command downloads the two test browsers.

```sh
node_modules/.bin/playwright-core install firefox webkit
GHOSTLIGHT_TEST_BROWSER=firefox node --test test/accessibility-browser.ts test/site-browser.ts
GHOSTLIGHT_TEST_BROWSER=webkit node --test test/accessibility-browser.ts test/site-browser.ts
```

The tests need OpenSSL. The Compose checks need Docker Compose 2.24.4+ and jq. Use a local Docker context and Chrome for the integration suites. No test joins a public IRC network.

- `scripts/verify-engine --browser` builds the native binary and exercises it against a synthetic loopback TLS IRC server. It verifies that web replacement preserves the IRC connection, a live alias, sign-in and messages received during the restart. Chrome also checks setup, certificate review, scripts, chat, uploads, previews, search, synchronization, mobile layout and account changes. Omit `--browser` to run just the native and service tests.
- `scripts/verify-stage` exercises guest and member sessions against UnrealIRCd, InspIRCd and Ergo, then checks server links, managed switching and the optional website. Use `scripts/verify-stage ergo` to test just the standalone Ergo setup. The member tests need a Linux Docker kernel with [sandbox support](engine.md#stage-guests-and-accounts).
