# Friends and direct IRC

[Link servers and vote](https://ghostlight.chat/guides.html#friends) · [Welcome native IRC clients](https://ghostlight.chat/guides.html#direct) · [Community hosting](README.md) · [Installation](../docs/install.md)

Start with a working Ghostlight community. You can [link servers](#link-servers-with-friends),
welcome [native IRC guests](#direct-tls-guests) or do both. Both options
are off by default. Browser-only communities can link too.

Keep your existing Compose project name, environment, overlays and volumes.
Add the files below to the **public** project, after `demo/compose.yaml` and
`demo/managed.yaml` if used. Use the same files on future updates and when
stopping the project. Keep the gateway, daemon, engine, draft lab and
shared browser client on the same revision as the owner installation.
Replacing the owner’s IRC or engine service reconnects private networks.
Restarting the public stack ends guest sessions and requires members to sign
in again. Back up [accounts and keys](README.md#storage-and-upgrades) first.

## Direct TLS guests

Use `demo/direct.yaml` with UnrealIRCd, InspIRCd or Ergo. Point a DNS name
at the host and obtain a TLS certificate for that name. Put just
`fullchain.pem` and `privkey.pem` in a dedicated private directory outside
the checkout. The gateway must be able to read them as UID 1000. Use real
files or links whose targets are inside the mount. Keep your certificate
authority's account files and other domains out of this directory.

The standalone example binds a specific interface. Replace the documentation
address and paths. Allow inbound TCP on the selected port only for the
audience you intend to serve.

```sh
export GHOSTLIGHT_IRC_BIND=192.0.2.10
export GHOSTLIGHT_IRC_HOST=irc.example.org
export GHOSTLIGHT_IRC_PORT=6697
export GHOSTLIGHT_IRC_TLS_DIR=/srv/ghostlight-irc-tls
docker compose --env-file /dev/null -p ghostlight-stage \
  -f demo/compose.yaml -f demo/direct.yaml up --build --detach --wait
```

The standalone overlay starts the listener immediately. With managed
hosting, also include `demo/managed.yaml` before `demo/direct.yaml`.
Direct access starts **off** on managed installations, including upgrades.
Open **Settings → Server hosting**, enable local IRC, check **Allow direct
IRC over TLS** and save. The switch becomes
available after the gateway loads the TLS certificate and key. If the
switch stays unavailable after initial setup, check the hostname, port,
certificate files and permissions, then recreate the gateway. Turning it
off closes the listener and disconnects native IRC guests. Browser sessions
stay online. Stopping local IRC pauses the listener until you resume hosting.

Use a DNS record that reaches the gateway directly, bypassing HTTP proxies.
`GHOSTLIGHT_IRC_HOST` is the connection address displayed in Settings.
The gateway checks that the certificate covers this hostname. It may differ
from the advertised IRC name in `GHOSTLIGHT_SERVER_NAME`.
If the name also has an IPv6 address, set `GHOSTLIGHT_IRC_BIND6` to that
host address and append `-f demo/direct-ipv6.yaml` after the direct overlay.
This enables IPv6 on the public bridge. Recreating that network interrupts
public access. Check both address families before advertising the service.
Connect to the certificate hostname on the published port (default 6697)
with TLS verification on.
Leave SASL and the server password blank. Pick a free nickname. The gateway
joins the [welcome channel](README.md#server-identity-and-announcements)
automatically (default `#stage`). The listener checks for a renewed certificate pair every minute.
If loading it fails, the current certificate stays in use. Use a direct TCP
path so the gateway sees the real client address. A TCP proxy that hides
client addresses makes everyone share an address ban.

- These are live guests. They have no saved workspace or Ghostlight login.
  The gateway checks nickname reservations on this installation. It accepts
  ordinary chat, actions, private messages, joins, parts and lookups such
  as `/whois` and `/links`. UTF-8 messages are limited to 400 bytes,
  five per five seconds, in up to eight rooms. Raw operator commands,
  DCC and arbitrary IRC extensions are unavailable.
- The gateway handles TLS and authenticates the client to the private daemon
  with WEBIRC. Never publish the daemon's client port. Native guests share
  the 16 seats and 24 starts per minute with web users.
- Managed owners can see them under **Settings → Public accounts → Guests** with the
  **IRC client** label. Kicks and address bans apply at the gateway. Turning
  off local IRC disconnects them and prevents new sessions. Remove the
  overlay and recreate the gateway to close the listener completely.

## Link servers with friends

For a new network, use **automatic links**. Every server can relay IRC
traffic. Choose a trusted first host to coordinate applications and votes
over HTTPS. Its owner maintains the membership history and shared cloak keys.
Owners can join and vote in Settings or from the command line without exchanging files.
Existing [manual hub and leaf](#manual-hub-and-leaf-links) networks can
keep their current setup.

**Only link operators you trust with your users.** This forms one IRC
network. Live nicknames, channels, private messages and operator actions
can cross servers. Other operators can see IP addresses and issue network
bans. Tell existing members before linking, including people with saved
sessions that reconnect automatically. A new server joins the whole network.
Agree on membership and moderation with everyone before adding one.

Owners can also send [network-wide notices](README.md#server-identity-and-announcements)
to clients on all linked servers. Agree on when to use them.
Ghostlight accounts, passwords, saved workspaces and browser sessions stay
on the original host. Nickname reservations are local. A remote user can
already be using the nick a member wants. A nickname alone does not prove
someone's identity. An address ban in Public accounts applies to arrivals at
that gateway. Operators should coordinate network-wide action separately.

### Manage Friends in Settings

For a new managed installation, choose UnrealIRCd in **Settings → Server
hosting**. Add `-f demo/linking.yaml` after `-f demo/managed.yaml` in your
public Compose command. Keep your other overlays, including direct TLS if
used. This replaces the command-line setup below. Don't combine it with
`demo/friends.yaml` or `demo/hub.yaml`.

- Set `GHOSTLIGHT_SERVER_NAME` to your lowercase public name, for example
  `chat.example.org`, and `ORIGIN` to exactly `https://chat.example.org`
  with no trailing slash, port or path. Forward
  HTTPS POSTs to `/.well-known/ghostlight-friends` on the public gateway.
  The [community proxy](../deploy/nginx-community.conf.example) already
  does this. Keep request bodies out of proxy logs.
- Set `GHOSTLIGHT_HUB_BIND` to a local IPv4 address and `GHOSTLIGHT_LINK_HOST`
  to a DNS name that resolves directly to it, bypassing HTTP proxies.
  They default to `GHOSTLIGHT_IRC_BIND` and `GHOSTLIGHT_IRC_HOST` if set.
  Without a separate link hostname the server name must resolve directly.
  Both names must be lowercase, at most 63 characters each. Choose them
  before enabling linking. The generated identity stores both names.
  Allow TCP 6900 between peers in both directions. This port accepts only
  server links. Direct guest IRC is independent.
- Update the owner installation and rebuild the public project with
  `up --build --detach --wait`. Back up the private `link-data` and
  `link-runtime` volumes together, encrypted. They contain the server
  identity, keys and membership records. Keep them across upgrades.

**Toggling linking or changing membership restarts Local IRC and
disconnects local users.** Agree on a time for the deciding vote.

1. On each server, open **Settings → Friends → Enable server linking**.
   Review the change and confirm. The first owner uses **Copy name**
   to share the coordinator’s name with the next owner.
2. On the joining server, enter that name under **Friend’s server** and
   choose **Send request**. This form appears when your server is alone
   and has no outstanding proposals. Use **Cancel request** while waiting
   or **Reset request** after a request closes.
3. On each existing server, open **Requests → Verify server**. Check the
   server name, ID, link address and fingerprint with the applicant over a
   trusted channel. They can open **Your server details** to compare.
   Choose **Vote yes** or **Vote no**. The first owner can approve the
   second. Later changes require a strict majority of all current servers,
   including offline members. Both founders must approve a third server.
4. Check **Network servers**. **Linked** means the local daemon sees the
   server, possibly through another member. Preferred and backup routes
   describe the plan. Check live connections with **Refresh friends** or
   `/links` on Local IRC. The service checks for updates every 30 seconds.

To remove a server other than the coordinator, expand its entry, choose
**Propose removal** and vote separately under **Requests**. **Disable linking**
pauses linking on your own server and preserves membership.

### Before linking

The rest of this guide covers command-line installations. The managed
Friends service creates its own identity and handles updates automatically.

Choose UnrealIRCd on every host. Managed hosts running a different daemon
must stop local IRC and save the daemon choice before adding the overlay.

Use Node 24.12+ in the Node 24 line and OpenSSL 3 or newer on the Docker
hosts. Each owner runs the commands from their own checkout. Choose unique
lowercase DNS names and three-character server IDs starting with a digit.

Create each identity once. `GHOSTLIGHT_FRIENDS_DIR` must name a new directory
outside the checkout. Run the helper as the account whose files the
container can read as UID 1000. The helper creates a private directory
with mode 0700 and files with mode 0600. Never publish or commit this
directory. Keep an encrypted backup, including the private key, cloak keys
and configuration. The owner web application and public gateway never mount it.

### Set up automatic links

Each server needs a link address that resolves directly to a public IPv4
address. By default this is the server name. If your IRC name is also a
proxied website, set `GHOSTLIGHT_LINK_HOST=irc.example.org` when running
`init peer` to use a separate DNS-only address. The requested address
is part of the signed identity and is shown to voters. The coordinator
API still uses the server name over HTTPS.
Allow TCP 6900 **between all peers** in both directions. Restrict
incoming connections to their source addresses where possible. This TLS
port accepts only IRC server links. Keep the daemon's client listener
private. The coordinator also needs HTTPS on port 443 at the same name.
Keep system clocks synchronized for signed requests.

On the first host, create the network. Replace the sample names and
addresses throughout.

```sh
export GHOSTLIGHT_FRIENDS_DIR="$HOME/ghostlight-friends"
node scripts/friends.ts init peer west.example.org 1AA
```

On each other host, give the coordinator's name as the last argument.

```sh
export GHOSTLIGHT_FRIENDS_DIR="$HOME/ghostlight-friends"
node scripts/friends.ts init peer east.example.org 2BB west.example.org
```

On **every** host, add both overlays to the public project. The standalone
example below uses an address assigned to that host. For managed hosting,
keep your existing environment and insert `-f demo/managed.yaml` immediately
after `-f demo/compose.yaml`. Enable local IRC in **Settings → Server hosting**.

```sh
export GHOSTLIGHT_HUB_BIND=192.0.2.10
export GHOSTLIGHT_HUB_PORT=6900
docker compose --env-file /dev/null -p ghostlight-stage \
  -f demo/compose.yaml -f demo/friends.yaml -f demo/hub.yaml up --build --detach --wait
```

On the coordinator, add this location to the HTTPS server block in nginx
on the same host. Use a trusted certificate for the coordinator name.
Check the configuration with `nginx -t` before reloading. Keep the upstream
port on loopback and exclude the endpoint from caching and body logging.

```nginx
location = /.well-known/ghostlight-friends {
    client_max_body_size 64k;
    access_log off;
    proxy_set_header Host $host;
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_pass http://127.0.0.1:8790;
}
```

Run the watcher continuously on **each** host, starting with the coordinator.
Use a process supervisor with the same user, repository working directory
and `GHOSTLIGHT_FRIENDS_DIR` as above. Set that variable for each new shell
you use for operator commands too.

```sh
node scripts/friends.ts watch
```

### Request membership and vote

On the joining host, submit a signed request. Anyone who knows the
coordinator name can apply. A signature alone doesn't verify who owns
the server name.

```sh
node scripts/friends.ts request
node scripts/friends.ts status
```

On each existing server, run `status`. Compare the applicant's name, server
ID, optional link address and public key fingerprint with the owner over a trusted channel. Replace
`PROPOSAL` with the displayed proposal ID. Use `no` to oppose the change.

```sh
node scripts/friends.ts status
node scripts/friends.ts vote PROPOSAL yes
```

Each existing server gets one vote. The applicant's request records their
consent. The first owner approves the second server. After that, a strict
majority of **all current servers** must agree. Offline servers still count
toward the total.
Both founders must approve a third server. Two of three can approve a
fourth. A tie never passes. Proposals expire after 24 hours. When membership
changes, review any remaining proposals again. They get new IDs and votes
start over.

Each peer checks the signed approvals before applying a new membership.
The coordinator encrypts the shared cloak keys for each member's public
key. Private keys stay on their original hosts. **Membership changes restart
UnrealIRCd and disconnect local users** as each watcher applies the update.
Schedule the deciding vote accordingly.

### Check routing and remove a server

The watcher polls about every 30 seconds. Run `node scripts/friends.ts sync`
for an immediate refresh. Check `node scripts/friends.ts status` for proposed
routes and `/links` in Local IRC for live connections. Confirm channel chat
and a private message between consenting test users on different servers.

Up to nine members can participate. Each measures TLS connection times to
the other members about every five minutes. Peers use these measurements
to choose a tree with low total link cost and alternate connections for
splits. Route updates preserve healthy links, so live connections may
differ from the preferred tree. The coordinator can relay traffic like any
other peer. If its API goes offline, existing peers keep their last applied
configuration. Restore the coordinator to resume voting and updates.

If synchronization keeps failing, run `sync` in the foreground for the
diagnostic. An interrupted write can leave `.voting` or `.updating` in the
private directory. Stop the watcher and verify no helper process is still
running before removing a stale lock. Run `sync` again and restart the watcher.

To remove a member other than the coordinator, propose the change on any
member and vote on the resulting ID using the same procedure as above.
Proposing a removal does not cast a vote.

```sh
node scripts/friends.ts propose-remove east.example.org
node scripts/friends.ts status
```

The same majority applies, so a two-server network needs both votes.
Removal rotates the cloak keys. Check that every remaining host has synced
and verify `/links`. An offline watcher can leave an old link authorized.
For immediate isolation, block the departing server at the firewall and
disconnect active links on each affected host.

To leave independently, stop the watcher, omit both linking overlays and
recreate the public services. Close the link port and remove the HTTPS
location if you hosted it. Keep the account and key volumes. To change
coordinators or move from manual links, agree on a maintenance window,
back up the old directories and start a new network with fresh directories.

## Manual hub and leaf links

This older mode uses files and a fixed hub. Only the hub needs an incoming
server port. Up to eight leaves dial the hub, whose owner approves them
individually. These networks have no watcher or majority votes.
Follow [Before linking](#before-linking) and make sure every leaf can
resolve and reach the hub.

### Pair two installations

On the hub host run

```sh
export GHOSTLIGHT_FRIENDS_DIR="$HOME/ghostlight-friends"
node scripts/friends.ts init hub hub.example.org 1AA
```

On the friend's host run

```sh
export GHOSTLIGHT_FRIENDS_DIR="$HOME/ghostlight-friends"
node scripts/friends.ts init leaf east.example.org 2BB
```

Send only the leaf's `request.json` to the hub owner using an authenticated
channel. Keep exchange files outside Git. On the hub, inspect the request
and compare its name, ID and public key fingerprint with the leaf owner's
`node scripts/friends.ts show` over a separate trusted channel. Approve only
after they match.

```sh
node scripts/friends.ts inspect "$HOME/request.json"
node scripts/friends.ts approve east.example.org "$HOME/request.json" "$HOME/east-invite.json"
```

Send the resulting invitation privately to that leaf. The shared network
cloaking keys inside it are encrypted for that leaf's key. On the leaf,
inspect it and independently verify the hub fingerprint before joining.

```sh
node scripts/friends.ts inspect "$HOME/east-invite.json"
node scripts/friends.ts join hub.example.org "$HOME/east-invite.json"
```

A custom hub TCP port can be given as the last argument to `join`.
The two sides [pin each other's TLS public keys](https://www.unrealircd.org/docs/Linking_servers).
No private keys or browser passwords change hands. Repeat the leaf steps
and hub approval for each friend, using a new filename for each invitation.

### Start and verify

On the hub, allow the selected TCP port from your friends' hosts. The
[servers-only listener](https://www.unrealircd.org/docs/Listen_block) accepts
TLS links on port 6900 inside the container. It does not take user logins.
Replace the example host address. The standalone hub command is

```sh
export GHOSTLIGHT_HUB_BIND=192.0.2.10
export GHOSTLIGHT_HUB_PORT=6900
docker compose --env-file /dev/null -p ghostlight-stage \
  -f demo/compose.yaml -f demo/friends.yaml -f demo/hub.yaml up --build --detach --wait
```

On each leaf use

```sh
docker compose --env-file /dev/null -p ghostlight-stage \
  -f demo/compose.yaml -f demo/friends.yaml up --build --detach --wait
```

The friends overlay adds a Docker network so the daemon can dial the hub.
Use `-f demo/direct.yaml` as well if you want native guests. On a managed
installation enable local IRC under **Settings → Server hosting**. Run
`node scripts/friends.ts show` for configured peers and `/links` in
Local IRC for live membership. Check a channel and a private message
between two consenting test users. If the hub goes offline, each server
continues locally until it reconnects. Nick and channel conflicts can arise
when servers rejoin.

### Remove a friend

On the hub run `node scripts/friends.ts remove east.example.org`. On the
departing leaf run `node scripts/friends.ts remove hub.example.org`.
**Apply the change on the hub even if the leaf is offline.** After a
membership edit, run the same Compose command on each changed host with
`up --detach --wait --force-recreate unrealircd gateway` in place of
`up --build --detach --wait`. This disconnects existing sessions and links.
Editing files alone leaves a live link active. Check `/links` again.

Removing the pin blocks that identity from reconnecting. A former operator
may still know the network's cloak keys. If trust has changed, initialize
new private directories and pair the remaining servers again, then switch
to them together. Use this process before the ten-year link certificates
expire or after losing a private key. To return to standalone hosting, omit
both linking overlays and recreate the public services. Keep the account and
key volumes.
