# Custom EPIC5 aliases

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

[`custom.epic`](../epic/custom.epic) is a sample script. Import it into your own library to use the commands below. Loading this file defines aliases without sending anything to IRC.

| Command | Result |
| --- | --- |
| `/shrug i don't know` | Sends `¯\_(ツ)_/¯ i don't know` to the current joined channel. |
| `/shrug` | Sends just `¯\_(ツ)_/¯` to the current joined channel. |
| `/rainbow Hello world` | Sends one message to the selected joined channel or private chat. Each letter gets the next of seven colors. Spaces keep their place without advancing the color. |
| `/sv` | Shares the EPIC5 and Ghostlight versions in the selected joined channel or private chat. |
| `/webinfo` | Shows the EPIC5 version and current nickname locally in the active chat. |

For example, `/sv` sends `ircII EPIC5-3.0.3 (20250227) [2157] Ghostlight/0.1.0-beta.10 [0123456789ab]`. EPIC5 supplies its version (`$J`), release date (`$V`) and commit number (`$info(I)`). The sample shortens the Ghostlight commit to 12 characters and omits it when unavailable.

In the network console or a channel you have left, `/sv` and `/shrug` show a local reminder. Neither falls back to a previous channel. In private chats, `/shrug` also stays local.

`/rainbow <text>` pairs native EPIC5 `Ctrl-X` colors with matching ANSI 256-color sequences. It sends no mIRC color codes. About 33 ASCII letters fit on a typical IRC line, depending on the destination. EPIC5 rejects longer lines without splitting them. Clients that lack support for these codes may show the codes as text.

## Use the Ghostlight version in a script

`$GHOSTLIGHT_VERSION` holds the running Ghostlight engine’s package version. `$GHOSTLIGHT_COMMIT` holds its full 40-character Git commit ID when the build provides one. Both are available before your autoload scripts run. A browser-only update keeps the engine running, so its version and commit can differ from the browser’s.

To see both values locally, enter `/eval echo $GHOSTLIGHT_VERSION $GHOSTLIGHT_COMMIT` in the network console. Inside an alias they expand directly.

```irc
alias mybuild {echo Ghostlight $GHOSTLIGHT_VERSION $GHOSTLIGHT_COMMIT}
```

The [managed deployment](operations.md), release Compose download and published images supply the commit automatically. To include it in a source build from a clean checkout, run `GHOSTLIGHT_COMMIT="$(git rev-parse HEAD)" docker compose build engine lab`. Leave it unset if the revision is unknown or private.

## Update aliases without disconnecting

Owners and [registered members](../demo/README.md#member-access) can use the script editor. Guest sessions have no editor. **Only load trusted scripts.** They can read your traffic and send commands after you close the browser. Private owner scripts can run programs in the engine container. The [member sandbox](engine.md#stage-guests-and-accounts) supports EPIC5 aliases, hooks and timers while blocking shell commands, new sockets and access to files outside the script libraries.

1. Save a plain-text copy of `custom.epic`. Open **EPIC5 scripts** and compare any saved edits before importing. Choose **Import script**, select the file and review the draft. If the name already exists, choose **Import to draft** and merge any changes you want to keep.
2. Choose **Test draft**, enter `/webinfo` and select **Run in lab**. Look for the EPIC5 version and the nickname Alice. The lab uses a temporary interpreter in `#lab` without connecting to your live networks. Close the test and enable **Autoload once when EPIC5 starts** to restore these aliases automatically.
3. Select one online network if prompted and choose **Save & load**. For an unchanged saved file, choose **Load** or type `/load custom.epic`. Run `/webinfo` in chat to check your live nickname. Owners can try this on a second network. Community accounts share one local connection across signed-in devices.

Saving syncs the file. Loading runs it once in the selected network’s context, keeping IRC connections and joined channels intact. Redefining an alias replaces it everywhere that shares the interpreter. If you remove one from the file, also run `/alias -name` once to retire the old definition. An [individually staged engine](operations.md#stage-an-individual-engine) needs its own load.

When editing the repository copy, run `scripts/verify-engine` from the repository root to check outgoing messages, live replacement and autoload on a synthetic IRC server. Updating the checkout leaves existing live interpreters unchanged.

**Upgrading from one process per network?** Review your existing scripts before connecting. Aliases, hooks, variables, settings and ignore rules now share one interpreter. Use distinct names where definitions would collide. Move commands that should run on every connection into a [`CONNECT` hook](using.md#develop-epic5-scripts). Check the server before sending anything intended for just one network. Autoload runs once when the first network starts EPIC5, and the first network can vary.

## Check a load or restore a revision

The editor shows the selected network’s last EPIC5 report and whether it matches the saved revision. A sent `/load` can be intercepted by a hook. Wait for a new report before assuming EPIC5 read the file. **Go to line** jumps to the first reported error when the text still matches. EPIC5 may apply some definitions before an error, and later calls to an alias can still fail after a clean load.

Open **Revision history** to choose among the last ten saved revisions. Community accounts also have a shared 512 KiB budget for encrypted revisions across their own files. Older revisions drop off first. **Restore to draft** brings back the text for review and keeps the current saved autoload setting. Choose **Save** or **Save & load** to create a new revision. Deleting a script removes its revision history.

## Add commands and panels to chat options

Live aliases appear in slash completion and command search across networks. Use `webui` in a trusted script to add a description, a shortcut or a plain-text panel.

```irc
alias station {echo Now playing $*}
webui command station 2 Show the current track locally
webui panel Studio Live
```

Open **Chat options → EPIC5 tools** or press **Alt+Shift+2** to insert `/station ` for review. Add a track name and press Enter to run it. Choose a digit from 1 through 9 or `-` to omit the shortcut. The latest binding wins. Use `/webui panel Studio Off air` to replace that panel or `/webui clear` to clear all tool declarations across networks sharing the interpreter. The aliases remain available.

Each interpreter accepts 32 command declarations and 12 panels. Use a single word for the panel title. Titles, values and command descriptions allow 40, 256 and 128 UTF-8 bytes respectively. Keep secrets out of these fields. Autoload the declarations to restore them when EPIC5 starts.

The following example adds a status indicator and a badge on the network, plus actions that prepare a command in the composer.

```irc
alias station {echo Studio $*}
webui status ok On air
webui badge LIVE
webui button station Check studio
webui context station Check member
webui form station choice main|remote Pick a studio
```

**Button** inserts the alias, **Context** adds the selected nickname and **Form** asks for an argument. A form can use `text`, `number` or `choice`. Supply two to eight pipe-separated option tokens for a choice. Use one form per alias. The browser restricts input to a short phrase, a decimal number or a listed option. Treat arguments as data. Never evaluate user input as EPIC5 source.

Each interpreter can expose 16 actions and eight forms. Action and form labels take up to 64 UTF-8 bytes. A badge is one token up to 16 bytes. Use `info`, `ok`, `warn` or `error` for status and up to 64 bytes of text. `webui status -` and `webui badge -` remove them individually.
