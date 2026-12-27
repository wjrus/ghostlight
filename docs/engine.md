# EPIC5 headless adapter

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

The engine image builds [EPIC5 3.0.3](https://ftp.epicsol.org/pub/epic/EPIC5-PRODUCTION/epic5-3.0.3.tar.xz).
[`engine/build.sh`](../engine/build.sh) verifies the archive's SHA-256 digest before unpacking or executing
anything. It installs the interpreter, stock script library, copyright notice
and original archive with its embedded third-party notices. The patch is tied
to this exact archive. Review and test each changed call site when upgrading.

Use the [official EPIC5 Git repository](https://git.epicsol.org/epic5.git/)
to review upstream changes. The matching tag is `epic5-3.0.3`. To inspect the
unpatched release in a separate directory, run

```sh
git clone --branch epic5-3.0.3 --single-branch https://git.epicsol.org/epic5.git/ epic5-upstream
```

## Verify in Docker

From the repository root, run the following commands. The fixture serves
synthetic IRC traffic on loopback. It needs neither an account nor access to
an IRC network.

```sh
docker build --target engine -t ghostlight-engine-test .
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --ulimit nofile=1024:1024 \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,size=16m \
  --mount "type=bind,src=$PWD/engine/verify.mjs,dst=/verify.mjs,readonly" \
  --mount "type=bind,src=$PWD/epic/custom.epic,dst=/epic/custom.epic,readonly" \
  ghostlight-engine-test node --test /verify.mjs
```

## Process contract

The [runner](../runner/main.ts) starts one EPIC5 process for the owner
when the first network connects, using `-d -l STARTUP -n NICK HOST:PORT`.
Later connections add a native server and headless window to the same
interpreter. Each network has its own Unix control stream from `irc` and
its own loopback connection to the runner’s shared listener. The runner
retires the process group when the last control stream closes. A process
failure interrupts all networks using it.

The runner sets `GHOSTLIGHT_MULTIPLE=1` and a numeric `GHOSTLIGHT_RELAY_PORT`.
It assigns a fresh route number to each connection, even for a reconnect or
two networks using the same hostname and port. EPIC5 identifies each new
loopback connection with a private `GHOSTLIGHT <route>` line before
registration. The runner consumes this line. The `irc` service handles the
external connection and TLS. Scripts can read the configured hostname and
port, while EPIC5’s socket address and native TLS status describe the relay.

The runner passes the package version and validated build commit to EPIC5 in
its explicit environment. It registers [the build variables](scripts.md#use-the-ghostlight-version-in-a-script)
before autoload, including in the draft lab and hosted member interpreters.
Only a full lowercase hexadecimal Git commit is accepted. Each runner uses
its own image’s metadata, including when an individual engine is staged.

- The first network uses route 1. To attach a subsequent network the runner
  writes `+route<TAB>host<TAB>port<TAB>nick<TAB>username<TAB>realname<LF>`
  to standard input. The adapter reads these fields as data.
- User input uses UTF-8 `route<TAB>target<TAB>input<LF>` frames. The
  `target<TAB>input` portion is limited to 4096 bytes. CR, LF and NUL are
  forbidden within fields. Each frame selects a live server, its window
  and a channel, nick or the network console (`*`). Switching
  conversations updates the native channel and query context before
  `/ON INPUT`. Plain messages go to the explicit destination. A leading
  slash dispatches an interactive EPIC5 command. Plain text on the console
  or a departed channel cannot fall through to a previous conversation.
  EPIC5 rejects ordinary messages and actions that exceed the 510-byte
  IRC line after alias expansion. This includes the verb and destination.
- EPIC5 acknowledges each processed relay line on descriptor 3, including lines
  hidden by hooks. The runner holds a maximum of 128 pending inputs and loads
  per network until EPIC5 has processed that network’s preceding lines.
  Each acknowledgement carries its route and stays inside the runner.
  Disconnecting or issuing `/quit` retires only that network’s route and
  discards its queued input.
- Descriptor 3 carries one JSON object per visible EPIC5 line, after ignore
  rules and hooks. Each object has `route`, `level`, `target` and `text`. Default chat
  output adds `kind` (`message`, `action` or `notice`), `nick`, `message` and
  `self`. Script output retains its text and level. Each content field has
  a 16 KiB cap. Longer output ends with ` [truncated]` on a UTF-8 boundary.
  The runner removes the stock cosmetic `SEND_PUBLIC` hook before loading
  owner scripts so default outgoing channel messages keep their metadata.
- WHOIS, WHOWAS and LINKS record the active input target after the outgoing
  hook accepts the command. Matching numeric replies use that target until
  numeric 318, 369 or 365 respectively. Each pending lookup matches replies
  only on its original route. The runner scopes each lookup ID to the
  interpreter that issued it. Each process keeps up to 64 pending
  lookups for one minute. Wildcard nickname searches and unmatched replies
  use normal routing.
- Separate `web` records on descriptor 3 report up to 512 live ASCII alias
  names, [WEBUI declarations](scripts.md) and load results for files
  under `GHOSTLIGHT_SCRIPT_DIR`. The bridge matches the digest of the text
  EPIC5 read against recent saved revisions. Only the revision, time,
  diagnostic count and optional first category and line reach browser
  state. The bridge validates tool fields and restricts commands to live
  aliases. The runner distributes these interpreter-wide records to all
  attached networks and replays bounded metadata when a new one joins.
  Display text and inbound IRC lines cannot register tools.
- The runner discards stdout and stderr. Its startup file loads `builtins`
  and the selected autoload scripts once per process. A `CONNECT` hook
  handles work for each new connection. The runner sets `IRCPATH` to the
  stock library, loads the stock builtins, then sets `LOAD_PATH` to search
  saved scripts first and the stock library second.
  Saved scripts can include long aliases and an unterminated final line.
  For example, saving these lines as `hello.epic`, running `/load hello.epic`
  and then `/webhello` displays the current interpreter version locally.

```irc
alias webhello {echo Hello from $J!}
echo Loaded /webhello
```

## Draft tests

A second instance of the runner runs in the networkless `lab` container. The IRC service can reach its private control socket at `/run/lab/engine.sock`. A draft test never uses the live control socket. It sends a synthetic welcome and join to a fresh EPIC5 process, loads only the draft and captures a bounded sample of display and outgoing lines. Closing the control connection retires the process group. The runner cannot reach saved scripts, storage keys or IRC sockets.

The adapter also publishes bounded names for registered hooks, variables and settings. It omits bodies, argument values and registration masks. [Declarative script controls](scripts.md#add-commands-and-panels-to-chat-options) use plain text and alias names. The UI asks the user to review generated commands before sending.

## Stage guests and accounts

[Ghostlight Stage](../demo/README.md) starts its own live runner with
`--guests` and a separate, networkless `--member-lab` runner. Each live
connection gets a fresh interpreter with a private startup directory.
Browser sessions for one account share that connection. Guest input goes
through a literal command dispatcher. After signup the gateway promotes
the same confined worker behind any queued guest input. Sign-in to an
existing account never imports guest scripts, settings or history.

The runner probes the native sandbox before advertising member scripting.
Both runners must pass. On Linux x86-64 and ARM64 the adapter connects to
its one supervisor relay, then applies [Landlock](https://docs.kernel.org/userspace-api/landlock.html)
(ABI 3 or newer), resource limits and a [seccomp allowlist](https://docs.kernel.org/userspace-api/seccomp_filter.html)
before loading scripts. Scripts can read their own library and stock scripts.
Shell execution, filesystem writes and new network sockets are unavailable.
Script testing has its own control volume. The private owner and public
runners reject each other’s session types. A failed capability check leaves
the limited chat commands available. If the editor is missing after signup,
run `/opt/epic/bin/epic5 --check-member-sandbox` inside each public runner.
Exit status zero means the check passed. The gateway probes both sockets
at startup. After correcting a runner problem, [restart the public gateway](../demo/README.md#storage-and-upgrades)
to repeat the probes. This interrupts community IRC sessions.

The gateway validates outgoing IRC commands after alias expansion and hooks.
It enforces nickname reservations, room membership, lobby protections and
rate limits on the local server. It also handles TLS and WEBIRC. The owner’s
fixed Local IRC profile uses a private Unix socket to reach the same gateway.
Other owner profiles continue to use the public-address dialer.

## Limits and trust

Private owner scripts execute as the engine user and can run programs with `/exec`.
Only load trusted code. The owner's networks share an interpreter and
temporary home. A script can affect other networks. Temporary files and
live aliases survive a reconnect while another network remains attached.
Save scripts in the web library and enable autoload to restore them when
the next process starts. An [individually staged engine](operations.md#stage-an-individual-engine)
uses a separate runner, process and home.

The adapter manages EPIC5’s windows in dumb mode. Terminal keybindings,
interactive terminal prompts and user-managed window layouts are unavailable.
The build disables bot detachment and optional Perl, Ruby and Python
interpreters. External DCC connections and standalone server connections
are outside the relay. Use the web controls for networks and authentication.
Ordinary `/exec` children inherit the supervised process group. Detached
jobs are unsupported.
