# Run Ghostlight on Unraid

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

This setup keeps Ghostlight on your server and gives you private access through SSH. You can use it without a domain or a public web port.

## Before you start

Enable Docker and run `docker compose version` in the [Unraid terminal](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/). Use Docker Compose 2.24.4 or newer. If you need the CLI, [Compose Manager Plus](https://github.com/mstrhakr/compose_plugin) is one option in [Community Applications](https://ca.unraid.net/apps/compose-manager-plus-0wft8je0ra0zhy). These steps use the CLI directly.

Choose a private [share](https://docs.unraid.net/unraid-os/using-unraid-to/manage-storage/shares/) that stays on one local pool with no secondary storage or network exports. The example uses `appdata` on a pool called `cache`. If your existing share moves files to the array, create a separate pool-only share for Ghostlight. Use its physical path under `/mnt/<pool>` so SQLite, uploads and keys stay together.

## Set up a new installation

If you used the [install wizard](install.md#install-with-the-wizard), follow its commands to prepare the pool folders and start Ghostlight. Skip the checkout and overrides below. Then [connect from your computer](#connect-from-your-computer) using the address the wizard shows.

In the Unraid terminal, set `pool` and `appdata` to your actual paths. These commands require a mounted pool and an existing share directory. They stop before changing an existing `ghostlight` directory. Only the three new storage directories belong to the container user (UID and GID 1000).

```sh
pool=/mnt/cache
appdata="$pool/appdata"
export GHOSTLIGHT_APPDATA="$appdata/ghostlight"
mountpoint -q "$pool" &&
  test -d "$appdata" &&
  mkdir -m 0700 "$GHOSTLIGHT_APPDATA" &&
  install -d -m 0700 -o 1000 -g 1000 \
    "$GHOSTLIGHT_APPDATA/data" "$GHOSTLIGHT_APPDATA/keys" "$GHOSTLIGHT_APPDATA/notifications"
```

Continue only if that succeeded. Put a checkout or extracted source archive containing this guide in `$GHOSTLIGHT_APPDATA/source`. With Git installed, run the following.

```sh
git clone --branch v0.1.0-beta.11 https://github.com/wjrus/ghostlight.git "$GHOSTLIGHT_APPDATA/source"
```

The command above checks out the [Beta 11 release](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.11). For a new installation, choose either the local build or the [prebuilt images](#install-with-prebuilt-images).

### Build on Unraid

Save the path and Compose file order in the checkout. The [Unraid override](compose.unraid.yaml) binds the three directories above. The EPIC5 engine uses a named volume for its private Unix socket.

```sh
cd "$GHOSTLIGHT_APPDATA/source" &&
  (umask 077; set -C; printf 'GHOSTLIGHT_APPDATA=%s\nCOMPOSE_FILE=compose.yaml:docs/compose.unraid.yaml\n' "$GHOSTLIGHT_APPDATA" > .env) &&
  docker compose config --quiet &&
  docker compose up --build --detach --wait
```

### Install with prebuilt images

To skip compilation, start from the same fresh checkout and run these commands instead of the local build. Check the [GHCR guide](images.md) for the image names.

```sh
cd "$GHOSTLIGHT_APPDATA/source" &&
  (umask 077; set -C; printf 'GHOSTLIGHT_APPDATA=%s\nGHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.11\nCOMPOSE_FILE=compose.yaml:docs/compose.ghcr.yaml:docs/compose.unraid.yaml\n' "$GHOSTLIGHT_APPDATA" > .env) &&
  docker compose config --images &&
  docker compose pull &&
  docker compose up --no-build --detach --wait
```

### Finish setup

Check `docker compose ps` for three healthy services (`web`, `irc` and `engine`). In a private, unrecorded terminal, create your owner password once.

```sh
docker compose exec web node server/owner.ts --create
```

## Connect from your computer

Use the server’s SSH address over your LAN or VPN. Replace `tower.local` with the host you normally use.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8787:127.0.0.1:8787 root@tower.local
```

Keep the tunnel running and sign in at [http://localhost:8787](http://localhost:8787). Closing the tunnel leaves your IRC connections running. For public HTTPS through your gateway’s existing port 443 forward, follow the [Nginx Proxy Manager guide](lan.md). Keep the Unraid storage override before the proxy override.

For public HTTPS without port forwarding, follow the [Cloudflare Tunnel guide](cloudflare.md). Keep the Unraid storage override before the tunnel override.

## Updates and backups

Keep the pool mounted. Back up the three storage directories with a [consistent SQLite snapshot](operations.md), protect the two keys separately and monitor free pool space. Never apply recursive ownership changes to the share.

The Unraid override covers the private owner installation. If you also host a community, back up its [public project volumes](../demo/README.md#storage-and-upgrades) separately. They live outside these three directories.

For a [wizard installation](install.md#upgrade-a-wizard-installation), follow the instructions for your saved file. For a manual upgrade to Beta 11, [retire the old `lab` container](install.md#upgrade-manually) in each project that has one before switching versions. Keep the volumes for rollback.

For a source update, [pin the original Compose project name](install.md#upgrading-an-existing-installation) and update the same checkout. For a pinned release, fetch tags with `git fetch --tags origin` and switch to the new tag with `git switch --detach <tag>` after reviewing the release notes. When upgrading to Ghostlight, set `GHOSTLIGHT_APPDATA` in `.env` to the existing appdata path. Keep the directories and their contents in place. Check the mounts with `docker compose config` before running `docker compose up --build --detach --wait`. Replacing `irc` or `engine` reconnects IRC.

To use [registry images](images.md), set `GHOSTLIGHT_IMAGE_TAG` in `.env` to its published tag. Insert `docs/compose.ghcr.yaml` between the base and Unraid files, keeping any proxy override last.

```dotenv
COMPOSE_FILE=compose.yaml:docs/compose.ghcr.yaml:docs/compose.unraid.yaml
```

Run `docker compose config --quiet && docker compose pull && docker compose up --no-build --detach --wait` from that checkout.

If startup fails with a missing mount or permission error, check that the pool is mounted, `GHOSTLIGHT_APPDATA` points to the intended directory and UID 1000 can write the three subdirectories. The override refuses to create missing paths. If an established installation asks for setup, stop and verify its mounts before creating another account. See [common problems](install.md#troubleshooting).
