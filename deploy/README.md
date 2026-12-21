# Running EPIC Web

The example below assumes a Linux host running Docker Compose, nginx, Certbot and a dedicated hostname. Use an unprivileged deployment account with Docker access. Treat membership in the Docker group as privileged.

## Provision

1. Create `/srv/epicweb` owned by the deployment account with mode 0700. In that directory create a private `app.env` with the exact public origin, no trailing slash, and an unused loopback port.

   ```dotenv
   ORIGIN=https://irc.example.org
   WEB_PORT=8787
   ```

2. Point the DNS records at the host. Adapt [the nginx example](nginx.conf.example) to the hostname and port. Use a dedicated certificate webroot. Its parent directories must be searchable by the nginx worker. Install just the HTTP server block for initial issuance and verify a test file under `/.well-known/acme-challenge/` before requesting a certificate. Validate nginx configuration before each reload.

   ```sh
   sudo certbot certonly --webroot -w /var/www/irc.example.org/verify \
     --cert-name irc.example.org -d irc.example.org --deploy-hook 'systemctl reload nginx'
   ```

3. From a verified local Git checkout, run `scripts/deploy deploy@example.org`. This sends a Git archive of the current commit, builds both images on the destination, then starts Compose project `epicweb` and waits for health checks. It updates `/srv/epicweb/current` only after success. A failed health check attempts to restore the prior release. Replacing the running application disconnects its IRC sessions until auto-connect finishes.
4. Install the complete HTTPS virtual host, test nginx and reload. Keep the Docker port bound to loopback. The reverse proxy must preserve Host, replace X-Real-IP and stream `/api/events` without buffering. Allow 8 MiB request bodies for image uploads and turn off request buffering. Keep access logs off to avoid recording chat searches or private image links. Check the certificate renewal timer.
5. From the local machine, generate a private setup file. Replace both example hostnames.

   ```sh
   private=$(mktemp -d)
   node scripts/make-setup.ts https://irc.example.org "$private/start.html" |
     ssh deploy@example.org 'cd /srv/epicweb && docker compose -p epicweb --env-file app.env --env-file current/.release -f current/compose.yaml exec -T web node server/owner.ts'
   open "$private/start.html"
   ```

   Keep the file off shared storage. It contains a one-use bearer secret in the URL fragment. The application removes the fragment on arrival. A visitor without the code cannot create the owner account. Delete the file after activation.

## Health and rollback

On the host, use the same project, environment and release every time.

```sh
cd /srv/epicweb
epic_compose() {
  docker compose -p epicweb --env-file app.env --env-file current/.release -f current/compose.yaml "$@"
}
epic_compose ps
curl --fail --silent --show-error https://irc.example.org/healthz
```

Both services should report healthy. The HTTP endpoint checks the web process and SQLite. The engine probe checks its private socket. Check `/api/session` for an anonymous response and `/api/state` for a 401 without a cookie. No application logs are needed for normal operation.

For manual rollback, choose an existing compatible release under `releases/`. Verify that its two image tags are present and that it can read the current schema. Run the following from `/srv/epicweb` with `previous` set to that relative release path. Keep the current volumes. Only change the symlink after the health checks succeed.

```sh
docker compose -p epicweb --env-file app.env --env-file "$previous/.release" \
  -f "$previous/compose.yaml" up --pull never --no-build --detach --wait &&
  ln -s "$previous" .rollback && mv -Tf .rollback current
```

## External image previews

The web container fetches direct external images for signed-in clients. It needs DNS and outbound HTTP or HTTPS on the default ports. Each request and redirect connects to a checked public address. HTTPS certificate checks always apply here, regardless of IRC settings. Requests carry no browser cookies, authorization or referrer. Do not log request bodies, which can contain private image URLs.

Remote previews have an 8 MiB limit and a ten-second deadline. Up to four downloads can run at once, with at most 48 new requests per minute. Each instance keeps a short in-memory cache of at most 24 MiB. If outbound requests are blocked, users can still follow the original links and view local uploads.

## Data and credentials

- `epicweb_data` contains `/data/epic.sqlite` and its WAL. Browser sessions are stored by digest, expire after 30 days and are revoked on password change. The owner password uses scrypt with a random salt. Network settings, trusted certificates, theme libraries and script source use AES-256-GCM with a separate key.
- Uploaded images live separately in `/data/uploads` in the same volume. Only a signed-in owner can upload. The application serves exact random image links without requiring sign-in and stops serving each file after 30 days. Expired files are removed at startup, hourly and on subsequent uploads. Storage is limited to 512 MiB and 2048 files. The SQLite backup below excludes images. If restoring a separate image backup, preserve file modification times to preserve expiry.
- The optional `theme_library` table is created on the first theme save. Earlier versions can read the database and ignore this table. Before rolling back to a version without certificate support, disconnect networks using private certificates. Older versions use standard TLS verification and cannot edit saved trust settings safely.
- `epicweb_keys` holds `/keys/storage.key`. Losing this key loses access to saved network profiles and scripts. Keep a protected backup separate from the database.
- Chat history, nicknames, topics printed to chat, script filenames and search terms can contain private information. The message database is readable by a host administrator. Treat the entire database, the key and their backups as secrets.
- `epicweb_control` contains the Unix socket and is disposable. The engine's temporary home vanishes when the container is replaced. No app data or persistent keys are mounted there.

For a manual online backup, use the SQLite backup API to create a consistent copy, store it with restrictive permissions and copy the storage key to separate protected storage. Do not copy a live main database file by itself. For example, with the function above defined in a Bash session on the host, run the following in a private location.

```sh
umask 077
backup=$(mktemp -d "$HOME/epicweb-backup.XXXXXXXX")
epic_compose exec -T web node --input-type=module -e '
  import { DatabaseSync, backup } from "node:sqlite"
  import { existsSync } from "node:fs"
  if (existsSync("/data/snapshot.sqlite")) throw Error("Previous snapshot still exists")
  const db = new DatabaseSync("/data/epic.sqlite", { readOnly: true })
  await backup(db, "/data/snapshot.sqlite")
  db.close()
'
epic_compose cp web:/data/snapshot.sqlite "$backup/epic.sqlite" &&
  epic_compose exec -T web rm /data/snapshot.sqlite
```

Back up `/keys/storage.key` separately with a secrets manager or encrypted offline storage. To restore, stop both services, preserve the old volumes, and populate fresh volumes with the consistent database and its matching key as UID 1000, file mode 0600. Do not mix WAL files between backups. Validate with outbound network access disabled before reconnecting networks. Never use `docker compose down -v` on a deployment.

No backup scheduler is included.
