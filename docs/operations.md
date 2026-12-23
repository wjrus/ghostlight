# Running Ghostlight

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

This guide covers the five-service managed deployment with nginx and Certbot on a Linux host. For a standard four-service installation use the [Compose guide](install.md). Both setups share the same [backup requirements](#data-and-credentials). Use an unprivileged deployment account with Docker access. Treat membership in the Docker group as privileged.

## Provision

1. Create `/srv/ghostlight` owned by the deployment account with mode 0700. In that directory create a private `app.env` with the exact public origin, no trailing slash, and two unused loopback ports.

   ```dotenv
   ORIGIN=https://irc.example.org
   WEB_PORT=8787
   FRONTEND_PORT=8788
   ```

2. Point the DNS records at the host. Adapt [the nginx example](../deploy/nginx.conf.example) to the hostname and port. Use a dedicated certificate webroot. Its parent directories must be searchable by the nginx worker. Install just the HTTP server block for initial issuance and verify a test file under `/.well-known/acme-challenge/` before requesting a certificate. Validate nginx configuration before each reload.

   ```sh
   sudo certbot certonly --webroot -w /var/www/irc.example.org/verify \
     --cert-name irc.example.org -d irc.example.org --deploy-hook 'systemctl reload nginx'
   ```

3. From a clean, verified local Git checkout with Node 24.12+, inspect `node scripts/release-plan.ts none HEAD`. For an update replace `none` with the full deployed commit ID, which must be available locally. Run `scripts/deploy deploy@example.org` to send a Git archive of the current commit, build the required images on the destination, start Compose project `ghostlight` and wait for health checks. The script updates `/srv/ghostlight/current` only after success. A failed health check attempts to restore affected services to their prior images.
4. Install the complete HTTPS virtual host, test nginx and reload. Keep both Docker ports bound to loopback. The reverse proxy must preserve Host, replace X-Real-IP and stream `/api/events` without buffering. Allow 8 MiB request bodies for image uploads and turn off request buffering. Keep access logs off to avoid recording chat searches or private links. Check the certificate renewal timer.
5. On a fresh installation, create the owner in a private interactive terminal on the host. Enter the same password of at least 12 characters twice. Sign in at your configured origin, or at `/owner` on a hostname shared with public chat.

   ```sh
   cd /srv/ghostlight &&
     docker compose --env-file app.env --env-file current/.release -f current/compose.yaml \
       exec web node server/owner.ts --create
   ```

   If the owner has a dedicated hostname, you can instead generate a [private setup file](install.md#create-a-private-setup-file). Use the same directory and Compose arguments as above on the host. Save the file locally, open it once and delete it after activation.

## Add community hosting

`scripts/deploy` updates the five private services only. Build the [managed public project](../demo/README.md#start-a-server-from-your-settings) separately from the same source revision. It serves chat by default. The [project website](../site/README.md) requires a separate overlay.

1. Set `HOSTING=1` in `/srv/ghostlight/app.env`. On an existing deployment, use the [Compose function below](#health-and-rollback) and run `ghostlight_compose up --no-build --detach --wait --no-deps irc web frontend`. This reconnects the owner's IRC networks. The deploy script compares both releases using the same `app.env`, so editing that file alone may leave running containers unchanged.
2. In the public project, set `HOSTING_VOLUME=ghostlight_hosting` (adjust for the actual owner project name) and `STAGE_PORT=8789`. The private frontend already occupies port 8788. For [one shared domain](../demo/README.md#one-domain-for-everyone), set the gateway's exact HTTPS `ORIGIN`, `OWNER_SIGN_IN=1` and [trusted proxy address](../demo/README.md#addresses-tls-and-proxy-setup).
3. Adapt the [community nginx example](../deploy/nginx-community.conf.example) using the routes below. Keep its cookie maps, body limits and streaming settings. Use exact locations for the three owner preview paths and strip `/owner` in the `proxy_pass` destination so the cookie map sees the original path. Preserve query strings.

| Public path | Loopback service | Upstream path |
| --- | --- | --- |
| `/owner`, `/chat`, `/chat/`, `/chat.html` | `frontend` on 8788 | `/` |
| `/assets/`, `/build.txt`, `/notifications.js` | `frontend` on 8788 | Unchanged |
| `/owner/api/preview`, `/owner/api/link-preview`, `/owner/api/link-thumbnail` | `frontend` on 8788 | Corresponding `/api/…` |
| Other `/owner/api/` paths | `web` on 8787 | Corresponding `/api/…` |
| `/uploads/` | `web` on 8787 | Unchanged |
| Other `/owner/` paths | Return 404 | — |
| `/api/` including member previews, `/shared/` and remaining paths | `gateway` on 8789 | Unchanged |

Run `nginx -t` before reloading. Only `/api/session` should return a `stage` object. Check that `/owner/api/session` responds and both state endpoints return 401 while signed out. A shared domain's `/healthz` checks the gateway. Check the five private services separately.

Keep the same public project name and overlays across upgrades. Replacing the gateway ends public browser sessions and interrupts community IRC. Back up the [account and key volumes](../demo/README.md#storage-and-upgrades) and any [Friends volumes](../demo/friends.md#manage-friends-in-settings) separately from the owner backup.

## Upgrading to Ghostlight

If you already run Ghostlight, skip to [routine updates](#updates-without-interrupting-irc). For installations that predate the rename, **expect all networks to reconnect on this upgrade**. The release moves the engine socket to `/run/ghostlight/engine.sock` and replaces both `engine` and `irc`. Finish drafts and [back up the database, uploads and keys](#data-and-credentials) with the instructions for the version still running.

1. Make the existing deployment directory accessible at `/srv/ghostlight`, for example with a symlink. Confirm that `app.env`, `current`, `current/.release` and `releases/` there belong to the running installation. An empty directory would start a new deployment.
2. Keep the existing project and volumes. The deploy script reads the project name from `current/.release` or the previous Compose file, then records it in the new release alongside the `GHOSTLIGHT_*_RELEASE` image pins. Leave old pins and images available for rollback.
3. After the normal deployment, [verify all services](#health-and-rollback), reload each browser and sign in if prompted. Confirm your existing networks and history are present. Skip owner setup.

## Updates without interrupting IRC

The `irc` service links each network to the owner’s shared EPIC5 process in the sandboxed `engine`. It handles TLS and registration and records incoming messages while the web API is offline. Replacing either `irc` or `engine` interrupts IRC. This includes releases that change their shared runtime code, storage or configuration.

**The first upgrade to shared EPIC5 reconnects all networks.** Before upgrading, [review autoload scripts](scripts.md#update-aliases-without-disconnecting) for commands that assume a particular network or run on every connection. Move per-connection work into `CONNECT` hooks and check which server triggered each action. Keep existing volumes and keys. After updating, reload browser tabs and verify the connections, channels and aliases on each network.

The first connection starts EPIC5 and runs autoload once. Reconnecting one network keeps the process and temporary definitions alive if another network remains attached. Disconnecting the last one stops the process. A crash interrupts every network using that process. Check connection times and reconnect counts in **System health** after recovery.

The `lab` service starts its own runner with external networking disabled. Only the isolated `ghostlight_lab` control volume is shared with `irc`, which mounts it read-only at `/run/lab`. Keep this volume separate from `ghostlight_control`. The socket needs no backup. Both runners use the same image build target with independent release pins. Verify the lab's health before updating the live engine. Its health check opens the local socket without starting an EPIC5 process.

The `web` service handles sign-in, uploads and browser event streams. It forwards authenticated commands over a private Unix socket and never automatically retries a send. It has no EPIC5 control socket or IRC storage key. It owns a separate web push identity and a read-only search worker. A browser can reconnect to a replacement web service with its existing session. The `frontend` service serves assets and previews and checks browser sessions with `web` over the internal network. It has no persistent volumes. Local Compose runs the UI and API together unless you enable the `frontend` profile.

**The first upgrade to the dedicated IRC service reconnects each network once.** The deploy script builds the images before stopping the old `web`, then starts `irc` against the existing data and keys. It also retires the new IRC owner before starting a legacy web service on rollback. For a manual upgrade, follow the [one-time switch](install.md#upgrading-an-existing-installation). An installation already using the split proxy needs no nginx changes.

**Upgrading a two-service installation** requires a one-time proxy change. After the first deployment, apply the updated [nginx routes](../deploy/nginx.conf.example), test the configuration and reload nginx. Direct the browser assets, `/healthz`, `/api/preview`, `/api/link-preview` and `/api/link-thumbnail` to the frontend port. Keep uploads and all other API requests on the web port. Leaving everything pointed at the old port would serve stale assets after the next UI update.

Use `scripts/deploy` for each update. The script stops before SSH if there are staged, unstaged or untracked changes. It takes the release plan, activation script and archive from the same commit. It compares [runtime inputs](../scripts/release-plan.ts) and effective Compose settings, records each service's image tag in the release's private `.release` file, and verifies that preserved containers keep their start times. Client or preview-only updates replace just `frontend`. Updates to browser authentication, uploads or HTTP routing can replace `web` without reconnecting IRC. Documentation, tests and changes to the sample EPIC5 script need no service replacement. See [live script loading](scripts.md) for active connections. Update the input list when changing the build layout. Keep all images referenced by current and rollback releases, including older tags still in use.

## Optional ident

Follow the [ident installation and removal guide](ident.md) to answer matching IPv4 queries during IRC registration. The private sockets and restricted systemd services are installed separately on the Docker host. Application deployments leave host units and firewall rules untouched. No IRC reconnect is needed to install or remove them.

## Stage an individual engine

For a compatible engine update or recovery on one external network, run an additional pinned engine image with the same restrictions and control volume. The fixed Local IRC profile cannot use this procedure. Never mount data, keys or a Docker socket in the engine. Use a tested candidate with the same runner protocol and `runner/individual.ts`. A missing entrypoint must fail before it starts a runner.

On the deployment host set `network` to **Network settings → Engine network ID** and `candidate` to the full release SHA of the locally built and verified engine image. Run the following in Bash from the deployment directory.

```bash
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' current/.release) &&
  [[ $network =~ ^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$ && $candidate =~ ^[a-f0-9]{40}$ ]] &&
  docker image inspect "${project:?}-engine:$candidate" >/dev/null &&
  GHOSTLIGHT_ENGINE_RELEASE="$candidate" docker compose -p "$project" --env-file app.env \
    --env-file current/.release -f current/compose.yaml run --no-deps --detach --rm \
    --name "ghostlight-stage-$network" engine node runner/individual.ts "$network"
```

Verify the candidate container stays running. Only a new connection to that exact network will use it. Choose **Reconnect this network** and check for **Using the individually staged EPIC5 engine** and a new connection time. The staged interpreter loads its own autoload files. Temporary definitions stay with their original process. If the staged socket is absent or refuses the connection, the default engine takes over before any startup script executes. No command is retried against a second engine.

To return to the default, stop just the confirmed candidate container with `docker stop "ghostlight-stage-$network"`. Its network reconnects after the normal backoff. Check the staged indicator has disappeared and the default service is healthy. A staged runner has no restart policy. Retire it before a protocol upgrade. A crashed runner can leave a stale socket. Check for a live listener and remove only the verified stale per-network socket before staging that ID again. Never remove the shared socket or its volume.

## Health and rollback

On the host, use the same project, environment and release every time. Run these commands in a shell without exported Compose overrides so the release file selects the project.

```sh
cd /srv/ghostlight
ghostlight_compose() {
  docker compose --env-file app.env --env-file current/.release -f current/compose.yaml "$@"
}
ghostlight_compose ps
curl --fail --silent --show-error https://irc.example.org/healthz
```

All five services should report healthy. The frontend checks browser session status with web. Web checks SQLite and the private IRC service, which also checks its database. The engine probe checks the runner socket. Confirm `/api/session` responds anonymously and `/api/state` returns 401 without a cookie. Check network connections separately. A healthy process alone does not prove IRC registration.

For manual rollback, choose an existing compatible release under `releases/`. Verify that its pinned image tags are present and that it can read the current schema. Work from `/srv/ghostlight` with `previous` set to that relative release path. Keep the current volumes.

**If the previous release has no `irc` service**, first use the current Compose file to retire the dedicated IRC owner. Stop here if either command fails. Starting legacy web while `irc` is running would create duplicate connections.

```sh
ghostlight_compose stop web &&
  ghostlight_compose rm --stop --force irc
```

Start the previous services and change the symlink only after health checks succeed. For a frontend-only rollback within the same layout, append `--no-deps frontend` to the Compose command before `&&`. Restore the two-service proxy configuration if reverting to an installation without a separate frontend.

```sh
docker compose --env-file app.env --env-file "$previous/.release" \
  -f "$previous/compose.yaml" up --pull never --no-build --detach --wait &&
  ln -s "$previous" .rollback && mv -Tf .rollback current
```

## External previews

The frontend fetches page metadata, images and video clips for the owner. The standard four-service installation uses `web` for these requests. The service needs DNS and outbound HTTP or HTTPS on the default ports. Each request and redirect connects to a checked public address. HTTPS certificate checks always apply here, regardless of IRC settings. External requests carry no browser cookies, authorization or referrer. Do not log request bodies, which can contain private URLs.

Initial preview requests have a ten-second deadline. The service reads at most 256 KiB of decoded HTML, validates raster images up to 8 MiB and checks the MIME type and container signature of videos. Thumbnails require a separate request for the original page. Up to four initial downloads can run at once, with at most 48 new requests per minute. Each instance caches up to 128 results and 24 MiB of media in memory. If outbound requests are blocked, users can still follow the original links and view local uploads.

Whole-file video previews are limited to 16 MiB. For hosts supporting byte ranges, the frontend streams videos up to 128 MiB to the session that requested them. It fetches chunks of up to 2 MiB with a 15-second deadline per chunk. Playback allows four concurrent requests and up to 256 chunk requests per minute.

The community gateway handles member previews separately. Each account can start up to 48 loads per minute, with two initial downloads at once and up to 32 cached results or 4 MiB. [Additional limits](../demo/README.md#member-access) cover outbound requests across accounts and video range reads.

## Data and credentials

The examples use project `ghostlight`. Substitute the actual project prefix on upgraded or standalone installations. With the [Unraid override](unraid.md), the three persistent directories live under `GHOSTLIGHT_APPDATA`. In a standard Compose installation, run backup commands in the directory with your Compose files and replace `ghostlight_compose` with `docker compose`.

- `ghostlight_data` contains the SQLite database and its WAL. New installations use `/data/ghostlight.sqlite`. Upgrades keep the original filename so the previous release can still open it. Browser sessions are stored by digest, expire after 30 days or an earlier idle timeout and are revoked on password change. The owner password uses scrypt with a random salt. Network settings, trusted certificates, account preferences, theme libraries and script source use AES-256-GCM with a separate key.
- Only `web` mounts `ghostlight_notifications`. On HTTP and HTTPS installations `/run/notifications/key` holds the VAPID identity and a separate key for encrypting browser subscriptions and deriving keys for notes, saved searches and watches. Losing the key makes existing encrypted records unreadable. If notes, saved searches or watches exist and the file is missing, `web` stops at startup. Restore the matching file before restarting it. If only subscriptions exist, a missing file is replaced and you must re-enable background alerts. Protect this file like the IRC storage key. Include it in separate protected backups to preserve subscriptions. The service worker has no offline cache. The browser push service receives an encrypted event type and numeric ID. Delivery coalesces bursts and skips stale activity after five minutes.
- The web app's encrypted backup is a portable export. It requires the current owner password and a separate passphrase of at least 16 characters. It accepts an encrypted file of up to 8 MiB minus 8 KiB with at most 48 MiB expanded data. If a large history exceeds those limits, export settings alone and keep a full volume backup. The archive excludes IRC credentials, certificate exceptions, access logs, device credentials, active sessions, subscriptions, uploaded files and sensitive chat history. Scripts, notes and retained chat text may themselves contain secrets. Protect the archive accordingly.
- Restore only into a fresh installation after setting its password. Restore validates the archive, seals settings under the destination keys and inserts the data in a single transaction. It leaves networks offline, script autoload disabled and history marked read. Review code, TLS policy and login settings before connecting. **System health** records file generation, which cannot confirm the copy was saved or still exists.
- Age limits are opt-in and shorten the row-based retention window. Enable sensitive chats only after all devices have updated. Rolling back to code that predates history policies can resume recording, notifications and previews for sensitive chats. Stop incoming IRC or disable affected networks before such a rollback.
- Permanent channel logging is off by default. Installing support updates `irc` and reconnects each network once. Changing the option keeps IRC connected. Monitor space in the data volume because opted-in channels bypass age and row limits. Portable exports preserve the setting and reject oversized history without truncating it. Keep protected database backups, especially before rolling back to an older version that can automatically prune those logs.
- Bookmarks, reminders, command groups and pending notification IDs reference retained messages. SQLite removes the references with the corresponding messages. The last ten script revisions per file are encrypted using the IRC storage key.
- Uploaded images live separately in `/data/uploads` in the same volume. Only the signed-in owner can upload, list or expire images. Anyone with the exact random link can view an image for up to 30 days. Manual expiration deletes the file immediately. Shorter lifetimes use private filename suffixes. Preserve those names during backup and restore. Releases predating this feature cannot serve or prune short-lived uploads. Automatic cleanup runs at startup, hourly and on subsequent uploads. Storage is limited to 512 MiB and 2048 files. The SQLite backup below excludes images. If restoring a separate image backup, preserve file modification times and exclude manually deleted files to avoid reactivating expired links.
- The optional `theme_library` and `preferences` tables are created on the first save of each kind. Muting the first sender creates `muted_messages`, which tracks message IDs so old alerts stay quiet after unmuting. Earlier versions can read the database and ignore these tables. After rolling back, check preview opt-outs and mute support before opening chats. Before rolling back to a version without certificate support, disconnect networks using private certificates. Older versions use standard TLS verification and cannot edit saved trust settings safely.
- Expiring plain-text pastes use `/data/pastes`, with a separate 16 MiB and 256 file quota. Public links use the existing `/uploads/` path. They require no new proxy routes. Preview pages under `/uploads/p/` and legacy `.txt` links use the same file and lifetime. Keep paste data private in any backups. Manual expiration unlinks the file immediately. Expired files are also pruned at startup, hourly and before publication.
- Only `irc` mounts `ghostlight_keys`, which holds `/keys/storage.key`. Losing this key loses access to saved network profiles and scripts. Keep a protected backup separate from the database.
- Chat history, nicknames, topics printed to chat, script filenames and search terms can contain private information. The message database is readable by a host administrator. Treat the entire database, the key and their backups as secrets.
- `ghostlight_control` and `ghostlight_lab` carry the live and draft runner sockets to `irc`. `ghostlight_sessions` carries the IRC service socket to `web`. `ghostlight_hosting` carries the optional [community gateway](#add-community-hosting) socket. These socket volumes need no backup. The engine's temporary home vanishes when the container is replaced. No app data or persistent keys are mounted there.

For a manual online backup, use the SQLite backup API to create a consistent copy, store it with restrictive permissions and copy the storage key to separate protected storage. Do not copy a live main database file by itself. Before the rename, use the guide included with your running version, such as [Beta 3](https://github.com/wjrus/ghostlight/blob/v0.1.0-beta.3/docs/operations.md#data-and-credentials). Once Ghostlight is running, define the function above in a Bash session on the host and run the following in a private location.

```sh
umask 077
backup=$(mktemp -d "$HOME/ghostlight-backup.XXXXXXXX") &&
ghostlight_compose exec -T web node --input-type=module -e '
  import { DatabaseSync, backup } from "node:sqlite"
  import { existsSync } from "node:fs"
  import { databasePath } from "./server/database.ts"
  if (existsSync("/data/snapshot.sqlite")) throw Error("Previous snapshot still exists")
  const db = new DatabaseSync(databasePath(), { readOnly: true })
  await backup(db, "/data/snapshot.sqlite")
  db.close()
' &&
  ghostlight_compose cp web:/data/snapshot.sqlite "$backup/ghostlight.sqlite" &&
  ghostlight_compose exec -T web rm /data/snapshot.sqlite
```

Back up `/keys/storage.key` and `/run/notifications/key` separately with a secrets manager or encrypted offline storage. To restore, run `ghostlight_compose stop` to stop all services, including both database users, `web` and `irc`. Preserve the old volumes and populate fresh volumes with the consistent database and both matching keys as UID 1000, file mode 0600. A valid key file from a different installation can pass the startup checks. Verify that you can read saved settings, notes and watches before accepting the restore. Do not mix WAL files between backups. Validate with outbound network access disabled before reconnecting networks. Never use `docker compose down -v` on a deployment.

No backup scheduler is included.
