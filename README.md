# EPIC Web

A single-owner web IRC client with a persistent [EPIC5 3.0.3](https://ftp.epicsol.org/pub/epic/EPIC5-PRODUCTION/epic5-3.0.3.tar.xz) interpreter per network. Close the tab or sign out and the server stays on IRC. Come back from another device to the same channels, conversations, read positions and searchable scrollback.

EPIC handles commands, aliases, hooks, ignore rules, scripts and IRC display. The responsive Vue interface reuses [The Lounge's formatting, nick colors and input history](client/src/lounge/README.md). The service also adapts its IRC formatting and mention handling. There is no second IRC login or terminal emulator.

[Self-host the beta](#self-host-the-beta) · [Changelog](CHANGELOG.md) · [Run locally](#run-locally) · [Headless EPIC adapter](engine/README.md) · [Custom aliases](epic/README.md) · [Deploy](deploy/README.md)

![EPIC Web showing a channel, a local EPIC alias and a pasted image ready to send on a test network](docs/chat.png)

## Try it

1. Open the private setup file from the host administrator. Choose an owner password of at least 12 characters. The code is single-use. Delete the setup file after activation.
2. Enter the IRC hostname and nickname. Set **Network name** to choose a sidebar heading, or leave it blank to use the hostname. TLS on port 6697 is the default. For a server password or SASL PLAIN, expand **Identity, SASL & connection**. Enter any autojoin channels, then connect.
3. Choose **EPIC scripts → Try an example → Save & load**. Close the editor and enter `/webhello` in a channel or the network console. EPIC should print `Hello from EPIC5-3.0.3!` locally.
4. Enable **Autoload** and save to load this file before registration on every future connection. Scripts run in filename order. To work on an existing file, use **Import script** or drop UTF-8 text into the editor.

```irc
alias webhello { echo Hello from $J! }
alias wave { me waves at $* }
on -connect "*" { echo Connected to $0 on $1 }
```

Use `/load hello.epic` or the editor's **Load** button to reload a saved file without interrupting the IRC connection. Check the editor for the last load report on the selected network and jump to the first reported line. **Revision history** keeps ten earlier encrypted copies per script. Restoring one opens a draft. Save and load it explicitly. Deleting the script deletes its revision history. Saving or deleting a file leaves live aliases and hooks in place until you redefine or remove them. See [custom.epic](epic/custom.epic) for `/rainbow`, `/shrug` and `/webinfo`. Only load scripts you trust. They can read IRC traffic, send commands as you and run programs inside the engine container.

Chat, script output and server messages of the day can use ANSI and EPIC `Ctrl-X` foreground and background colors. The browser displays basic, bright, 256-color and RGB text. Cursor movement and other terminal commands are filtered out. [Load the custom aliases](epic/README.md) and try `/rainbow Hello` in a joined channel or private chat.

| Action | How |
| --- | --- |
| Join, leave, change nick | `/join #room`, `/part`, `/nick NewNick` |
| Open a private conversation | Select a member or type `/query nick` |
| Switch chats or find actions | ⌘/Ctrl K, then Alt U for unread chats, `>` for actions or `/` for commands and live aliases |
| Follow sidebar order | Alt ↑/↓ between chats, Alt Shift ↑/↓ to the first unread line of the previous or next unread chat |
| Catch up | Alt Shift U |
| Search all chats | ⌘/Ctrl Shift F |
| Complete a nick or command | Tab |
| Insert an emoji | Type `:sm` or `:smile:`, use ↑/↓ to choose, then Tab, Enter or click to insert. Escape keeps the literal text. |
| Add a line | Shift Enter. Press Enter to review multiple lines. |
| Style a selection | ⌘/Ctrl B, I or U, or open **Formatting and templates** |
| Recall earlier input | ↑/↓ on a single line |
| Change the theme | Palette icon, **Settings → Themes** or Alt Shift T |
| Search this chat | Magnifying glass in the chat header |
| Attach an image | Paste, drag into the input bar or use the paperclip |
| Save a script | ⌘/Ctrl S in the editor |
| Leave IRC | Disconnect in network settings or `/quit`. Signing out only closes the web session. |

In the chat switcher, combine parts of a network and chat name to narrow the list. Use ↑/↓ or Page Up and Page Down to browse, then Enter to choose. Selecting a command puts it in the input box for review.

On desktop, returning to the tab puts the cursor back in the message box if the page or transcript had focus. You can still scroll the transcript with the keyboard and select text to copy. Typing with the transcript focused resumes your draft unless you have text selected.

Use `/whois nick`, `/whowas nick` or `/links` to see grouped replies in the chat where you ran the command. Collapse the output when done. Only you see the results. Use the [EPIC script controls](epic/README.md) to add plain-text panels and shortcuts in **Chat options**. Shortcuts insert a command for review.

When a new version of the web client is available, a notice appears above chat. Choose **Reload** to apply it or dismiss the notice for that build. Reloading keeps your IRC connections and returns to the same chat. The transcript follows the newest message as previews load. Scroll up to read older messages and use **Jump to latest** to resume following.

A refresh in the same tab restores unsent messages, captions and prepared images for chats that are still open. Nothing is sent or uploaded automatically. Drafts stay in memory while you type. During navigation the tab briefly uses session storage for text and image keys and its history entry for encrypted images. EPIC Web clears the saved copy when it reads it, rejects copies older than five minutes and clears recovery data on sign-out.

The update button warns if anything cannot be saved. This includes slash commands other than `/me`, recognized service conversations and credential commands, existing upload links, and images still being prepared. Recovery supports up to eight images and depends on available browser storage. Finish sensitive messages before refreshing. Closing the tab, signing out or a browser crash can lose drafts.

## Catch up and find a message

**Catch up → While you were away** groups unread counts by conversation and samples recent activity, links, direct messages and highlights. It checks the newest 100 unread lines and 100 unread highlights or direct messages. Possible replies begin with your current nickname. Open a line to see its context. The summary does not mark it read.

Use **Search → Save search** to give a query a name in the sidebar. Its live view collects matching lines across open chats. **Watches** can alert you when a nick speaks, a phrase appears, someone joins, a topic changes or you receive operator status. Choose a one-time or recurring watch and an optional end time. The server follows EPIC’s roster while at least one sign-in remains valid, even with no open tabs. A new nickname can look like an arrival. Roster and topic changes during disconnection can be missed. Message watches catch up from retained history.

Use **Chat options** to snooze alerts for an hour, until 9 tomorrow morning or until a local date and time. Unread counts continue. Add a note from **Chat options**, a person's nickname or **Message actions**. **Catch up → Private notes** lists them across devices. Notes stay off IRC. They follow the nickname on that network regardless of who uses it. Message notes expire with the message. Keep the server’s `notifications` volume for the encryption key, including on local HTTP installations.

Click a nickname and choose **Focus conversation** to dim unrelated lines. From a chat's search controls, **Go to date** shows activity by local day and **Links & media** browses retained links with the chat's preview settings.

**Catch up** collects unread mentions, custom highlights and direct messages across networks. Switch to **All unread** to include ordinary channel messages. Select a result to read nearby lines without marking them as read. Use ↑/↓ to move through matches, including older pages. When messages arrive in an unfiltered view, choose the new message count to refresh without losing your place unexpectedly. For a text search, use the refresh button.

Badges in the sidebar, Catch up, page title and favicon count only pending mentions, highlights and direct messages. **Done** dismisses one alert across devices without moving your reading position. **Undo** restores it. **All unread** still includes dismissed messages and ordinary channel activity.

**Read to here** marks the conversation read through the selected line. Turn off **Unread** in the inbox to revisit earlier results. **Open chat** jumps to the original message. Choose **Return to reading** to go back to your previous spot in that chat or resume following live messages.

**Search** works across open chats. Open the filter form beside the search box or combine words with `from:bob`, `in:#radio`, `has:image`, `has:mention`, `after:2026-12-01` and `before:2027-01-01`. Dates start at midnight UTC and the end date is exclusive. Within a conversation, use its search button for literal text. **First unread** can reach beyond the most recent 100 lines. Reading positions follow the message and its offset in the current tab across chat changes, reloads and reconnects. The tab keeps recent history windows in memory and stores position markers in session storage.

Open a line’s **Message actions** to quote an excerpt in your draft, bookmark the line or schedule a reminder. Review the quoted text before sending. **Saved** and **Reminders** in Catch up each hold up to 100 references across devices. These expire when the underlying history is removed. Dismiss or snooze due reminders at the top of chat.

Use **Chat options** to pin a chat, assign a sidebar group, set its alerts or highlight up to 12 phrases. Phrase matches ignore case and apply to new messages. On wide desktops **Open split view** lets you watch another chat alongside the active one. Swap the panes to type there. The watching pane leaves unread markers alone. Reloading the same tab restores both panes if both chats are still open.

## Arrange your workspace

Open **Settings → Workspace layouts** for compact, comfortable or spacious rows, timestamp choices and consecutive sender grouping. Drag desktop dividers to resize the sidebars and split view. With a divider focused, use the arrow keys and Home or End. Enter or double-click restores the default. Use **Focus mode** to show the current chat on its own, then **Exit focus** to return.

Save up to 16 named layouts in this browser. Each keeps the selected chat, optional second chat across networks, widths and display choices. Closed and sensitive chats cannot be restored from a layout. Layout names stay readable in browser storage. References to chats use a hash of the network ID and folded target.

**Settings → Keyboard shortcuts** lets you reassign or disable workspace shortcuts. Editing, completion and the numbered EPIC commands have dedicated keys. The switcher shows current bindings. Use `>layouts` and `>focus` there to find the display controls.

On phones, tap the bell shortcut to visit the next chat with pending alerts. Its count shows how many other chats have alerts. Enable **Swipe between chats** in Settings to move through all chats or only unread chats, including ordinary channel activity. Swipe left or right on message text away from interactive elements and screen edges. These gestures skip sensitive chats.

## Control sign-in and storage

**Settings → Account security** lists devices, recent activity, background notification subscriptions and passkeys. An older sign-in may appear as **Existing session** until you sign in again. Device names are hints based on the browser and operating system. Revoke a session to disconnect that browser and remove its push subscription. IRC keeps running. You can require sign-in after inactivity across your devices. The timeout starts out disabled. Incoming messages and background refreshes do not count as activity. Signing out discards unsent drafts.

On HTTPS or localhost, choose **Add passkey** and confirm your password. Follow your device’s prompt, then try **Sign in with a passkey**. Keep your password for recovery, security settings and backups. Changing the password ends existing sessions and keeps registered passkeys. Remove any passkey you no longer control. The recent security log records sign-ins and administrative actions with a coarse device label. It leaves out chat text, server names, credentials and addresses.

Open **Chat options → History & privacy** to limit retention for a network or for one chat. The shorter age limit applies together with the existing row limit. Shortening a limit can immediately delete history. You can also remove a single line from **Message actions**, clear one side of a date or clear a conversation. This deletes local history and associated bookmarks, reminders and message notes. It has no effect on copies already delivered to others or saved in backups.

To keep a channel’s log, select **Permanent logging and statistics** in **History & privacy**, then **Review changes → Apply changes**. This is off by default and applies across devices. It keeps the channel’s remaining searchable history and new lines received while EPIC is connected, even when your browser is closed. It cannot recover expired lines or traffic EPIC missed. Direct messages, server windows and sensitive chats are ineligible.

Permanent logs bypass the network’s age and message limits and can grow indefinitely on disk. Manual deletion and removing the network still delete history. Turning logging off disables statistics and immediately reapplies the normal limits, which can delete older lines.

Open **Chat options → Channel statistics** to see activity over time, messages by hour, the busiest hour, the top ten speakers and totals for messages and participants. Choose the last 7, 30 or 90 calendar days including today, or **All time**. Times use your device’s time zone. The report counts retained messages and actions, including your own. Participants are distinct nicknames, ignoring ASCII case. A nickname change can count as another participant. Refresh the report for new messages.

**Sensitive chat** displays new lines only while the chat is open in a focused tab. Messages received while you are away cannot be recovered. EPIC Web skips saved history, draft recovery, automatic previews and alerts for that chat. Earlier history stays hidden while the setting is on unless you select the option to delete it. The IRC server, other users and scripts running inside EPIC can still see traffic. Use only trusted scripts.

**Settings → Backup and restore** creates an encrypted file containing settings and optional retained history. Choose a separate passphrase and keep it somewhere safe. Only a newly set up, empty installation can restore a file. Re-enter network credentials and review scripts and network settings before enabling them. File uploads, paste files, browser sessions, passkeys and push subscriptions stay outside the archive. Keep a separate [operator backup](deploy/README.md) for disaster recovery.

**System health** shows the last backup export, disk use, files due to expire and cleanup results. You can run cleanup early or open either file manager to expire active links.

## Install and choose alerts

Use your browser’s install or home screen command to open EPIC as a standalone app. It still needs a connection to the server. **Settings** offers desktop alerts for open tabs and optional **Background notifications** for supported HTTPS browsers using Apple, Google or Mozilla push services. Turn them on separately per device. Open tabs share desktop alerts and suppress them while you’re following the conversation in a focused tab. Without browser support for Web Locks, duplicate alerts are still possible. Push takes precedence over desktop alerts. The encrypted payload contains an activity type and message ID. Notifications leave out names, channels and text. Opening one goes to the message after sign-in. Signing out, changing the password or letting the session expire ends that subscription. Enable it again after signing back in.

In **Settings → Sounds and quiet hours**, choose a tone, schedule a quiet period using local time, or snooze alerts just on this device. Tones start off and need an open tab you have interacted with. Quiet periods suppress desktop alerts and tones. Background push stays visible and requests silent delivery from the operating system. Browser settings remain local after sign-out.

## Organize a network

Use `/nick NewNick` while connected to change your nickname. Once the server accepts it, EPIC Web saves the new nickname for that network and uses it on reconnect. Rejected changes and temporary nicknames used during login leave your saved nickname alone.

Drag a network heading or its dotted handle to move the whole group, including channels and direct messages. You can also tap the handle for **Up** and **Down** buttons or focus it and use the arrow keys. The order syncs across devices. Reloading a tab returns to the chat you were viewing there, as long as it's still open.

Select the sliders beside a network heading, edit **Network name** and choose **Save changes**. The name syncs across browsers. Renaming, saving unchanged settings and editing **Autojoin channels** keep the current connection. Adding or removing channels while online sends JOIN or PART. Changing the server, IRC identity, credentials or TLS settings reconnects that network.

When you join a channel, EPIC’s standard join notice, topic, member list, modes and creation time fold into one **Joined #channel** row. Select it to see each original line and timestamp. Consecutive joins by others, parts, quits, nickname changes and channel mode changes share a separate summary row. Search shows individual matches. In **Settings**, turn off **Collapse channel activity** to always see all events. Scripts that rewrite EPIC’s standard announcements can keep those lines separate.

On a compatible Linux host, an operator can [enable ident](deploy/ident/README.md). Set **Network settings → Identity, SASL & connection → Username** and select **Save changes**. Leaving it blank uses your nickname at save time, with unsupported characters replaced by underscores. Changing the username reconnects only that network. The helper answers matching IPv4 queries during registration. If servers report a different internal port, the operator can [enable automatic port matching](deploy/ident/README.md#server-port-aliases) once for all networks.

### Channel directory and controls

Use **Join channel → Browse channels** to request a list. Enter part of a name before requesting to narrow the results in EPIC. Up to 1,000 standard directory rows are shown. Filter by name or topic, sort by population or name and select **Join** to review the channel. EPIC’s normal output also appears in the console. Scripts that suppress or reformat replies can affect these views.

Open **Chat options → Manage channel** to read modes, edit the topic, inspect supported bans, exceptions, invite exceptions or quiets, and review moderation commands. The controls use the mode groups and ranks the server advertises. You may need channel privileges. Read the proposed EPIC command before confirming it. Aliases and hooks can affect the result. Select a nickname to see shared channels, recent messages and optional WHOIS output. Select the status dot beside the chat name for network limits, uptime, connection history and the last heartbeat.

### Nickname and away settings

In **Settings → This browser**, open **Nickname and away settings** for the current network. Choose up to five nicknames. Recovery makes one pass per connection, with at least a minute between attempts. Automatic away depends on a running tab and confirmation from your own entry in a joined channel. Tabs share a local activity time. Activity reported from another signed-in device delays automatic away. Use one browser for automation. A manual `/nick` or `/away` suspends that feature in this browser. If a connection or device changes, check your actual status before resuming. Turning off automation leaves any existing away status in place.

## Mute a sender

Open a direct message and select **Mute** (the bell on phones), or click a nickname in chat and choose **Mute notifications**. To mute a service before it messages you, open **Settings → Muted senders**, select the network, enter the nickname and press **Mute**. You can unmute it there even after closing the conversation.

New messages, mentions and notices from that nickname stay in chat and search without desktop alerts, highlights or unread badges. Existing history stays unchanged. Mutes follow the nickname regardless of capitalization, apply only to the selected network and sync across devices. Each browser still controls its own desktop notification permission.

## Compose and review

In a chat, paste text or use Shift Enter to add another line. Enter opens a review for a multiline or oversized message. Check the exact lines before sending, combine them in your draft or choose **Create paste**. The review splits at the IRC byte limit, respects emoji sequences, skips blank lines and sends up to 12 plain messages one second apart. A split line starting with a slash cannot run as an EPIC command. Switching chats stops the remaining lines. Suspected credentials and pasted commands prompt for confirmation. Warnings cannot catch every secret.

A paste uploads plain UTF-8 text of up to 128 KiB and puts a link into the draft. Anyone with the link can read it until it expires. Choose one hour, one day, seven days or 30 days. **Settings → Shared pastes** lets you copy and expire links, deleting the corresponding files. Copies already downloaded remain with their recipients.

The shared page renders the paste as escaped text, with a **Raw text** link. Its link card lists line count, byte size and expiration. Anyone with the link, including a preview bot, can still read the entire paste. Legacy `.txt` links offer the page to clients that prefer HTML. Append `?raw=1` to the text link for the exact original bytes. To reshare a paste with a bot that skips text files, copy the new link from **Shared pastes**.

Select text and open **Formatting and templates** to style it, choose a color or remove formatting. **Message templates** saves reusable text in this browser, including optional `{nick}`, `{chat}`, `{selection}` and `{cursor}` placeholders. Inserting a template changes your draft. Templates remain on the device after sign-out. Avoid private information on shared devices.

**Settings → Send delay** gives you 3, 5 or 10 seconds to cancel before sending ordinary messages and images. It starts off disabled. Commands run immediately. During the countdown, press Escape or **Cancel send** to keep the draft. Switching away cancels a pending countdown. Use **Drafts** to review drafts in this tab, return to a chat or discard a draft after confirmation.

## Share an image

In a channel or private chat, paste a screenshot into the message box with ⌘V or Ctrl+V. Check the preview, choose a link lifetime of **1 hour, 1 day, 7 days or 30 days** (default), add an optional caption and press **Enter** or **Send**. Press **Escape** or select **Remove image** to cancel before uploading. The preview stays in the current browser until you send it.

EPIC Web stores the image on your server and sends a regular IRC message with a random link. **Anyone with that link can view the image for up to 30 days**, even if you shared it in a private conversation. If you change chats during the upload, the completed link stays in the original draft for you to send.

Open **Settings → Uploaded media** to see your active uploads and their expiration dates. Select a thumbnail to check the full image. Choose **Expire link** and confirm to permanently delete that image from the server. The link stops working immediately and connected EPIC Web tabs hide its preview. The original chat message stays in place. Recipients and preview services may still have copies.

Attach up to four PNG, JPEG or WebP images. Select each to edit the caption, set its lifetime or change its position. The local editor can crop, draw, highlight, add arrows or cover sensitive details with opaque black pixels. Apply edits and review them before sending. Highlighting leaves the underlying text visible. Each image is limited to 8 MiB, 24 megapixels and 8192 pixels per side. The browser redraws the pixels before uploading to omit the original filename and metadata. Animated images become still images.

## Choose which links expand

Open a channel and select **Previews** (the chain-link icon beside search on phones). You can also open **Settings** with the channel selected. In a direct message, open **Chat options → Link previews**. The choice syncs across devices for that conversation on that network. Sensitive chats skip automatic previews.

| Preview setting | What happens |
| --- | --- |
| Account defaults | Follow **Settings → Preview defaults**. |
| Expand automatically | Show page cards and allowed media as you scroll. |
| Media only | Skip page cards. Keep uploads, direct images and videos. Useful when a bot already posts titles. |
| Click to expand | Wait until you open an individual preview before loading it. |
| Off | Leave the original links clickable without loading previews. |

Existing **Images only** choices become **Media only**. That option follows your default for starting media collapsed. The account’s image and video permissions apply in every mode.

Your uploads and direct image links from other people appear beneath the original messages, including in scrollback. Select a thumbnail to open the larger viewer. Press **Escape** to close it, or use the chevron on a thumbnail to collapse just that image.

EPIC Web previews up to three distinct links per message. A web page can supply a title, description and thumbnail. A card always shows the linked hostname. Pages without usable metadata stay clickable. Direct PNG, JPEG, WebP and GIF links also work, including common `format` and `fm` query parameters.

Previews load as you scroll. External sites see the EPIC server’s IP address when it fetches a preview. Opening the original link visits the site directly in your browser. Use the chevron to hide one preview in the current tab.

Direct MP4, M4V, MOV, WebM and OGV links can play inline with browser controls. Videos start paused. EPIC streams files up to 128 MiB when the host supports byte ranges. Hosts that only send whole files have a 16 MiB limit. If loading or playback fails, select **Retry** or use the original link. Pasting a file into the composer still supports images only.

**Settings → Across devices** syncs preview choices, channel activity grouping and timestamp seconds. Opening EPIC Web in a browser with older settings imports its non-default choices where the server has no saved preference. Desktop notification permission, forced monospace and the member list stay local to the browser.

- **Start previews collapsed** waits for you to open a card, image or video before loading it.
- **Show link previews** controls page cards. An earlier opt-out from external images keeps page cards off until you enable them.
- Turn off **Preview external images and videos** to hide external thumbnails and direct media while keeping local uploads and card text.
- Turn off **Show image and video previews** to hide all media, including uploads.

## Develop EPIC scripts

In **EPIC scripts**, search **Explore** to find live aliases, hook names and counts, variables and settings on a network. The lists omit variable values and hook bodies. Choose a matching literal declaration to jump to the source. The editor shows usage hints for common commands. **Networks** compares the saved file to the last reported load on each network. Choose which online networks should load that exact revision.

**Test draft** runs the current editor text in a separate container with no external network access. EPIC starts with a synthetic conversation between Alice and Bob in #lab. Enter up to eight commands or messages to try after loading. Compare display output with lines the interpreter would send. Each run starts fresh and leaves the saved library and live networks alone. The test uses the draft and built-in library only. It stops collecting after one second of output, 200 lines or 64 KiB. A test cannot predict how a real server or another loaded script will respond. Only run trusted scripts, and keep secrets out of test text.

**Console** runs commands in the selected live interpreter. Review the destination and command carefully. A command or alias can send messages or change the connection. Use [script controls](epic/README.md#add-commands-and-panels-to-chat-options) to add status, shortcuts and small forms to chat.

## Make a theme

Open **Themes** from the palette icon or **Settings**. Try **Phosphor** for green text and inline `<nick>` prefixes, **Amber** for a warm terminal, **Paper** for a light reading view or **System** to follow the device. The original dark theme is **Midnight**.

1. Choose a starting point. Editing a preset makes a named copy. Use **Duplicate theme** to branch off an existing custom theme.
2. Change colors using swatches or hex values. **Text** controls the fonts, size, line height and nickname weight. **Layout** offers columns, stacked messages or inline nicks, plus timestamps, row spacing, widths, alternating rows and corner radius. Adjust the nickname palette, your own nick and the first 16 IRC colors separately.
3. Check the sample and contrast report. **Preview workspace** shows your real chats. **Cancel** discards the draft. **Save & apply** syncs the library and the selection to other signed-in devices. Browser-specific preferences like forced monospace still apply.

Use **Export theme** to save a theme as a portable JSON file. **Import theme** makes a new editable copy. Files are limited to 16 KiB and the library holds up to 24 custom themes. The editor validates [the supported colors, fonts and layout ranges](themes.ts) before applying them. Files cannot load scripts, external resources or arbitrary CSS.

If a theme makes it hard to use chat, open `/?theme=safe` on your instance. This uses Midnight on that page without deleting your library. Choose a readable theme and save to leave recovery mode. The theme editor itself always uses a separate, readable palette.

## IRC server certificates

Leave **Use TLS** and **Verify server certificate** enabled when possible. A server can reject reverse DNS and still let you sign in. A certificate verification failure happens earlier, before EPIC sends a nickname or any saved credentials.

For a network with an expired or otherwise invalid certificate, leave **Use TLS** on and uncheck **Verify server certificate** in network settings. Choose **Connect now and after restarts**, then save. This network will accept any certificate, including replacements, without a fingerprint prompt. Changing the host or port resets verification in the form.

**Unverified TLS** encrypts the connection but cannot confirm who is on the other end. An impostor could read messages and passwords. Avoid sending secrets in this mode. You must explicitly clear or re-enter any saved IRC passwords when switching to it. Click the **Unverified TLS** warning in chat to reopen settings and turn verification back on.

### Trust a specific certificate

For a private network with an intentionally self-signed certificate, ask the operator for the **SHA-256 fingerprint of the client-facing certificate** through a trusted channel. This differs from a user certificate fingerprint for services and from a server-link public key fingerprint.

1. Open **Review settings** after a failed connection, or use the sliders beside the network name. Choose **Inspect certificate**. Inspection makes a separate TLS handshake with no IRC login.
2. Check the hostname, port, certificate name and expiration. Compare the full fingerprint with the operator's copy. If the name differs, confirm that the operator intends this certificate for this exact endpoint. Stop if anything is uncertain.
3. Once verified, check the confirmation box, choose **Trust this certificate**, enable **Connect now and after restarts** and save. An inspection expires after ten minutes if you have not saved it.

This trusts one exact certificate in place of the usual issuer and name checks for that network. Expired, future and replacement certificates are rejected. Verify a replacement separately before updating the saved fingerprint. If the server switches to a publicly trusted certificate for its hostname, choose **Use standard verification** and save. Do not use plaintext as a certificate workaround.

## Self-host the beta

Download [docker-compose.yml](https://github.com/wjrus/epicweb/releases/download/v0.1.0-beta.2/docker-compose.yml) from [0.1.0 Beta 2](https://github.com/wjrus/epicweb/releases/tag/v0.1.0-beta.2) into an empty directory. You can verify it against [SHA256SUMS](https://github.com/wjrus/epicweb/releases/download/v0.1.0-beta.2/SHA256SUMS). You need Docker with Compose v2 or newer and internet access for the first build. Docker fetches the pinned source commit, builds EPIC5 and bundles the web client. No separate Node installation or Git checkout is needed.

Review the file, then run these commands from its directory in a macOS or Linux shell.

```sh
docker compose up --build --detach --wait
private=$(mktemp -d)
(umask 077; docker compose exec -T web node server/owner.ts --setup-html > "$private/start.html")
printf 'Open %s/start.html in your browser\n' "$private"
```

Open the private HTML file, choose your owner password and delete the file. **Keep the redirection to a private file.** The page contains a one-time login secret. Issuing a new page invalidates the previous one. After setup, sign in at [localhost:8787](http://localhost:8787). Use [Try it](#try-it) to connect to IRC and load your first script.

The default port binds to loopback. To change it, set `WEB_PORT=8877` in a `.env` file before starting. For a public server, set `ORIGIN=https://irc.example.org` to your exact HTTPS origin, configure the [reverse proxy](deploy/README.md) and keep the Docker ports private. By default, send all requests to the web port. The split nginx example requires the optional `frontend` profile.

Both beta downloads use Compose project `epicweb-selfhost`. Beta 2 moves IRC out of `web` into a separate `irc` service. If you already run Beta 1, follow the [upgrade steps](#upgrading-an-existing-installation) before starting Beta 2.

## Upgrading an existing installation

Keep your Compose project name and preserve all named volumes. Back up `data` and `keys` before upgrading. Starting with Beta 2, include `notifications` in [protected backups](deploy/README.md#data-and-credentials) even on HTTP. It holds the key for private notes, saved searches and watches. Never use `docker compose down -v` on an installation you want to keep. [Managed deployments](deploy/README.md#updates-without-interrupting-irc) handle the switch automatically.

For a manual upgrade from an installation without `irc`, use the updated Compose file in the same project. Build first, then stop the old IRC owner before starting the new one. This reconnects each network once. Keep your existing password and skip setup.

```sh
docker compose build &&
  docker compose stop web &&
  docker compose up --no-build --detach --wait
```

For later web-only updates, use `docker compose up --build --no-deps --detach --wait web` to leave `irc` and `engine` running. Update all affected services together when changing their shared code or configuration.

## Run locally

From a source checkout, use the included `compose.yaml`, Docker with Compose v2 or newer, and Node 24.12+ for the local setup helper. The first build compiles EPIC and bundles the client. It downloads the specified archive with a byte-identical Debian mirror as fallback. Both paths verify the pinned SHA-256 before extraction.

```sh
docker compose up --build --detach --wait
private=$(mktemp -d)
node scripts/make-setup.ts http://localhost:8787 "$private/start.html" |
  docker compose exec -T web node server/owner.ts
open "$private/start.html"  # macOS
```

The helper writes the private link to a new mode-0600 file and pipes only its digest to the server. Reissuing a link invalidates the previous one and works only before the initial owner password is set. Use [the local client](http://localhost:8787) for later sign-ins. For HTTPS, remote deployment and backups, see [operations](deploy/README.md).

## System health and recovery

Open **Settings → System health** or search for **System health** in ⌘/Ctrl K. Check how long each network has been connected, whether the IRC service answers, local database space and upload cleanup. **Stream diagnostics** shows how often a connection resumed, how much replay data the web service holds and this tab’s recent rendering delay. Samples measure frame timing in the visible tab. They exclude time in transit from IRC.

Tabs with the same session and client build can share a single connection using a SharedWorker. Browsers without this feature open a connection per tab. The server keeps a short replay window in memory. A dropped connection can resume for up to 30 seconds, within 512 events and 512 KiB per stream. If a gap is too large, the browser refreshes state and history. Replacing the web service clears replay data. Logging out retires the stream.

The transcript keeps a moving window of full rows with placeholders for distant lines. A focused row or selection can stay mounted. Load older pages in a chat search without keeping every earlier result on screen at once.

If a live interpreter needs recovery, open its network settings and choose **Restart EPIC on this network**. Confirm to reconnect only that network using its saved settings and autoload scripts. Temporary aliases disappear. Other connections and unsent drafts stay in place. Operators can [stage an individual engine](deploy/README.md#stage-an-individual-engine) for this action.

## How it works

- The `web` service authenticates browsers, handles uploads and forwards signed-in requests over a private Unix socket. A read-only worker searches SQLite with a bounded, disposable in-memory trigram index. Server-sent events carry snapshots, incremental messages, roster edits and read counts. After a web restart, browsers reconnect and fetch the latest state and history.
- The `irc` service owns the IRC connections, talks to EPIC and records messages in SQLite even while `web` is down. It verifies IRC certificates by default and handles optional password and SASL negotiation. Both services run on Node 24.
- `runner/` supervises the native processes in a separate, unprivileged container without an external network. A shared Unix socket carries typed commands, display records and IRC data. The engine has no database, storage key, web credentials or Docker socket. All networks belong to the same trusted owner and share this sandbox.
- The `lab` service runs the same EPIC binary with a separate socket, temporary filesystem and process namespace. It has no access to the live engine socket or persistent data. If it is unavailable, draft tests fail closed.
- [The EPIC adapter](engine/README.md) adds explicit channel or query context and structured display output. The browser sees the messages EPIC displays after hooks. The relay separately tracks membership, nicks, channel topics and modes, including when scripts suppress display.
- `client/` builds a static application with local fonts and no remote asset dependencies. See [the API contract](contract.ts) and [runner protocol](protocol.ts).
- Each network can reconnect with backoff and restore up to 30 joined channels. A part or kick removes the channel from autojoin. Drafts stay in their browser tab. A lost send response triggers a check against the interpreter bridge’s recent acceptances. This cannot prove delivery to other IRC users. The browser never automatically resends an uncertain line.
- [Production deployments](deploy/README.md#updates-without-interrupting-irc) serve browser assets and previews separately. Updating either `frontend` or `web` leaves IRC sockets and EPIC interpreters running.

## Limits

This is a private client for one owner with up to 12 networks. It supports public DNS hostnames on the [listed IRC ports](contract.ts), `#` and `&` channels, and EPIC-compatible ASCII nicknames up to 30 characters. Direct connections to private addresses are blocked. Plaintext IRC is opt-in and cannot use stored passwords. IRC keys or secrets typed into commands may be visible to scripts. Use the credential fields for account authentication.

Each interpreter uses a single headless EPIC window. Full-screen terminal scripts, keyboard bindings, external DCC, detached jobs, language extensions and direct `/server` connections are outside this build. `/exec` is available inside the restricted container. Restarting the host, `irc` or `engine` interrupts IRC. History covers messages received by the running client. It cannot reconstruct messages sent during a network outage.

If history storage stalls, IRC can keep operating. A temporary queue per network holds up to 512 lines or 512 KiB of message fields. Retries preserve the original timestamps. A full buffer drops subsequent lines and reports a gap in the network console after recovery. The buffer cannot survive a process crash.

The script library accepts up to 32 files, 128 KiB each and 1 MiB total. Files written by scripts and ad-hoc aliases are temporary. Save durable source in the editor. SQLite retains approximately the last 100,000 displayed lines per network plus older lines in channels with permanent logging enabled. Age limits can shorten ordinary history. New unsolicited senders overflow into the network console at 256 visible chats. Close a chat to hide it. Removing a network deletes its history.

## Verify

```sh
npm ci --ignore-scripts
npm --prefix client ci --ignore-scripts
npm run check && npm run lint && npm test
npm --prefix client run lint && npm --prefix client test && npm --prefix client run build
node --test test/security-browser.ts
scripts/verify-deploy
scripts/verify-engine --browser
```

The tests need OpenSSL. The last command also needs local Chrome and Docker. It builds the native binary, uses a temporary Compose project and exercises the real engine against a synthetic loopback TLS IRC server. It verifies that web replacement preserves the original IRC connection, a live alias, sign-in and messages received during the restart. It also checks setup, certificate review and rotation, scripts, chat, image uploads and previews, search, theme editing and synchronization, tab closure, mobile layout, password changes and logout in Chrome. Omit `--browser` to run just the native and service integration tests. No test joins a public IRC network.

## Upstream notices

- [EPIC Software Labs and contributors](licenses/epic5.txt). The [official EPIC5 Git repository](https://git.epicsol.org/epic5.git/) contains the `epic5-3.0.3` tag. The engine image carries the original release archive with file-specific notices.
- [The Lounge and Shout contributors](licenses/the-lounge.txt). See [adapted client files](client/src/lounge/README.md) and [server-side handling](server/irc.ts).
- The static bundle includes dependency and IBM Plex license notices.
