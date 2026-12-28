# Reach Ghostlight from outside your LAN with Nginx Proxy Manager

[Ghostlight](../README.md) · [Installation](install.md) · [Unraid](unraid.md)

If your gateway already forwards **TCP 443** to [Nginx Proxy Manager](https://nginxproxymanager.com/guide/) (NPM), keep that rule. Add a hostname for Ghostlight alongside your other Proxy Hosts. NPM handles HTTPS and chooses the app by hostname.

```text
Phone on cellular → gateway, TCP 443 → NPM, 192.168.1.10:443
                                        ├─ chat.example.org  → Ghostlight, 192.168.1.20:8787
                                        └─ music.example.org → another app on the LAN
```

Replace the example addresses with yours. The sign-in page is public, and your workspace still requires the owner account. Anyone with a valid shared image or paste link can open it. Leave the optional `frontend` profile off. Hosting guests or members requires a [separate community project](../demo/README.md).

## Set up the public address

1. Give NPM and Ghostlight stable LAN addresses. Point the public DNS **A** record for `chat.example.org` at your gateway’s public IPv4 address. Use dynamic DNS if it changes. Publish **AAAA** only if IPv6 traffic reaches NPM on 443 and your IPv6 firewall protects the backends.
2. Forward WAN **TCP 443** to **192.168.1.10:443** once for all the virtual hosts. Never forward NPM’s admin port (normally 81) or Ghostlight’s HTTP port (8787) to the Internet. No inbound IRC ports are needed. If your ISP blocks inbound connections, consider [Cloudflare Tunnel](cloudflare.md).
3. If you forward only 443, select an existing certificate covering `chat.example.org` or use NPM’s [DNS challenge](https://nginxproxymanager.com/certbot/) with narrowly scoped DNS credentials for issuance and renewal. [HTTP-01 validation](https://letsencrypt.org/docs/challenge-types/) needs public TCP 80 forwarded to NPM. With 80 closed, open `https://chat.example.org` directly.

## Choose the upstream

The [install wizard](install.md#install-with-the-wizard) includes the upstream settings in one file. Follow the firewall or shared network instructions below, skip the checkout, `.env` and overrides, then start Ghostlight with the wizard’s commands and [configure NPM](#configure-nginx-proxy-manager).

Use Docker Compose 2.24.4 or newer. For a new source installation, clone the repository and work in its root. For an [existing installation](#change-an-existing-installation), keep your current directory, project name and volumes.

```sh
git clone https://github.com/wjrus/ghostlight.git
cd ghostlight
```

Choose **one** upstream. For [separate LAN machines](#npm-on-another-lan-machine), use Ghostlight’s private IP and port. On [one Docker host](#connect-the-two-compose-projects), use a shared Docker network. In both cases, `ORIGIN` is the exact public HTTPS address you enter in the browser, without a path or trailing slash.

### NPM on another LAN machine

With a wizard file, go directly to the firewall step marked **Before starting**.

The default web port listens on loopback. Use [compose.lan.yaml](compose.lan.yaml) to [replace that binding](https://docs.docker.com/reference/compose-file/merge/#replace-value) with one on the **Ghostlight machine’s** private address. Never use `0.0.0.0` or a public address here. Put these settings in `.env` beside `compose.yaml`.

```dotenv
ORIGIN=https://chat.example.org
GHOSTLIGHT_LAN_IP=192.168.1.20
WEB_PORT=8787
COMPOSE_FILE=compose.yaml:docs/compose.lan.yaml
```

**Before starting**, allow only NPM’s source address (here `192.168.1.10`) to reach TCP 8787 on the Ghostlight machine. Ghostlight trusts the proxy to set the client address. Enforce this with a firewall that filters Docker-published traffic or a network rule on the path between the hosts.

Binding a [published port](https://docs.docker.com/engine/network/port-publishing/) to one interface still allows connections from other clients. [Docker can bypass ordinary ufw rules](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw). Devices on the same subnet can reach each other without passing through the gateway.

NPM sends HTTP to `192.168.1.20:8787`. This hop carries passwords and session cookies in cleartext. Use a trusted, isolated network for it. On a shared or untrusted LAN, use an authenticated encrypted tunnel between the hosts and bind the port to the tunnel address instead.

### Connect the two Compose projects

If NPM and Ghostlight run in Docker **on the same host**, use a [dedicated Docker network](https://nginxproxymanager.com/advanced-config/) and skip the LAN port binding. Create the network once with `docker network create ghostlight-edge`. In the NPM project, add it to the proxy service only. Keep the existing networks and database connection. Apply this change during a proxy maintenance window.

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

For manual installations, select the [shared network override](compose.cloud.yaml) in Ghostlight’s `.env`. The wizard includes this network in the download.

```dotenv
ORIGIN=https://chat.example.org
GHOSTLIGHT_PROXY_NETWORK=ghostlight-edge
COMPOSE_FILE=compose.yaml:docs/compose.cloud.yaml
```

NPM can now use `ghostlight-owner:8080` when Ghostlight starts. Only `web` joins this network. No Ghostlight port is published on the host. A proxy installed directly on the Ghostlight host outside Docker can instead use the [default loopback binding](install.md#use-https).

## Start Ghostlight

- **[Standalone download](install.md#self-host-the-beta)** — Download the raw [LAN](compose.lan.yaml) or [shared network](compose.cloud.yaml) YAML file and save it beside `docker-compose.yml`. Use `COMPOSE_FILE=docker-compose.yml:compose.lan.yaml` for separate machines or `COMPOSE_FILE=docker-compose.yml:compose.cloud.yaml` on a shared Docker host.
- **[GHCR images](images.md) or [Unraid](unraid.md)** — Keep the base, image and storage files in their original order. Append the chosen proxy file last. If your release predates [compose.lan.yaml](compose.lan.yaml), save that file under `docs/` in the checkout first.

Inspect `docker compose config` privately. For separate machines, check for exactly one binding from `192.168.1.20:8787` to container port 8080. For the shared network, check for no published ports. For a fresh install, run these commands in a private terminal **before enabling the public Proxy Host**. For prebuilt images, use the [pull and start commands](images.md#install-from-a-published-tag) in place of the first command.

```sh
docker compose up --build --detach --wait
docker compose ps
docker compose exec web node server/owner.ts --create
```

Expect three healthy services on Beta 11 (`web`, `irc` and `engine`). A wizard file pinned to Beta 10 also runs `lab`. Create the owner only once. If using the LAN binding, confirm that NPM can reach `http://192.168.1.20:8787/healthz` and another LAN device cannot.

## Configure Nginx Proxy Manager

In **Hosts → Proxy Hosts**, add a Proxy Host. Use the default location for the whole site. Leave the other virtual hosts unchanged.

| Setting | Separate LAN machines | Shared Docker host |
| --- | --- | --- |
| Domain Names | `chat.example.org` | `chat.example.org` |
| Scheme | `http` | `http` |
| Forward Hostname / IP | `192.168.1.20` | `ghostlight-owner` |
| Forward Port | `8787` or your `WEB_PORT` | `8080` |
| Cache Assets | Off | Off |
| SSL | Select the certificate and enable **Force SSL** | Same |

Preserve the browser’s `Host`, `Origin` and cookies. Ghostlight uses server-sent events, so WebSocket support is optional. For NPM receiving connections directly through a port forward, use these per-host **Advanced** settings.

```nginx
access_log off;
client_max_body_size 8m;
proxy_request_buffering off;
proxy_buffering off;
proxy_cache off;
proxy_read_timeout 75s;
set_real_ip_from 127.0.0.1;
```

- **Private URLs and live updates.** The [NPM host template](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/backend/templates/proxy_host.conf) enables access logs. [Disable them](https://nginx.org/en/docs/http/ngx_http_log_module.html#access_log) for this host to keep searches, chat names and shared links private. Restrict error logs and external collectors too. Turning off [response buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) keeps events flowing. The body limit allows uploads and restores up to 8 MiB.
- **Client addresses.** Ghostlight uses `X-Real-IP` for sign-in limits. A port forward does not add trusted HTTP headers. NPM 2.17.1 [trusts broad private ranges](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/docker/rootfs/etc/nginx/nginx.conf#L50-L59) and [forwards the resulting address](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.17.1/docker/rootfs/etc/nginx/conf.d/include/proxy.conf). The last directive [replaces that inherited trust list](https://github.com/nginx/nginx/blob/master/src/http/modules/ngx_http_realip_module.c#L444-L459) for this host. It assumes trusted container loopback. If another HTTP proxy sits in front, [trust only its addresses](https://nginx.org/en/docs/http/ngx_http_realip_module.html) and ensure it overwrites incoming address headers. Check your installed version and custom locations.

## Verify access

1. **Turn off Wi-Fi and VPN on your phone.** Open `https://chat.example.org` over cellular. Check the certificate and Ghostlight sign-in screen. While signed out, expect **200** from `/healthz` and **401** from `/api/state`. Health alone skips the host check. Confirm your other virtual hosts still work.
2. **Try the same URL on Wi-Fi.** If it only works away from home, use [split DNS](https://docs.netgate.com/pfsense/en/latest/nat/reflection.html#split-dns) to point the hostname at NPM’s LAN address (`192.168.1.10`) inside your network, or enable NAT loopback on the gateway. Keep `ORIGIN` unchanged.
3. Sign in. Leave the tab open for 90 seconds and check that changes from another browser appear without reloading. Verify client addresses and confirm a harmless search stays out of access logs. Try an image over 1 MiB, check the link uses the public hostname and expire it. A fresh request should return **404**.

A **502** usually means NPM cannot reach the upstream. Check the selected IP, port, firewall and Docker network. Inside NPM’s container, `127.0.0.1` refers to NPM itself. For **Unexpected host or origin**, compare the public address with `ORIGIN` and check Host forwarding.

## Multiple installations

Give each owner a separate hostname, Compose project and volumes. On a shared Docker host use a dedicated network per installation and set a unique `GHOSTLIGHT_PROXY_ALIAS` such as `ghostlight-second` in each project’s `.env`. Use that alias in NPM. For LAN bindings on one machine, choose a different `WEB_PORT` for each installation.

## Change an existing installation

Record the [running project name and mounts](install.md#upgrading-an-existing-installation), [back up the data and both keys](install.md#back-up-and-restore), and keep the old proxy and Compose settings for rollback. Check the merged configuration before applying the change. To change only the origin and proxy settings on the same build, use `docker compose up --no-build --no-deps --detach --wait web`. IRC stays connected.

If setup appears unexpectedly, stop and check the project name and storage. After a hostname change, sign in with your password and register passkeys and notifications at the new address. Keep the same overrides on future upgrades.
