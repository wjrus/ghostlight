# Ghostlight contributor guide

Ghostlight is a persistent IRC client. The optional hosted service keeps each public user separate from the private owner. The owner’s networks share one EPIC5 interpreter, with a separate server, window and relay connection for each network. Keep connections and channel presence intact during routine UI work, preference changes and script edits. See [documentation](docs/README.md) for [behavior](docs/using.md), [installation](docs/install.md) and [limits](docs/development.md#limits).

## Start on another computer

Use a full clone of the public repository. Check `git status -sb`, `git branch -vv`, `git remote -v` and `docker context show` before changing anything. A fresh clone uses `origin/main`. Work from its current tip. Some older development checkouts have a private local `main` with a separate history and a `public` branch tracking `origin/main`. Never push or merge private history into the public repository. If those branches exist, port only reviewed changes onto the public tip. Use a public-safe Git identity and inspect the staged diff before committing.

Use Node 24.12+ in the Node 24 line, npm, OpenSSL, Docker with Compose v2 or newer, and local Google Chrome. Install both locked dependency sets from the repository root.

```sh
npm ci --ignore-scripts
npm --prefix client ci --ignore-scripts
```

For an interactive instance use [Run locally](docs/install.md#run-locally) with a local Docker context. The first build downloads and verifies EPIC5, then compiles it. Create the owner in a private terminal or keep the one-use setup file private and delete it after setup. A fresh clone needs no production database, keys or credentials. The automated fixtures use their own temporary account and loopback IRC server.

## Where changes belong

- The [marketing site](site/README.md) is a separate static build. Run `npm run site:build` and `node --test test/site-browser.ts` after changing it or the shared screenshots. The public gateway defaults to chat only. The project website requires the explicit `demo/website.yaml` overlay. Run `scripts/verify-stage` for public IRC changes and `node --test test/hosting-browser.ts test/community-browser.ts` for the owner controls.
- `client/src/components/Workspace.vue` wires together Vue 3, the sidebar, chat and dialogs. `live.ts` handles server-sent events. `chats.ts` keeps drafts in memory with temporary same-tab reload recovery. Preserve selection by network ID and ASCII-folded target.
- `contract.ts` describes the HTTP API. Shared IRC validation lives in `irc-rules.ts`. `server/app.ts` authenticates browser requests and uses `server/session-client.ts` to reach the private IRC service. `server/events.ts` forwards snapshots and deltas to signed-in browsers. `server/database.ts` opens SQLite for authentication and `server/store.ts` owns the schema and network data. Keep new storage backward-compatible. Use bound SQL and the existing encryption helpers for sensitive settings.
- `client/src/preferences.ts` imports old browser choices. `POST /api/preferences` merges individual edits through `server/preferences.ts`. Server choices take precedence during import. Apply the initial snapshot before fetching previews. Network order only changes presentation. Never reconfigure a live IRC session to reorder it.
- The `irc` service starts `server/session-server.ts` on a private Unix socket and owns the network sessions in `server/network.ts`. `server/bridge.ts` connects the transport to the isolated runner over a separate Unix socket. `protocol.ts` defines their messages. `runner/` supervises the processes. Review upstream changes in the [official EPIC5 Git repository](https://git.epicsol.org/epic5.git/). The pinned archive and patch are described in [docs/engine.md](docs/engine.md).
- `themes.ts` validates the shared theme library. Preserve the `?theme=safe` recovery path. Keep external previews behind the authenticated, bounded proxy in `server/`. IRC certificate exceptions apply to one IRC network only.
- The optional [multi-user Stage demo](demo/README.md) uses its own Compose project, engine socket, per-user processes, account database, key volume and TLS-only IRC server (UnrealIRCd, InspIRCd or Ergo). Run `scripts/verify-stage` for guest, account or WEBIRC changes. Keep its private IRC destination and credentials out of the owner's connector.
- Script drafts stay in the editor until saved. Only an explicit load or startup autoload runs saved files. Keep the owner and community engines networkless and their control volumes separate. Member scripting requires the live runner’s sandbox check.
- Keep custom aliases together in `epic/custom.epic`. [Live script loading](docs/scripts.md) covers how to compare saved edits, preserve autoload and load the file once for all networks and channels. An individually staged engine needs its own load. Saving, committing and deploying source do not execute it in existing interpreters. Test sends only against synthetic IRC.
- Preserve upstream notices for EPIC5 and The Lounge. See [client/src/lounge/README.md](client/src/lounge/README.md) before changing adapted code.

## Keep the changelog current

Update [CHANGELOG.md](CHANGELOG.md) in the same commit as each change that affects users, script authors or operators. Add a short entry under **Unreleased**, grouped by **Added**, **Changed**, **Fixed**, **Removed** or **Security** as needed. Describe the effect, including any upgrade steps or reconnects. Combine related work and skip routine internal changes.

Use only public commit links. A new entry can ship without its own commit hash. Fill in missing links from the public history when preparing the next release.

## Verify

Run the relevant focused tests first, then the applicable checks below from the root. TypeScript runs directly under Node. The lint scripts check Prettier formatting. Keep dependency changes scoped to the relevant lockfile.

```sh
npm audit --audit-level=high && npm --prefix client audit --audit-level=high
npm run check && npm run lint && npm test
npm --prefix client run lint && npm --prefix client test && npm --prefix client run build
npm run site:build
node --test test/wizard-config.ts
node --test test/security-browser.ts test/accessibility-browser.ts test/site-browser.ts test/hosting-browser.ts test/community-browser.ts test/network-form-browser.ts
scripts/verify-compose
scripts/verify-deploy
scripts/verify-engine --browser
```

`scripts/verify-compose` checks the source, GHCR, proxy and Unraid configurations using Compose 2.24.4+ and jq. `scripts/verify-deploy` simulates release selection and rollback. `scripts/verify-engine` exercises native EPIC5 and the service in an isolated temporary Compose project. Adding `--browser` builds the client and runs Playwright against that stack. Check the desktop and phone captures under ignored `test-results/` for UI changes. For changes to interaction, colors or layout, use the [manual accessibility checklist](docs/audit.md#manual-accessibility-checks) alongside the automated checks. For sync behavior use separately authenticated browser contexts. For IRC changes assert the actual lines sent and prove live aliases survive metadata updates.

## Releases and privacy

A source push and an application deployment are separate actions. Deploy only with explicit authorization. Get the target SSH alias and HTTPS origin through the operator's private handoff. Keep them, setup links, sessions, real channels, private logs, images, database copies and keys out of Git. Never send test messages to production channels.

Follow [docs/operations.md](docs/operations.md) for the host layout, health checks, backups and rollback. Deploy from a clean checkout of the tested public commit with the previous release commit available locally. Inspect `node scripts/release-plan.ts <deployed-sha> HEAD` before running `scripts/deploy <ssh-alias>`. The deploy script archives HEAD and also checks effective Compose changes on the host.

- Production `frontend` serves assets and previews. Client-only releases should keep `web`, `irc` and `engine` running. Documentation, tests and sample script changes alone require no container replacement.
- `irc` owns the IRC sockets and engine connections. Replacing either `irc` or `engine` interrupts IRC, even if the other container stays up. Call this out before rollout and verify reconnection afterward. Track runtime inputs in `scripts/release-plan.ts` and its tests when changing build boundaries.
- Verify the active release, all four service health checks, public HTTPS, anonymous API rejection and the served browser build. For web or frontend changes confirm unchanged start times of unaffected services and live IRC connections. Keep the pinned images and volumes needed for rollback. Never remove deployment volumes.

## Packaging a public release

After publishing and verifying the release images, [refresh the install wizard](site/README.md#update-the-wizard-release) from that public commit. Keep the previous published snapshot in place until the new images are available. The website is deployed separately.

Push the tested commit to `main` before pushing its new version tag. The tag starts the [GHCR image workflow](docs/images.md) automatically. Wait for it to succeed and verify anonymous pulls of all four images before publishing the GitHub release. Host deployment remains separate. Use [the installation guides](docs/README.md) to keep source, image, cloud and Unraid paths consistent. Keep screenshots synthetic.

Before tagging, compare the public changes since the last tag with **Unreleased** and check for omissions. Move those entries into a dated section linked to the new GitHub release. Leave **Unreleased** at the top and update its comparison link to run from the new tag to `main`. Use the versioned section as the basis for the GitHub release notes.

When a release is requested, align both package versions and lockfiles, update the download links in README.md and docs/install.md, and test the public commit. Generate the standalone asset with `node scripts/release-compose.ts <full-public-sha> > docker-compose.yml` in a temporary output directory outside the source tree. It derives the container restrictions and volumes from the committed `compose.yaml` and pins the remote builds to the same public SHA. Smoke-test the download in an empty directory with a unique Compose project, a free loopback port and synthetic owner credentials. Check setup, restart and sign-in. Publish prereleases with the prerelease flag, attach the verified Compose file and checksum, then confirm the published tag resolves to the tested commit.
