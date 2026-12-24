# Use Ghostlight on a LAN or VPN

[Ghostlight](../README.md) · [Installation](install.md) · [Unraid](unraid.md)

Use one HTTPS address for your private workspace across devices. This setup runs four services for one owner. Leave [community hosting](../demo/README.md) and the `frontend` profile off.

Point a local DNS name such as `chat.example.org` at your proxy. Use a certificate trusted by every device. **Restrict access to your LAN or VPN** at the firewall or proxy, including IPv6 and any public listeners. DNS alone cannot enforce this. Leave router port forwarding off.

## Choose the upstream

| Where the proxy runs | Route every path to |
| --- | --- |
| Nginx Proxy Manager in Docker on the Ghostlight host | `http://ghostlight-owner:8080` over the dedicated network below |
| A proxy installed directly on the Ghostlight host | `http://127.0.0.1:8787` with the base file and [HTTPS settings](install.md#use-https). Substitute your `WEB_PORT` if changed. |
| A separate machine or VM | A private authenticated tunnel to the Ghostlight host or a verified TLS upstream restricted to the proxy. Protect passwords and session cookies on this hop. |

Inside a container, `127.0.0.1` refers to that container. The [Nginx Proxy Manager networking approach](https://nginxproxymanager.com/advanced-config/) below keeps Ghostlight’s web port off the LAN.

## Connect the two Compose projects

On the shared Docker host, run `docker network create ghostlight-edge` once. In the **proxy project**, add the network to the proxy service only. Keep its current name and networks, including the database connection. Apply during a proxy maintenance window.

```yaml
services:
  app:
    networks:
      - default
      - ghostlight_edge
networks:
  ghostlight_edge:
    external: true
    name: ghostlight-edge
```

In **Ghostlight**, use Compose 2.24.4 or newer. Start from current source for the [privacy and restore fixes](../CHANGELOG.md) added after Beta 9. On a fresh machine, run the following commands in a private terminal.

```sh
git clone https://github.com/wjrus/ghostlight.git
cd ghostlight
```

Select the [proxy override](compose.cloud.yaml) in `.env` beside `compose.yaml` before starting. Use your hostname without a path or trailing slash.

```dotenv
ORIGIN=https://chat.example.org
GHOSTLIGHT_PROXY_NETWORK=ghostlight-edge
COMPOSE_FILE=compose.yaml:docs/compose.cloud.yaml
```

- **Beta 9 standalone download.** [Verify the release files](install.md#self-host-the-beta). Save [the proxy override from main](https://raw.githubusercontent.com/wjrus/ghostlight/main/docs/compose.cloud.yaml) as `compose.cloud.yaml` beside `docker-compose.yml`. Review it and confirm it includes `ghostlight-owner`. Set `COMPOSE_FILE=docker-compose.yml:compose.cloud.yaml`. The base file still builds the pinned release.
- **[GHCR images](images.md) or [Unraid](unraid.md).** Keep your base, image and storage files in their original order. Append the proxy override last. For a Beta 9 checkout, use the separate copy above and append `:compose.cloud.yaml`. Beta 9’s bundled override only supplies the service name `web`.
- **Existing installation.** Use the [web-only update](#change-an-existing-installation) below.

Inspect `docker compose config` privately. Only `web` should join the proxy network. No service should publish host ports. For a fresh installation, run the following in a private terminal. For [prebuilt images](images.md#install-from-a-published-tag), replace the first command with the pull and start commands.

```sh
docker compose up --build --detach --wait
docker compose ps
docker compose exec web node server/owner.ts --create
```

## Configure Nginx Proxy Manager

Add a **Proxy Host** for your exact hostname. Select **http**, forward to **ghostlight-owner** on port **8080**, turn **Cache Assets** off and enable **Force SSL** with your certificate. Use the default location for the whole site. Preserve the browser’s `Host`, `Origin` and cookies. Ghostlight uses server-sent events, so WebSocket support is optional.

For LAN devices connecting **directly** to Nginx Proxy Manager with trusted container loopback, use these per-host **Advanced** settings.

```nginx
access_log off;
client_max_body_size 8m;
proxy_request_buffering off;
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 75s;
set_real_ip_from 127.0.0.1;
```

Check your installed version and any custom locations.

- **Private URLs.** Nginx Proxy Manager 2.17.1’s [host template](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/backend/templates/proxy_host.conf) and [access log format](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/docker/rootfs/etc/nginx/conf.d/include/log-proxy.conf) can record searches, chat names and working file links. Disable [access logging](https://nginx.org/en/docs/http/ngx_http_log_module.html#access_log) for this host. Restrict error logs, analytics and upstream collectors separately.
- **Live updates.** Disable [proxy buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) for the event stream and allow request bodies up to 8 MiB for uploads and restores.
- **Client addresses.** Ghostlight uses `X-Real-IP` for sign-in limits over HTTPS. The [proxy defaults](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/docker/rootfs/etc/nginx/nginx.conf#L50-L59) trust broad private ranges and [forward the resulting address](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/docker/rootfs/etc/nginx/conf.d/include/proxy.conf). The last directive replaces the [inherited trust list](https://github.com/nginx/nginx/blob/master/src/http/modules/ngx_http_realip_module.c#L444-L459) for this host. If another proxy sits in front, [trust only its addresses](https://nginx.org/en/docs/http/ngx_http_realip_module.html) and ensure it overwrites client-supplied address headers.

## Verify access

1. Check `docker compose ps` for four healthy services. From a second device, check the certificate, sign-in page, a **200** from `/healthz` and a **401** from `/api/state` while signed out. Health skips the host check. Confirm outside access is blocked.
2. Sign in. Leave the tab open for 90 seconds and check that changes from a second browser appear without reloading. Register passkeys on the hostname you plan to keep.
3. Search for a harmless test phrase and privately confirm it stayed out of proxy logs. Check that the proxy reports the correct client address. Try an image over 1 MiB, check the link’s hostname and expire it. A fresh request should return **404**. Anyone who can reach the host and has a valid link can open it.

LAN access applies to the browser. External IRC profiles still require publicly routable servers.

## Multiple installations

Give each owner a separate hostname, Compose project name, data and key volumes, and proxy network. When one proxy serves several installations, also set a unique `GHOSTLIGHT_PROXY_ALIAS` such as `ghostlight-second` in each project’s `.env` and use that name as its upstream. Check the name resolves only to the intended service from the proxy. [Docker service names](https://docs.docker.com/compose/how-tos/networking/) such as `web` remain available.

## Change an existing installation

Record the [running project name and mounts](install.md#upgrading-an-existing-installation), [back up the data and both keys](install.md#back-up-and-restore), and keep the old proxy and Compose settings for rollback. Check the merged configuration before applying the change. To change only the origin and proxy network on the same build, use `docker compose up --no-build --no-deps --detach --wait web`. IRC stays connected. If setup appears unexpectedly, stop and check the project name and storage. Keep the same overrides on future upgrades.
