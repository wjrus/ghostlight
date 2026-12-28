# Install Ghostlight

[Project overview](../README.md) · [Documentation](README.md) · [Troubleshooting](#troubleshooting)

For a new private workspace, [use the install wizard](#install-with-the-wizard) or [build from source](#run-locally). The standard installation serves one private owner across devices. Use an always-on machine if you want IRC to stay connected while your laptop sleeps. To welcome guests and members on your own IRC server, keep a source checkout for the [separate public services](../demo/README.md#start-a-server-from-your-settings).

## What you need

- A machine running [Docker with the Compose plugin](https://docs.docker.com/compose/install/). Check with `docker compose version`. Use a current Compose v2 or newer. The optional overrides require 2.24.4 or newer.
- Local persistent storage, Internet access to pull or build images and permission to connect to your IRC servers. On a VPS, check the provider’s IRC policy and outbound ports first. Allow room for the OS and builds in addition to the three default containers, whose memory limits total 1,280 MiB.
- A browser and a private interactive terminal or stack manager console. EPIC5, Node and SQLite run in the containers.

For remote access to your home server, start with the [Nginx Proxy Manager guide](lan.md) before bringing up the stack. For an existing install, [upgrade in place](#upgrading-an-existing-installation). Other options include [Unraid](unraid.md), [managed Compose](cloud.md) and [prebuilt images](images.md).

## Install with the wizard

The upcoming **Install Ghostlight** wizard on the [website](https://ghostlight.chat/) generates one `compose.yaml` in your browser for a **new private installation**. The [local preview](../site/README.md#preview-and-test) in the Beta 11 source still pins [Beta 10](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.10), which includes a fourth service for script testing. To install Beta 11 now, use the [prebuilt images](images.md#install-from-a-published-tag) or the [standalone download](#self-host-the-beta).

1. Choose your host. Keep the default Docker volumes or choose a local folder, including [Unraid appdata](unraid.md#before-you-start). Use a new project name if you already have a Ghostlight installation.
2. Choose how you’ll connect. Use local access on the Docker machine or [SSH](#connect-over-ssh) from another computer. For HTTPS, choose a reverse proxy or [Cloudflare Tunnel](cloudflare.md). [Nginx Proxy Manager](lan.md#choose-the-upstream) can reach Ghostlight over a restricted LAN port or a private Docker network. Keep passwords and tokens out of the wizard. Cloudflare needs a [separate token file](cloudflare.md#save-the-connector-token) on the Docker host.
3. Review the YAML. Download it into an empty directory on the Docker host or copy it into a new stack. Follow the generated startup instructions. The file already includes your choices, so skip the separate Compose overrides in the manual guides.
4. Create the owner once. In a private terminal on the host, run `docker compose exec web node server/owner.ts --create`. In a stack manager, run `node server/owner.ts --create` in the private interactive console of the `web` container instead.
5. Open the address shown for your setup. If you chose SSH, keep the tunnel open while using `localhost` on your laptop. Sign in and [join an IRC network](https://ghostlight.chat/guides.html#join).

## Run locally

Run these commands on the machine that will stay on IRC. The same steps work on a VPS over SSH.

```sh
git clone https://github.com/wjrus/ghostlight.git
cd ghostlight
docker compose up --build --detach --wait
docker compose exec web node server/owner.ts --create
```

Without Git, [download the source ZIP](https://github.com/wjrus/ghostlight/archive/refs/heads/main.zip), extract it and run the last two commands from the folder containing `compose.yaml`. The first build downloads and verifies EPIC5, compiles it and builds the web app. When it finishes, `docker compose ps` should show three healthy services (`web`, `irc` and `engine`).

The last command creates the owner once. Use a private interactive terminal and enter the same password of at least 12 characters twice. Keystrokes stay hidden. Keep the password in a password manager. This command cannot reset an existing account.

- **On this computer**, open [localhost:8787](http://localhost:8787) and sign in.
- **On another computer**, [forward the port through SSH](#connect-over-ssh) or [configure HTTPS](#use-https).

If the setup page is already open, select **Check again**. After signing in, choose [Join an IRC network](https://ghostlight.chat/guides.html#join), [Host a community](https://ghostlight.chat/guides.html#host) or [Restore a backup](https://ghostlight.chat/guides.html#restore). The standard installation runs a private client. Hosting guests requires the [managed public services](../demo/README.md#start-a-server-from-your-settings).

## Connect over SSH

Leave the server’s web port bound to loopback. On your laptop, replace the example SSH destination with your own login and run the following.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8787:127.0.0.1:8787 user@server.example.org
```

An IP address works too. Leave the terminal open and visit [localhost:8787](http://localhost:8787). Press Ctrl+C to close the tunnel when you’re done. Ghostlight stays connected. Other people cannot open image or paste links pointing at your localhost. Use a reachable HTTPS address to share links or receive background push notifications.

## Use HTTPS

If your gateway forwards TCP 443 to Nginx Proxy Manager, [add a Proxy Host for Ghostlight](lan.md). Use the same public HTTPS address at home and away. The guide covers NPM on another LAN machine and on the same Docker host.

If you use Cloudflare DNS and want to keep inbound ports closed, follow the [Cloudflare Tunnel guide](cloudflare.md). Its Compose override includes a private gateway.

The [wizard](#install-with-the-wizard) already includes your address and port. Skip to the proxy settings below. For a manual install, set the exact public address in a file called `.env` beside `compose.yaml`. For example, with a certificate for `irc.example.org`, use the following line.

```dotenv
ORIGIN=https://irc.example.org
```

Leave off paths and trailing slashes. For the standard three-service installation, start with `docker compose up --build --detach --wait` or, if the stack is already running, update just the web container with `docker compose up --detach --no-deps --wait web`.

Route **all paths** to `http://127.0.0.1:8787` from a proxy on the same host. Terminate TLS there. Preserve the original Host header, replace X-Real-IP with the client address, disable caching and access logs for private URLs, and allow 8 MiB uploads. Stream `/api/events` without buffering. A minimal [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) site for a host with DNS and ports 80 and 443 available looks like this.

```caddyfile
irc.example.org {
    reverse_proxy 127.0.0.1:8787 {
        header_up X-Real-IP {remote_host}
        flush_interval -1
    }
}
```

A proxy in another container can use a [private Docker network](cloud.md) on the same host or a [restricted LAN port](lan.md#npm-on-another-lan-machine) on a different host. The [managed nginx example](operations.md) uses the optional split frontend and **two** ports. A shared hostname with public chat needs [separate routing](../demo/README.md#one-domain-for-everyone) for each account type.

Sign in at your HTTPS address. Register passkeys and enable notifications at the address you plan to keep. Uploaded links and paste URLs use that origin.

## Self-host the beta

[Ghostlight 0.1.0 Beta 11](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.11), released December 28, 2026, includes a standalone Compose file that builds the three services from the exact release commit. To skip the build, use the [matching GHCR images](images.md). For an existing install, [keep your project name and storage](#upgrading-an-existing-installation).

Save [docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.11/docker-compose.yml) and [SHA256SUMS](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.11/SHA256SUMS) in an empty directory. Review the file. Verify with `sha256sum -c SHA256SUMS` on Linux or `shasum -a 256 -c SHA256SUMS` on macOS.

For a fresh local installation, run `docker compose up --build --detach --wait` in that directory. Run `docker compose exec web node server/owner.ts --create` in a private terminal and [sign in](#run-locally). For [Nginx Proxy Manager](lan.md#choose-the-upstream) or an [upgrade](#upgrading-an-existing-installation), follow the steps for that installation before starting any containers.

### Create a private setup file

This alternative works with Beta 2 and later. On your own computer, from the Compose directory, run the following in a macOS or Linux shell.

```sh
private=$(mktemp -d) &&
  (umask 077; docker compose exec -T web node server/owner.ts --setup-html > "$private/start.html") &&
  printf 'Open %s/start.html in your browser\n' "$private"
```

For a VPS, run the command on **your computer** using SSH for the remote part. Substitute your login and remote Compose directory. Keep the redirection local. Use the [SSH tunnel](#connect-over-ssh) if the configured origin is localhost.

```sh
private=$(mktemp -d) &&
  (umask 077; ssh user@server.example.org 'cd ghostlight && docker compose exec -T web node server/owner.ts --setup-html' > "$private/start.html") &&
  printf 'Open %s/start.html in your browser\n' "$private"
```

Open the file locally, choose a password and delete the file. The link contains a one-use secret. Issuing another link invalidates the previous one. A completed account disables both setup methods. If the owner shares a hostname with public chat, use the [terminal setup and sign in at `/owner`](../demo/README.md#one-domain-for-everyone). The generated link opens the root of the site.

## Upgrading an existing installation

**Keep the project name from your running installation.** Compose uses it to find your volumes. Fresh source installs default to `ghostlight` and new standalone builds to `ghostlight-selfhost`. Earlier beta installs have different defaults. For hosts using `scripts/deploy`, follow the [managed upgrade](operations.md#upgrading-to-ghostlight) instead.

### Upgrade a wizard installation

Use **Upgrade** in the [wizard preview](../site/README.md#preview-and-test) only if you run one unchanged wizard file. Choose your current `compose.yaml` or paste its YAML, then select **Check for updates**. Keep passwords, tokens and `.env` files out of the form. The check runs in your browser without uploading the file or contacting Docker.

**Up to date** means your file matches the release shown in the wizard. The wizard cannot see which images are running. If the preview still shows Beta 10, wait for the wizard update or [upgrade manually](#upgrade-manually). Use the manual instructions for edited, unknown or newer files, extra Compose overrides or manual installs.

For a recognized older file, the wizard offers a new download with pinned images. Choose how you manage Ghostlight to see the steps for your terminal or stack manager.

1. Read the [changelog](../CHANGELOG.md), save a copy of the old YAML and [back up the database, uploads, pastes and both keys](#back-up-and-restore). The encrypted export omits uploads and credentials. Check compatibility before downgrading. Older versions can prune permanent channel logs.
2. Check the actual stack name and settings in your manager or run `docker compose ls`, `docker compose ps` and `docker compose config` privately in the existing directory. Check for overrides, including `.env`, `-p` and `-f`. Compare the new file with the running configuration. Keep the same project, volumes, storage paths, proxy settings and tunnel token file path.
3. Update in place and expect IRC to reconnect.
   - **Terminal, including Unraid** — Only if the wizard says the upgrade retires `lab`, run `docker compose rm --stop --force lab` with the old file first. Save the new download as `compose.yaml` in the existing directory. Run `docker compose pull && docker compose up -d --wait`.
   - **Stack manager** — Replace the YAML in the existing stack and redeploy under the same name. If the upgrade retires `lab` and its container remains, remove only that container.
4. Check service health and sign in with your existing account. Skip owner creation. If setup appears, stop and recheck the project name and mounts. Never delete volumes to fix an upgrade.

### Upgrade manually

**Upgrading from Beta 10 to Beta 11 reconnects IRC.** If you host a community, update both projects in the same maintenance window. Guests lose their sessions and members need to sign in again.

Coming from Beta 9 or earlier? Review older history and exported backups for sensitive messages recorded under alternate spellings of nicknames or channels. The update leaves those copies untouched.

1. Read the [changelog](../CHANGELOG.md), finish any unsent messages and [back up the database, uploads and keys](#back-up-and-restore). Save the current Compose files and private `.env` for rollback.
2. **Before updating**, find your running project in `docker compose ls`. Set `COMPOSE_PROJECT_NAME` in `.env` to that exact name, or keep supplying it with `-p` on every Compose command. Run `docker compose ps` and confirm you see the existing services.
   - **Beta 11 removes the script testing service.** If your old Compose project includes `lab`, run `docker compose rm --stop --force lab` with the old files and project name before updating. If you host a community, [retire its old container](../demo/README.md#storage-and-upgrades) separately before replacing any shared checkout. Keep both projects’ volumes and previous images for rollback.
3. Update your installation while keeping the existing storage paths, proxy settings, `ORIGIN` and `WEB_PORT`. When moving to Ghostlight, rename any app-specific variables to `GHOSTLIGHT_APPDATA`, `GHOSTLIGHT_PROXY_NETWORK`, `GHOSTLIGHT_IMAGE_TAG` and `GHOSTLIGHT_IMAGE_PREFIX` as applicable.
   - **Source on `main`** — Run `git pull --ff-only` in the same checkout.
   - **Pinned source** — Run `git fetch --tags origin` and `git switch --detach v0.1.0-beta.11` for Beta 11.
   - **Standalone download** — [Verify the new download](#self-host-the-beta) and replace the Compose file. Update any [proxy override](lan.md#choose-the-upstream) to match.
   - **Customized wizard file** — Compare your file with the target release, preserve your edits and update all image pins together. For Beta 11, remove the `lab` service, the `lab:/run/lab:ro` mount and the `lab` volume declaration from the YAML. Keep the volume on disk. Skip owner creation.
   - **[Prebuilt images](images.md#upgrade-or-roll-back)** — Update the Compose files and `GHOSTLIGHT_IMAGE_TAG` together.
4. Check `docker compose config` privately. Verify the project name, volumes and bind mounts still point to the same data and keys. Leave the database and its journal files in place. Ghostlight opens the existing database under its original filename.
5. The first Ghostlight upgrade replaces the IRC service and engine, so **expect each network to reconnect**. For prebuilt images, including wizard files, run `docker compose pull && docker compose up --no-build --detach --wait` or update the existing stack in your manager. For source or standalone upgrades from Beta 2 or newer, run `docker compose up --build --detach --wait`. **Only when upgrading from Beta 1**, use these commands to stop its old web process before the new IRC service starts.

   ```sh
   docker compose build &&
     docker compose stop web &&
     docker compose up --no-build --detach --wait
   ```

6. Check `docker compose ps`, reload each browser and sign in if prompted. Check network connections in **Settings → System → System health**. If you see an unexpected setup screen, stop and recheck the project and mounts before creating an account. Never use `docker compose down -v` on an installation you want to keep.

For changes confined to the web app and browser in a three-service installation, `docker compose up --build --no-deps --detach --wait web` keeps IRC connected. Follow [managed upgrades](operations.md#updates-without-interrupting-irc) for the split frontend.

If you host a community, [back up and update the public project](../demo/README.md#storage-and-upgrades) separately. Keep its Compose overlays. The public gateway and browser need compatible versions. Replacing the gateway ends guest sessions and signs out member browsers.

To roll back to Beta 10, first check that the older version can read your data. Restore the previous Compose files, settings and images for each affected project. Start the complete previous stack under its original project name. Compose recreates `lab` from the old definition. Check the service health and IRC connections again.

## Back up and restore

**Settings → System → Backup and restore** can [export an encrypted archive](using.md#backup-and-restore). It leaves out credentials and uploads. For disaster recovery keep a [consistent SQLite backup](operations.md#data-and-credentials), uploaded files and pastes from `data`, the storage key from `keys` and the web key from `notifications`. Protect the keys separately. Include `notifications` even on HTTP installations. If notes, saved searches or watches exist, restoring without that key will prevent `web` from starting. Permanent channel logs can grow beyond the portable export limit.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Port in use | Set `WEB_PORT=8877` in `.env` before startup. Use `http://localhost:8877` and the same port on both sides of any SSH tunnel. |
| Unexpected host or origin | Follow the local address link if offered. `127.0.0.1` and `localhost` are different hosts. Visit the exact configured address. After changing `ORIGIN`, recreate `web` and the optional `frontend` if used. |
| Asked for a code | Choose **Set up in the terminal**, run the owner command and select **Check again**. On earlier builds, reload after running the command. You can also create a [private setup file](#create-a-private-setup-file). |
| Chat loads but stops updating | Check that the proxy streams events and the provider keeps the machine awake. |
| Cannot connect to IRC | Check outbound access and [IRC certificate settings](using.md#irc-server-certificates). |
| A service is unhealthy | Run `docker compose ps` and check `/healthz` for `{"ok":true}`. Look at recent service logs privately. Remove identifying information before sharing errors. |
