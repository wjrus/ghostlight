# Host a Ghostlight community

See [Host a community](https://ghostlight.chat/guides.html#host) for the owner and guest walkthrough. This guide covers Docker, network configuration and operations.

The public gateway redirects `/` to the IRC entrance at `/chat` and preserves
sign-in and signup links. Both the standalone and managed servers serve chat
only. The Ghostlight project website requires the separate `demo/website.yaml`
overlay. Omit it when hosting your own community.

Visitors can join your welcome channel (default `#stage`) as guests, sign up from chat, save their settings
and stay connected while away. Guests and members use only your
local IRC server. Choose [UnrealIRCd](https://www.unrealircd.org/),
[InspIRCd](https://www.inspircd.org/) or [Ergo](https://ergo.chat/).
Each visitor gets an isolated EPIC5 process. Your private Ghostlight keeps its own accounts,
scripts, history and access to other IRC networks.

For regular IRC clients, enable [direct TLS guests](friends.md#direct-tls-guests).
To share a real IRC network with other owners, [set up Friends in Settings](friends.md#manage-friends-in-settings).
Every peer can relay traffic. Each existing server’s owner gets one vote on new servers.
Both features are optional and independent.

## Start a server from your settings

Use a source checkout and a local Docker daemon with Compose 2.24.4 or newer
that supports [`!override`](https://docs.docker.com/reference/compose-file/merge/#replace-value).
The public service runs as a separate `ghostlight-stage` Compose project.
The owner switch controls the IRC daemon and public access. You only need
to install the containers once.

1. Set `HOSTING=1` in the private installation’s `.env`. Follow the
   [installation instructions](../README.md#run-your-own) for a new owner
   account. For an existing source installation on this version, apply the
   setting with `docker compose up --build --detach --wait --no-deps irc web`.
   This restarts your private IRC service and reconnects its networks.
   Choose a suitable time and keep the existing project name and volumes.
2. From the repository root, start the public services. The default private
   project is named `ghostlight`. If yours is different, substitute its
   actual hosting volume for `ghostlight_hosting`. If the optional
   [separate frontend](../docs/operations.md#add-community-hosting) already
   uses port 8788, change both occurrences of 8788 below to 8789.

   ```sh
   HOSTING_VOLUME=ghostlight_hosting STAGE_PORT=8788 \
   ORIGIN=http://127.0.0.1:8788 TRUSTED_PROXY= \
   docker compose --env-file /dev/null -p ghostlight-stage \
     -f demo/compose.yaml -f demo/managed.yaml up --build --detach --wait
   ```

3. In your private Ghostlight, choose **Host a community → Open Server hosting**
   at first sign-in or **Settings → Server hosting** later. If you still see
   **Set up community hosting**, check steps 1 and 2 and sign back in. Choose an
   **IRC daemon** and check **Enable local IRC**. UnrealIRCd is the default.
   To let guests create persistent accounts, check **Allow public signups**.
   Choose **Save changes**. Open the public link to try it.
4. Select **Choose a nickname** during first run or **Add network → Local IRC**
   later. Enter your nickname and choose **Connect**. If Local IRC was
   already enabled, first run takes you straight to the nickname form.
   While Local IRC is off, you can **Save a profile for later**.

For a public installation, set `GHOSTLIGHT_SERVER_NAME=chat.example.org`
in the public Compose environment before starting the stack. Use your
own lowercase DNS name, up to 63 characters. This is the IRC identity
shown in `/whois`, `/links` and Server hosting. Local development defaults
to `irc.localhost`. Linked servers use the name in their generated identity.
If you also set the variable on a linked server, the two must agree.
Changing the name recreates the IRC daemon and disconnects local users.
The private TLS address stays the same.

On a fresh managed installation, Local IRC, signups and direct TLS access
start off. [Member features](#member-access) start on. Pausing signups
keeps guests and existing members online. Turning off the server disconnects
everyone on the public instance and ends public browser sessions. Saved accounts
remain available. The public gateway stays up so you can enable IRC again.
The private client keeps running.

Before switching daemons, use **Settings → Friends → Disable linking**
if linked, or remove any manual link configuration.
Clear **Enable local IRC** and save. Choose another
daemon, re-enable local IRC and save again. This starts a fresh IRC server.
Channel modes, operator status and topics may change. Ghostlight keeps
accounts, settings, saved rooms and chat history, and reconnects active
accounts. Only one daemon runs at a time. The Compose service keeps its
original name, `unrealircd`, for all three options.

Use **both Compose files** for every managed update or restart. The project
uses the same persistent volumes as the standalone demo below. Starting it
with just the base file removes owner control and runs the standalone daemon
unconditionally. To stop the managed containers, repeat step 2 with
`down` in place of `up --build --detach --wait`. Keep the volumes.

The private `web` and `irc` services mount the `hosting` volume read-only.
The web service sends settings through a Unix socket. The IRC service uses
a private HTTP CONNECT request on that socket for the built-in network
only. The public gateway handles TLS and WEBIRC for this connection.
Other networks continue using the private client’s own connection path.
A separate in-memory volume passes the selected daemon name to the IRC supervisor.
The IRC daemon has no access to the owner socket. No service needs access to
the Docker socket.

## One domain for everyone

On a managed installation you can put public chat and the owner workspace
behind one TLS endpoint. Visitors choose **Sign in** at the chat entrance,
then **Public account** or **Server owner**. The owner signs in with a
password or passkey, without a public username. Registration always makes
a public account. Each role can be open in its own tab.

1. Set `HOSTING=1` and `ORIGIN=https://irc.example.org` on the owner
   service. Use the same public origin on the managed gateway in step 2
   above, with `OWNER_SIGN_IN=1` and the correct `TRUSTED_PROXY` as described
   below. Keep both ports on loopback. Build both projects from the same
   checkout and keep the owner, gateway and daemon at compatible revisions.
2. Install the [shared nginx configuration](../deploy/nginx-community.conf.example)
   with your hostname, certificates and ports. It routes `/owner/api/` to
   the owner and `/` and `/api/` to the public gateway. Each API gets only
   its own cookies. The maps go in the nginx `http` context. Keep certificate
   renewal and trusted proxy settings. Validate with `nginx -t` before reloading.
   Both `/owner` and the three `/chat` routes serve the same browser build
   from the owner's web service. With a [separate frontend service](../docs/operations.md#add-community-hosting),
   route the browser build and owner preview requests to the frontend.
   Keep the public `/api/` routes on the gateway.
3. Check both `/api/session` and `/owner/api/session` in a fresh browser.
   Only the former has a `stage` object. Both state endpoints must return
   401 before sign-in. For first-time setup, run `node server/owner.ts --create`
   in the private web container and use `/owner`. Test the role switch from `/chat?signin=1` and
   confirm the private workspace opens at `/owner`. This route also works
   when the public IRC service is disabled.

To keep an existing owner domain and its passkeys, leave the owner's
`ORIGIN` unchanged and set `COMMUNITY_ORIGIN` on that installation to
the shared HTTPS origin. Recreate the web service and frontend if used.
Sign in with your owner password on the new domain to register a passkey
there. Existing passkeys keep working at the original address. With both
domains configured, new passkeys show the domain alongside the device in
**Settings → Account → Account security**. Test the new passkey in a separate
browser window signed out of the new domain before retiring the old address.

Everything served on a shared origin must be trusted as owner-facing code.
Do not serve arbitrary user HTML, third-party scripts or unrelated apps there.
To retain distinct browser origins, keep the original separate-host routing,
leave `COMMUNITY_ORIGIN` unset and omit `OWNER_SIGN_IN`.

## Server identity and announcements

In your private **Settings → Server hosting**, open **Server identity**. Save
with **Save identity**. You can do this before opening the server or while
people are online. The managed gateway stores these choices locally.

- **Network name** appears at the chat entrance and in the IRC `NETWORK`
  token on connection. The initial name is `Ghostlight`. It has no effect on
  your server's DNS name, TLS certificate or Friends identity.
- **Welcome channel** defaults to `#stage`. New browser workspaces and
  [direct IRC guests](friends.md#direct-tls-guests) join automatically.
  Ghostlight also suggests it for a new owner profile. Connected users stay
  in their current rooms and saved profiles keep their own channel lists.
- **Welcome message** is one public line shown before sign-in (240 characters).
- **Message of the day (MOTD)** is sent by the IRC daemon. Select text to
  format or color it and check the preview. Use up to 16 lines of 300 UTF-8
  bytes each, including formatting codes. Clear the field for the default.
  Connected IRC clients can request the latest text with `/motd`.

Choose **Announce**, write one plain-text line (up to 300 UTF-8 bytes) and
select **Review announcement**. Check the audience before choosing
**Send announcement**. This sends a live IRC notice from `Ghostlight`
with the originating server name. Look in the server console or a chat with `Ghostlight`.
Everyone online on the IRC network can receive it, including native guests
and users on linked servers. There is no offline delivery or automatic retry.
Settings allows one attempt per minute per host. If delivery is uncertain,
check IRC before resending. Use the MOTD for information newcomers need.

These controls, Friends and public moderation use the active owner session.
Sign out or lock your device when you leave it unattended. The account
security and backup screens still ask for a password.

## Manage public access

Open **Settings → Public accounts** in the owner workspace to search saved
accounts or guests, see their IRC nicknames and review bans. An account
can be signed out with IRC still online. Refresh manually or leave the
panel open for updates every 15 seconds. Review the target and scope before
confirming an action.

- **Kick** disconnects the client from this server and signs out its tabs.
  A saved account stays offline until the next sign-in.
- **Ban account** also blocks future sign-ins with that name. Its saved
  chats and settings stay intact. This does not block anonymous visits.
- **Ban address** uses a guest’s latest verified browser or native IRC
  address and blocks public login, signup and guest access. Everyone using
  that address is disconnected. Affected members lose access on all active
  devices, including those on another network. They can sign in again from
  an unblocked address. The ban stores a keyed digest. The roster never sends raw addresses,
  credentials or chat history to the browser.
- **Bans → Unban** restores eligibility to join. Bans remain in the
  gateway across restarts and IRC daemon switches. The owner is exempt.

The owner’s **Local IRC** profile automatically authenticates as an IRC
operator using a rotating secret inside the managed deployment. This
allows native IRC moderation in addition to the account controls. The
gateway holds the welcome until the daemon confirms operator status.
Public nicknames and addresses never grant this role. Native IRC commands
act on the current daemon. Use Public accounts for persistent access rules.

## Try it locally without an owner installation

For a standalone demo with guest access and signup enabled, run the
following from the repository root.

```sh
docker compose --env-file /dev/null -p ghostlight-stage -f demo/compose.yaml up --build --detach --wait
```

The default is UnrealIRCd. For a different standalone server, set
`GHOSTLIGHT_IRCD=inspircd` or `GHOSTLIGHT_IRCD=ergo` before the Compose
command. Keep that setting for each update. Managed installations use
the selection saved in the owner’s settings.

Open [Ghostlight](http://127.0.0.1:8788/), review the privacy notice and
select **Join #stage**. Try a second guest
in a private window. Type `/join #backstage`, `/whois nickname` or
`/me waves from the wings`. Click a member to start a direct message.
Explore **Settings** and **Themes**. Sign up to keep your connection
and unlock [scripting](https://ghostlight.chat/guides.html#scripts) and
[sharing](https://ghostlight.chat/guides.html#media). The standalone server
uses the same member defaults as managed hosting.

To stop the standalone demo while keeping accounts and keys, run

```sh
docker compose --env-file /dev/null -p ghostlight-stage -f demo/compose.yaml down
```

## Sessions and privacy

- **Guests** can enter a nickname, roll the dice for a suggestion or
  join with an automatic name. Type `/nick hello` to change it. Tabs in one
  browser profile share a session. Closing the last tab starts a 30-second
  grace period. Return within that period to resume.
  **Leave** ends the session immediately. Guest history is temporary.
  Other participants may keep copies of what you send.
- **Sign up** from the entrance, the sign-in dialog or guest chat when the
  host allows registration. Choose a name of 3–24 characters, starting with
  an ASCII letter and using letters, digits, hyphens or underscores. Choose
  a password of at least 12 characters and confirm it. Review the consent
  to store recent messages and your latest IP address and to keep IRC
  connected after sign-out. If you agree, check the box and select **Create account**.
  The account name becomes your initial IRC nickname. Use `/nick` to change
  it later while keeping your sign-in name. Nickname reservations apply
  locally and do not extend to [linked servers](friends.md#link-servers-with-friends).
  Signing up from guest chat keeps your live session, rooms and recent
  messages, including DMs. Rolling history keeps about 1,000 messages
  across chats and trims older entries in batches. There is no email or
  password recovery. Save your password securely.
- **Sign in** at the chat entrance with your public account name and password.
  You can also sign in from a guest session. A successful sign-in replaces
  your guest workspace with your saved one and discards guest chats, drafts
  and preferences. On a shared domain, choose **Public account** for member
  sign-in or **Server owner** for the private workspace. Joining via the
  owner’s Local IRC profile doesn’t create a public account.
- **Close the tab or sign out** to leave your saved account online. It
  continues receiving messages and reconnects after restarts. Choose
  **Sign in** on a phone and desktop at the same time. They share one
  nickname, one interpreter and one seat. Ordinary sign-out affects only
  the current browser. Use **Settings → Account → Account security** to review and revoke
  other devices. Changing your password signs out other devices.
  A workspace supports five live tabs and 16 signed-in browsers. Signing
  in on a seventeenth browser signs out the oldest session.
  Browser access expires after seven days, the configured idle timeout
  or a gateway restart.
- **Disconnect & sign out** signs out all devices, stops IRC and removes the last
  address from the saved connection profile. Your rooms and messages
  remain available when you sign in again.

Each public browser workspace supports eight channels and 16 open private
conversations. Use `#` followed by 1–49 ASCII letters, digits, periods, hyphens
or underscores for channel names. Only the host can moderate the configured welcome channel.
Guests use a limited set of commands and can send up to 400 UTF-8 bytes per
line. A member's scripts and devices share a limit of five messages or
notices per five seconds. The gateway checks outgoing commands after
EPIC5 processes aliases, hooks and timers.

## Member access

New and upgraded servers enable these features for registered accounts by default.
In **Settings → Server hosting → Member access**, a managed owner can change each
switch and save. Changes apply without an IRC restart and survive upgrades.

- **Image uploads** and **Shared pastes** allow each member to store up to
  128 images (64 MiB) and 64 text pastes (1 MiB).
  Shared limits across accounts are 2,048 images (512 MiB) and 256 pastes (16 MiB).
  Anyone with the link can open it. Turning sharing off hides existing links until
  re-enabled. The files keep their original expiration dates. Banning an account
  also makes its links inaccessible.
- **Link and media previews** go through the gateway. External sites see its
  address. Accounts have separate caches. Each account can start 48 uncached
  loads and make 144 outbound requests per minute, including video ranges.
  The gateway allows six concurrent requests and 512 requests per minute
  across the server.
- **Background notifications** require HTTPS, a compatible browser and a member’s permission per
  device. A member can subscribe up to four browsers. Signing out deletes that
  browser’s subscription. The member notification worker uses the `/chat` scope.

Each account has its own [EPIC5 interpreter](../docs/engine.md#stage-guests-and-accounts).
The community engine must pass its sandbox check to enable member scripts.
On an unsupported host, guests and members can still chat using the built-in
command set. Saved scripts stay in the encrypted workspace and do not run.

## Storage and upgrades

The public `accounts` volume contains a SQLite database with account
names, salted scrypt password hashes, hosting switches and encrypted
workspaces, including scripts, chat history and the last verified address for
active accounts. Images and pastes under `/data/shared` are regular files on the
same volume. The `keys` volume holds the workspace encryption key and the
gateway’s separate Web Push identity. Keep these private. Stop the gateway and
back up both volumes together before upgrading. Losing either volume can make
saved accounts unrecoverable.

Keep the same public project name, volumes and Compose overlays. If the old
project includes `lab` and the new one does not, use the old public Compose
command with `rm --stop --force lab` in place of `up --build --detach --wait`
before replacing the files. This removes only the retired container. Keep
its volume for rollback.

Apply the [community nginx example](../deploy/nginx-community.conf.example)
so `/shared/` and `/api/upload` reach the gateway with an 8 MiB upload allowance.
Allow 1 MiB for JSON requests to `/api/script`. Keep `/uploads/` on the owner
service. Rebuild the gateway, engine and IRC supervisor together, then
update the owner installation to the same revision.
This reconnects IRC and ends guest sessions. Existing hosted servers default
to UnrealIRCd until you choose another daemon. Existing Stage rooms and
transcripts migrate into the full workspace when each account resumes. Old external network
profiles and transcripts remain encrypted in storage. They are unavailable
in the public workspace and never reconnect.

Each account’s SQLite workspace has a 1,024-page limit (4 MiB with 4 KiB
pages). History, scripts and settings share that space. Permanent logs
bypass rolling history limits and can fill the workspace. Shared images and
pastes count against [separate quotas](#member-access).

There are 16 simultaneous public seats, including accounts running in the
background and native IRC guests, and up to 256 saved accounts. Browser
guests, native guests and signups from the entrance share a limit of 24
starts per minute.

## Addresses, TLS and proxy setup

By default only the public gateway publishes a port, bound to loopback. The IRC server
has no published ports and uses an internal Docker network. Its default
subnet is `172.30.66.0/28`. If it conflicts with another network, change
the subnet and gateway address in `compose.yaml` and the corresponding
gateway addresses in `unrealircd.conf`, `inspircd.conf` and `ergo.yaml` together.

The gateway verifies TLS for `irc.stage.test:6697` and forwards the
visitor’s address via [WEBIRC](https://ircv3.net/specs/extensions/webirc)
before registration. UnrealIRCd 6.2.8, InspIRCd 4.12.1 and Ergo 2.19.1
require the gateway’s exact private address and password. The build pins
each source archive by SHA-256. A [local Ergo patch](ergo.patch) requires
WEBIRC before registration and disables the built-in service bots while
reserving their names. It also queues the initial member list before a
concurrent join can overtake it. Ghostlight manages accounts across all
three daemons.
The server generates a new password and 30-day internal certificate at startup.
Linked servers use persistent network cloaking keys. Other servers generate
new cloaking keys on each start. The server renews its certificate a week before
expiry and reloads TLS in place. The gateway can read the public certificate
and password through a read-only temporary volume. The private key stays
with the IRC daemon.

By default the gateway ignores forwarding headers and uses the TCP peer
address. Docker port forwarding can report the same NAT address for many
visitors. A change of address keeps the current IRC connection and browser
session alive. The IRC server sees the old address until the next connection.
Guests, members and the owner’s Local IRC profile use the most recent
verified address for that next WEBIRC registration.

For HTTPS, serve `/`, `/chat` and the public API on the same origin.
In step 2, set `ORIGIN` to that exact HTTPS origin and `TRUSTED_PROXY` to the directly connected
proxy’s single IP address. Restrict access to that proxy. Preserve the
original Host, disable buffering for event streams and **overwrite**
`X-Real-IP` with the verified visitor address. Reject plaintext traffic at
the proxy. Never trust a shared NAT address or a client-provided header.
The gateway rejects missing, malformed or chained addresses in proxy mode
and ignores `X-Forwarded-For`. On your private HTTPS origin, also ensure
the owner’s reverse proxy overwrites `X-Real-IP` with the browser’s
verified address. Ghostlight passes that address to WEBIRC when you
connect the **Local IRC** profile. Review capacity, proxy logging,
moderation and abuse controls before inviting visitors.

## Verify

With Node 24.12+ in the Node 24 line, the repository’s locked npm packages,
Docker and Google Chrome installed, run `scripts/verify-stage` from the
repository root. It exercises all three daemons, managed server controls,
Friends, direct IRC, private operator login and public privilege denial. Pass a
daemon name such as `scripts/verify-stage ergo` to test just one standalone
option. The script creates a temporary project on a random loopback port, checks TLS,
WEBIRC, guest expiry, room capacity, signup, settings, theme persistence,
local-network restrictions and background DMs, then removes the fixture.
