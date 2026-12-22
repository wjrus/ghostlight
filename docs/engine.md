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

The [runner](../runner/main.ts) starts one EPIC5 process per network in its
own process group, using `-d -l STARTUP -n NICK HOST:PORT`. A numeric
`GHOSTLIGHT_RELAY_PORT` redirects the actual connection to the runner on
loopback. EPIC5 retains the requested hostname and port for its scripts.
The `irc` service handles the external connection and TLS. EPIC5's socket
address and native TLS status therefore describe the local relay.

- Standard input accepts UTF-8 `target<TAB>input<LF>` frames of at most
  4096 bytes before the newline. CR, LF and NUL are forbidden within fields.
  Each frame selects a channel, nick or the network console (`*`). Switching
  conversations updates the native channel and query context before
  `/ON INPUT`. Plain messages go to the explicit destination. A leading
  slash dispatches an interactive EPIC5 command. Plain text on the console
  or a departed channel cannot fall through to a previous conversation.
  EPIC5 rejects ordinary messages and actions that exceed the 510-byte
  IRC line after alias expansion. This includes the verb and destination.
- EPIC5 acknowledges each processed relay line on descriptor 3, including lines
  hidden by hooks. The runner holds a maximum of 128 pending inputs and loads
  until EPIC5 has processed the preceding lines. These acknowledgements stay
  inside the runner. Disconnecting discards queued input.
- Descriptor 3 carries one JSON object per visible EPIC5 line, after ignore
  rules and hooks. Each object has `level`, `target` and `text`. Default chat
  output adds `kind` (`message`, `action` or `notice`), `nick`, `message` and
  `self`. Script output retains its text and level. Each content field has
  a 16 KiB cap. Longer output ends with ` [truncated]` on a UTF-8 boundary.
  The runner removes the stock cosmetic `SEND_PUBLIC` hook before loading
  owner scripts so default outgoing channel messages keep their metadata.
- WHOIS, WHOWAS and LINKS record the active input target after the outgoing
  hook accepts the command. Matching numeric replies use that target until
  numeric 318, 369 or 365 respectively. The runner scopes each lookup ID
  to the interpreter that issued it. Each process keeps up to 64 pending
  lookups for one minute. Wildcard nickname searches and unmatched replies
  use normal routing.
- Separate `web` records on descriptor 3 report up to 512 live ASCII alias
  names, [WEBUI declarations](scripts.md) and load results for files
  under `GHOSTLIGHT_SCRIPT_DIR`. The bridge matches the digest of the text
  EPIC5 read against recent saved revisions. Only the revision, time,
  diagnostic count and optional first category and line reach browser
  state. The bridge validates tool fields and restricts commands to live
  aliases. Display text and inbound IRC lines cannot register tools.
- The runner discards stdout and stderr. Its startup file loads `builtins`
  and the selected scripts. Both stock and saved scripts are on `IRCPATH`.
  Saved scripts can include long aliases and an unterminated final line.
  For example, saving these lines as `hello.epic`, running `/load hello.epic`
  and then `/webhello` displays the current interpreter version locally.

```irc
alias webhello {echo Hello from $J!}
echo Loaded /webhello
```

## Draft tests

A second instance of the runner runs in the networkless `lab` container. The IRC service can reach its private control socket at `/run/lab/engine.sock`. A draft test never uses the live control socket. It sends a synthetic welcome and join to a fresh EPIC5 process, loads only the draft and captures a bounded sample of display and outgoing lines. Closing the control connection retires the process group. The runner cannot reach saved scripts, storage keys or IRC sockets.

The adapter also publishes bounded names for registered hooks, variables and settings. It omits bodies, argument values and registration masks. [Declarative script controls](scripts.md#add-commands-and-panels-to-chat-options) use plain text and alias names. The UI asks the owner to review generated commands before sending.

## Limits and trust

Scripts execute as the engine user and can run programs with `/exec`.
Only load trusted code. All of the owner's networks share one isolated
engine container. Temporary files and live aliases last for a process
lifetime. Save scripts in the web library and enable autoload to restore
them on reconnect.

The adapter uses EPIC5's single-window dumb mode. Terminal keybindings,
interactive terminal prompts and multi-window layouts are unavailable.
The build disables bot detachment and optional Perl, Ruby and Python
interpreters. External DCC connections and standalone server connections
are outside the relay. Use the web controls for networks and authentication.
Ordinary `/exec` children inherit the supervised process group. Detached
jobs are unsupported.
