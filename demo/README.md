# Ghostlight Stage

Use the Ghostlight IRC workspace as a guest, then save your session if
you want to stay connected. Stage runs its own [UnrealIRCd](https://www.unrealircd.org/)
6.2.8 server, web gateway and networkless EPIC5 runner in a separate
`ghostlight-stage` Compose project. It shares no accounts, keys, volumes
or sockets with your personal Ghostlight installation.

## Try it locally

Use a local Docker context and Compose v2. From the repository root, run

```sh
docker compose -f demo/compose.yaml up --build --detach --wait
```

Open [Ghostlight Stage](http://127.0.0.1:8788/) and choose **Join #stage**.
Try a second guest in a private window. Use **Join channel** to open another
room, click a nickname to send a direct message or try `/me waves from the
wings`. Use **Catch up** for unread conversations and ⌘/Ctrl K to switch
chats. Search filters the current transcript. Unsent drafts stay in this tab.

Stage supports `/join #room`, `/part`, `/query nick`, `/msg nick hello` and
`/me waves`. The client translates these shortcuts into specific actions.
Stage has no script editor, arbitrary command prompt or uploads.

## Save your client

- **Guests** get a temporary nickname on the built-in IRC server. Up to
  five tabs share a session. Closing the last tab starts a 30-second grace
  period. Return from the same IP address within that period to resume.
  **Leave** or a change of address ends the guest session immediately.
  Guest history lives in memory. Other participants may keep copies of
  what you send, including in their saved accounts.
- **Sign up** in chat to choose a permanent Stage nickname and a password
  of at least 12 characters. Your nickname is public. The current rooms,
  open conversations and last 100 messages across all networks, including
  DMs, carry over. The account keeps the guest’s live EPIC5 process.
  There is no email or password recovery. Save your password securely.
- **Close the tab or sign out** to leave the client running. It continues
  receiving messages and reconnects after service restarts. Choose **Sign in**
  on the entry screen to resume. One browser session per account can be
  active at a time. A new login replaces the old session. Browser access
  expires after seven days or a gateway restart.
- **Disconnect & sign out** stops all the account’s IRC connections and
  clears its last IP address from the saved profile. Your account, rooms
  and messages remain available the next time you sign in.

The **+** beside **Networks** lets a signed-in user add up to three
public IRC servers. Enter a DNS hostname, [supported port](../irc-rules.ts)
and nickname. The gateway requires verified TLS and a public destination
address. These connections use the gateway’s network address. They never
receive Stage’s WEBIRC credentials, your Stage password or the forwarded
visitor address. Only servers accepting passwordless registration are
supported. Disconnecting a network retains its settings. Removing one
deletes its saved conversations and messages.

## Storage and limits

The `accounts` volume contains Stage’s SQLite database, including account
names and salted scrypt password hashes. The `keys` volume contains the
key for the encrypted client records. These include network settings,
room names, recent chat and the last verified address used for WEBIRC.
Protect and back up both volumes together while the gateway is stopped.
Losing either one can make saved clients unrecoverable.

The gateway allows 16 simultaneous clients, including accounts running
in the background, and up to 256 saved accounts. Each client has one
EPIC5 interpreter across its networks. The gateway accepts up to 24
new guest sessions per minute. Each client can send five messages per
five seconds, up to 400 UTF-8 bytes each. Each network supports eight
rooms, 16 open direct chats and a roster of up to 500 memberships.
The built-in network always includes `#stage`.

To stop the demo while keeping accounts and keys, run

```sh
docker compose -f demo/compose.yaml down
```

## Client addresses and trust

Only the web gateway publishes a port, bound to loopback. By default it uses
the TCP peer address and ignores forwarding headers. A Docker port forward
may present a common NAT address for multiple visitors. An IP address alone
never identifies a guest.

The gateway uses WEBIRC only for `irc.stage.test:6697`. It verifies the IRC
server's TLS certificate and sends [WEBIRC](https://ircv3.net/specs/extensions/webirc)
before forwarding any registration lines. UnrealIRCd requires the gateway's
exact private address and its password. The server creates a fresh password,
certificate and cloaking keys on startup. Only the password and public
certificate reach the gateway through a read-only mount backed by tmpfs.
The private key stays with UnrealIRCd. The certificate lasts 30 days.
Restarting the server ends guest sessions. Saved accounts reconnect using
the last verified browser address. A change of address invalidates the
browser session. After password verification from the new address, only
the built-in network reconnects to update WEBIRC.

For an HTTPS test behind a reverse proxy, give the stage its own origin.
Override the gateway's `ORIGIN` with that exact HTTPS origin and
`TRUSTED_PROXY` with the proxy's single directly connected IP.
Restrict gateway access to that proxy. Preserve the original Host, disable
buffering for event streams and **overwrite** `X-Real-IP` with the verified
visitor address on every request. Reject plaintext traffic at the proxy.
Only use this setup where the proxy's source address is unique to it.
Never trust a shared NAT address or a client-provided header.
The gateway rejects missing, malformed or chained addresses in proxy mode
and ignores `X-Forwarded-For`. HTTPS mode marks the browser connection
secure in WEBIRC.

Treat this as a local demonstration. Opening it to visitors grants them
the ability to create persistent outbound IRC connections. Review egress
rules, capacity, proxy logs, abuse controls and moderation before hosting it.

## Verify

With Node 24.12+, the repository’s locked npm packages, Docker and Google
Chrome installed, run the following from the repository root.

```sh
scripts/verify-stage
scripts/verify-engine
```

The first script builds an isolated Stage project on a temporary loopback
port. It checks TLS, WEBIRC, IPv4 and IPv6 WHOIS, guest expiry, room
capacity, signup, background DMs and both sign-out actions. It removes
only the test project and its temporary volumes. The second runs EPIC5
against synthetic IRC servers to verify account isolation, multiple
networks, IP changes and restoration after a gateway restart.
