# Friends and direct IRC

[Community hosting](README.md) · [Installation](../docs/install.md)

Start with a working Ghostlight community. These two options are independent.
You can link browser-only communities, welcome native IRC guests on a single
server, or do both. Neither option opens a port on a default installation.

Keep your existing Compose project name, environment, overlays and volumes.
Add the files below to the **public** project, after `demo/compose.yaml` and
`demo/managed.yaml` if used. Use the same files on future updates and when
stopping the project. Rebuild the gateway, daemon and shared browser client
together. Updating the owner installation for this version reconnects IRC.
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
export GHOSTLIGHT_IRC_PORT=6697
export GHOSTLIGHT_IRC_TLS_DIR=/srv/ghostlight-irc-tls
docker compose --env-file /dev/null -p ghostlight-stage \
  -f demo/compose.yaml -f demo/direct.yaml up --build --detach --wait
```

Connect to the certificate hostname on port 6697 with TLS verification on.
Leave SASL and the server password blank. Pick a free nickname and join
`#stage`. The listener checks for a renewed certificate pair every minute.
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
- Managed owners can see them under **Public accounts → Guests** with the
  **IRC client** label. Kicks and address bans apply at the gateway. Turning
  off local IRC disconnects them and prevents new sessions. Remove the
  overlay and recreate the gateway to close the listener completely.

## Link servers with friends

One UnrealIRCd server acts as the **hub**. Up to eight others, called
**leaves**, each dial that hub. Only the hub needs an incoming server port.
Choose UnrealIRCd before adding the overlay. Managed hosts must stop local
IRC and save the daemon choice first if they use a different server.

**Only link operators you trust with your users.** This forms one IRC
network. Live nicknames, channels, private messages and operator actions
can cross servers. Other operators can see IP addresses and issue network
bans. Tell existing members before linking, including people with saved
sessions that reconnect automatically. A new leaf joins the whole network.
Agree on membership and moderation with everyone before adding one.

Ghostlight accounts, passwords, saved workspaces and browser sessions stay
on the original host. Nickname reservations are local. A remote user can
already be using the nick a member wants. A nickname alone does not prove
someone's identity. An address ban in Public accounts applies to arrivals at
that gateway. Operators should coordinate network-wide action separately.

### Pair two installations

Use Node 24.12+ in the Node 24 line and OpenSSL 3 or newer on the Docker
hosts. Each owner runs the commands from their own checkout. Choose unique
lowercase DNS names and three-character server IDs starting with a digit.
The hub name must resolve to its reachable address from every leaf.

Create each identity once. `GHOSTLIGHT_FRIENDS_DIR` must name a new directory
outside the checkout. Run the helper as the account whose files the
container can read as UID 1000. The helper creates a private directory
with mode 0700 and files with mode 0600. Never publish or commit this
directory. Keep an encrypted backup, including the private key, cloak keys
and configuration. The owner web application and public gateway never mount it.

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
