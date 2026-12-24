# Run Ghostlight on a managed Compose host

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

Use your provider’s HTTPS hostname and certificate for the private owner workspace. You can skip buying a domain or running your own reverse proxy. [Community hosting](../demo/README.md) requires a separate public project and routing.

## Check the plan

Choose an always-on Linux host with Docker Compose 2.24.4 or newer, support for [Compose overrides](https://docs.docker.com/reference/compose-file/merge/#reset-value) and an existing private proxy network. The platform must allow IRC traffic, including outbound TCP to your server’s port (usually 6697), DNS and outbound HTTPS. Serverless hosts and plans that sleep when the browser closes will disconnect IRC.

Keep one copy of each service on the same machine. The containers share local Docker volumes for SQLite and Unix sockets. Their four memory limits total 1,472 MiB. Allow extra memory for the host and builds. Monitor free disk space, especially with permanent channel logs. If the platform cannot preserve volumes, sandbox restrictions or private networking, use the [single-server installation](install.md).

## Create the app

1. Connect [the repository](https://github.com/wjrus/ghostlight) to a Compose project. Pin a revision containing this guide. From the repository root, select [compose.yaml](../compose.yaml) first and [docs/compose.cloud.yaml](compose.cloud.yaml) second. Leave the optional `frontend` profile off.
2. Reserve the provider’s HTTPS address. Set these **Compose variables** before deployment, replacing both examples. Use the exact origin without a path or trailing slash. Choose an existing private network dedicated to this app and the platform proxy.

   ```dotenv
   ORIGIN=https://chat.apps.example.org
   GHOSTLIGHT_PROXY_NETWORK=private-app-proxy
   ```

3. Route all paths to **`http://ghostlight-owner:8080`** on that network. Existing routes to `http://web:8080` still work where the service name is unique. For a proxy serving multiple installations, [give each one a distinct alias](lan.md#multiple-installations). Preserve the original `Host` and overwrite `X-Real-IP` with the client address. Stream `/api/events` without buffering, allow 8 MiB uploads, and disable caching and access logs for private URLs. The override removes host port bindings. Only `web` joins the proxy network.
4. Deploy with builds enabled. If you have a [published image tag](images.md), you can instead put `docs/compose.ghcr.yaml` between the base and cloud files, set `GHOSTLIGHT_IMAGE_TAG` and use the platform’s pull-only mode.
5. Check that `web`, `irc`, `engine` and `lab` are healthy. Visit `/healthz` on the public hostname and expect `{"ok":true}`. A signed-out request to `/api/state` should return HTTP 401.

To check the merged configuration locally, export the same variables and run this from the repository root.

```sh
docker compose -f compose.yaml -f docs/compose.cloud.yaml config
```

## Create the owner

Open a **private, unrecorded interactive terminal** in the running `web` container. Run `node server/owner.ts --create`, enter a password of at least 12 characters twice, then sign in at the HTTPS address. Keep the password out of build variables and logs.

If only non-interactive commands are available, use a trusted local terminal with an authorized remote Docker context. Set `CONTEXT` and `WEB_CONTAINER` to the matching context and running web container name. The redirection must happen on your own computer.

```sh
private=$(mktemp -d) &&
  (umask 077; docker --context "${CONTEXT:?}" exec "${WEB_CONTAINER:?}" node server/owner.ts --setup-html > "$private/start.html") &&
  printf 'Open %s/start.html on this computer\n' "$private"
```

Open the file locally, choose your password and delete the file. It contains a one-use secret.

## Keep the installation

Preserve the project name and named volumes across [upgrades](install.md#upgrading-an-existing-installation). When moving to Ghostlight, set `GHOSTLIGHT_PROXY_NETWORK` to the existing private network. Back up `data` consistently with SQLite and protect the matching `keys` and `notifications` separately. See [operations](operations.md) for backup and restore. Build updates before replacing services. Avoid overlapping deployments that could start two IRC clients. Replacing `irc` or `engine` reconnects IRC. A web-only update can leave both running.

For a gateway error, check that the proxy and `web` share the network named in `GHOSTLIGHT_PROXY_NETWORK`. The proxy must use port 8080 inside that network. For a host error, compare the exact browser address with `ORIGIN` and check Host forwarding. See [common problems](install.md#troubleshooting).
