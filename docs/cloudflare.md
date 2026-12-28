# Run Ghostlight through Cloudflare Tunnel

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

Use a hostname such as `irc.example.org` to reach your own server without opening inbound ports. The [Compose override](compose.cloudflare.yaml) adds two services. `cloudflared` connects out to Cloudflare and sends web requests to a private [Caddy gateway](Caddyfile.cloudflare). Ghostlight still connects directly to your IRC networks.

This setup publishes the owner’s browser interface. [Direct TLS guests](../demo/friends.md#direct-tls-guests) and [IRC server links](../demo/friends.md#manage-friends-in-settings) use separate listeners on a community installation. Give those listeners DNS names that reach the host directly.

Cloudflare terminates browser TLS and can read requests and responses, including your chats. If you want to keep traffic between your own devices and server, use [SSH](install.md#connect-over-ssh). A public tunnel exposes the sign-in page and any links you share.

## Prepare the server

Use an always-on Docker host with Compose 2.24.4 or newer and a domain on Cloudflare. Allow outbound access to Cloudflare on port 7844 as well as the [usual connections](install.md#what-you-need). Choose a **named, remotely managed tunnel**. [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/#limitations) lack the server-sent events Ghostlight uses for live chat.

For a fresh manual install, check out [Ghostlight Beta 11](https://github.com/wjrus/ghostlight/tree/v0.1.0-beta.11) and work from the repository root. This release includes the tunnel files and [matching images](images.md).

If you already have an installation, [keep its Compose project and storage](install.md#upgrading-an-existing-installation), back it up and skip owner creation. Keep the same HTTPS hostname when possible. Changing it can require signing in again, registering passkeys and enabling push on each device.

## Save the connector token

1. In Cloudflare, open **Networking → Tunnels** and [create a tunnel](https://developers.cloudflare.com/tunnel/get-started/). Choose Docker and copy only the token from the install command. Compose will run the connector.
2. Store the [token in a file](https://developers.cloudflare.com/tunnel/reference/run-parameters/#token-file) outside the checkout. Anyone with the token can run another connector. Keep it out of command arguments, shell history, logs and `.env`.

For example, run this in a private Bash terminal on Linux with rootful Docker. The prompt hides your input. The subshell stops if the directory already exists. On Unraid, choose a persistent private pool path outside the source folder and omit `sudo` when running as root.

```bash
(
  set -euC
  set +x
  umask 077
  dir="$HOME/.ghostlight-tunnel"
  mkdir -m 0700 "$dir"
  read -r -s -p 'Tunnel token: ' token
  printf '\n'
  test -n "$token"
  printf '%s' "$token" > "$dir/token"
  unset token
  chmod 0400 "$dir/token"
  sudo chown 65532:65532 "$dir/token"
  printf 'GHOSTLIGHT_TUNNEL_TOKEN_FILE=%s/token\n' "$dir"
)
```

Compose mounts the file read-only in `cloudflared` alone. With rootless Docker or user namespaces, grant read access to the host identity mapped to container UID 65532. Keep the parent directory private.

**Using the [install wizard](install.md#install-with-the-wizard)?** Enter just the absolute file path after the equals sign. The generated file includes the gateway configuration and connector. Follow the wizard’s startup commands, create your owner account and [route the hostname](#route-the-hostname). Skip the manual Compose settings below.

## Start Ghostlight

Put these settings in `.env` beside `compose.yaml`. Replace the hostname and use the absolute file path printed above. Use the exact HTTPS origin without a path or trailing slash.

```dotenv
ORIGIN=https://irc.example.org
GHOSTLIGHT_TUNNEL_TOKEN_FILE=/home/alice/.ghostlight-tunnel/token
GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.11
COMPOSE_FILE=compose.yaml:docs/compose.ghcr.yaml:docs/compose.cloudflare.yaml
```

For [Unraid](unraid.md), keep `GHOSTLIGHT_APPDATA` and insert `docs/compose.unraid.yaml` immediately before the tunnel file. Leave the `frontend` profile off. Use only one proxy override.

```sh
docker compose config --quiet
docker compose pull
docker compose up --no-build --detach --wait web
docker compose exec web node server/owner.ts --create
docker compose up --no-build --detach --wait
docker compose ps
```

To build from source, omit the GHCR file and image tag, skip the pull and replace `--no-build` with `--build`. Expect five healthy services (`web`, `irc`, `engine`, `gateway` and `cloudflared`) with no published ports. The connector should now show as healthy in Cloudflare.

## Route the hostname

1. Configure an HTTP-to-HTTPS redirect and [bypass caching](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/#bypass-cache) for this hostname. Leave response buffering and page rewriting off.
2. In the tunnel, choose **Routes → Add route → Published application**. Enter the same hostname as `ORIGIN`, leave the path empty and use **HTTP** with **`gateway:8080`**. This hop stays on a private Docker network. Preserve the browser's [Host header](https://developers.cloudflare.com/tunnel/reference/origin-parameters/#httphostheader).
3. Open `https://irc.example.org/healthz` on your own hostname and expect `{"ok":true}`. A signed-out request to `/api/state` should return HTTP 401. Sign in and check that `/api/events` stays open and delivers updates. If you enable Cloudflare Access, its policy also applies to shared links and these checks.

The gateway replaces `X-Real-IP` with [Cloudflare's client address](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip) for login rate limits. Keep the gateway private and avoid Workers that rewrite this header. For a 502, check the gateway health and service URL. For a 403, compare the hostname, `ORIGIN` and forwarded Host. The gateway and connector disable Docker logs to keep private URLs out of them.

To take the site offline while leaving IRC connected, run `docker compose stop cloudflared`. After rotating the token, replace the file with the same permissions and run `docker compose up --no-deps --force-recreate --detach --wait cloudflared`.
