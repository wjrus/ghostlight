# Ghostlight Stage

Stage is a separate, temporary IRC room for multiple visitors. It runs
[UnrealIRCd](https://www.unrealircd.org/) 6.2.8, a web gateway and a
networkless EPIC5 runner in the `ghostlight-stage` Compose project.
It shares no accounts, keys, volumes or control sockets with the owner's
persistent Ghostlight installation.

## Try it locally

Use a local Docker context and Compose v2. From the repository root, run

```sh
docker compose -f demo/compose.yaml up --build --detach --wait
```

Open [Ghostlight Stage](http://127.0.0.1:8788/) and choose **Join #stage**.
Open the same URL in a private window or another browser to play a second
guest. Send plain text or try `/me waves from the wings`. Use synthetic
conversations. Everyone in the room can read them.

- One temporary guest gets one random nickname and one EPIC5 process.
  Up to five tabs sharing the session cookie can watch the same conversation.
- Closing the last stream starts a 30-second grace period. Reopening a tab
  from the same address during that time restores the guest. **Leave** ends
  the session in every tab immediately. A changed client address on the next
  API request also ends the old session. Join again for a fresh nickname.
- The gateway keeps the guest address and up to 100 recent messages per
  session in memory. A new guest starts with an empty transcript. Leaving
  does not erase messages other participants already received.
- The room admits 16 guests with up to 24 new sessions per minute across the
  gateway. Each guest can send five messages per five seconds, up to 400
  UTF-8 bytes each. There are no guest scripts, arbitrary IRC commands,
  uploads, private conversations or selectable destinations.

Stop the demo from the repository root with

```sh
docker compose -f demo/compose.yaml down
```

## Client addresses and trust

Only the web gateway publishes a port, bound to loopback. By default it uses
the TCP peer address and ignores forwarding headers. A Docker port forward
may present a common NAT address for multiple visitors. An IP address alone
never identifies a guest.

The gateway connects only to `irc.stage.test:6697`. It verifies the IRC
server's TLS certificate and sends [WEBIRC](https://ircv3.net/specs/extensions/webirc)
before forwarding any registration lines. UnrealIRCd requires the gateway's
exact private address and its password. The server creates a fresh password,
certificate and cloaking keys on startup. Only the password and public
certificate reach the gateway through a read-only mount backed by tmpfs.
The private key stays with UnrealIRCd. The certificate lasts 30 days.
Restarting the server ends active sessions.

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

This is a local demonstration. Review proxy access logs, abuse controls
and moderation before giving visitors access. The owner's IRC connector
continues to block private addresses and sends no WEBIRC credentials.

## Verify

Use a fresh local demo with the default port and no other guests.
Wait a minute between runs for the admission limit to reset. The second command needs
Node 24.12+, the repository's locked npm packages and Google Chrome.

```sh
docker compose -f demo/compose.yaml exec -T gateway node --input-type=module < demo/verify-webirc.mjs
node --test test/stage-browser.ts
```

The first check exercises TLS, WEBIRC rejection, IPv4 and IPv6 WHOIS and
a simulated proxy address change against the live demo containers. The
second checks chat, actions, reload, tab sharing, accessibility, leave
and expiry. It then fills all 16 seats at once, confirms the next join is
refused and counts EPIC5 processes without reading command lines.
