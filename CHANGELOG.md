# EPIC Web changelog

[All releases](https://github.com/wjrus/epicweb/releases) · [Commit history](https://github.com/wjrus/epicweb/commits/main/) · [Self-hosting guide](README.md#self-host-the-beta)

## [Unreleased](https://github.com/wjrus/epicweb/compare/v0.1.0-beta.1...main)

### Added

- **ANSI and EPIC colors.** Messages, script output and MOTDs now display foreground and background colors. [Import and load the updated custom script](epic/README.md) to send `/rainbow <text>` in channels and private chats. Installing the display update replaces the IRC service and reconnects networks once.

- **Optional ident.** [Install the Linux host helper](deploy/ident/README.md) to answer matching IPv4 queries with the configured IRC username during registration. This takes effect on the next connection without restarting existing networks.

- **Workspace layouts.** Save named layouts across networks, resize desktop panes, adjust density and timestamps, group consecutive senders and toggle focus mode. Reassign workspace shortcuts or turn them off.
- **Mobile and alerts.** Jump to unread chats, opt into swipe navigation and keep the composer visible above the keyboard. Show unread counts in the favicon and page title. Choose a browser sound and local quiet hours or snooze alerts on this device.

- **Channel directory and controls.** Browse EPIC’s channel list and review topic, mode, access list and member changes before sending. Inspect a member’s shared channels, recent messages and WHOIS output. Network details show connection history, the latest heartbeat and advertised limits.
- **Presence.** Set preferred nicknames, automatic recovery and idle away for this browser. Manual commands and recent activity from other signed-in devices take priority.
- **Paste previews.** Share a readable page with link metadata and a raw text option. Both links expire together. The description includes size and expiration without quoting the paste.

- **Script workbench.** Browse live alias, variable, setting and hook names, jump to definitions, compare loaded revisions, load selected networks and review commands in a live console. Test a draft with a disposable EPIC process in a separate networkless lab. This adds the `lab` service and volume and replaces the engine and IRC services, reconnecting networks once.
- **Connection details.** Keep the last 20 connection periods and report latency when the existing idle heartbeat gets a timely response. The client sends no extra requests to IRC.
- **Script controls.** Show status, badges, buttons, member actions and simple forms with `/webui`. Generated commands go to the composer for review.

- **Account security.** Add passkeys alongside your password, review and revoke devices, set an inactivity timeout and inspect recent sign-ins and administrative actions.
- **History and privacy.** Choose retention by network and chat, remove individual messages or date ranges and use a foreground-only sensitive chat. Installing these controls replaces the IRC service and reconnects networks once.
- **Backup and storage.** Export encrypted settings and optional history, restore to a fresh installation and review file expiration, cleanup and backup activity in System health.

- **Find and follow conversations.** Save searches as live views, watch phrases, nicknames and channel activity, and review unread chats grouped by conversation. Focus on a participant, jump to a date or browse shared links and media.
- **Private notes and snoozes.** Keep a note on a message, chat or nickname. Pause notifications for a chat across devices. Preserve the `notifications` volume on HTTP and HTTPS installations for encrypted notes, saved searches and watches.

- **Compose and review.** Preview multiline messages, create expiring plain-text pastes, format text and insert personal templates. Add a short cancel window in Settings. Review unsent drafts and resume a conversation from one list.
- **Image groups and editing.** Attach up to four images with individual captions and lifetimes. Reorder, crop, draw, highlight and redact before uploading. Reload recovery keeps eligible groups together.

- **System health.** Inspect network uptime, reconnections, browser rendering delay, stream recovery, upload cleanup and storage from Settings. Restart a single interpreter or stage a compatible engine for one network. Installing this capability replaces the IRC and engine services and reconnects all networks once.

- **Catch up.** Review mentions, highlights and direct messages across networks with nearby conversation, read through a specific line and search by sender, chat, date or image. Bookmark messages, schedule reminders and quote excerpts in a draft.
- **All unread.** Include ordinary channel messages in Catch up. Browse older results, apply search filters from a form and see matching text in context. New activity waits while you read. Undo a dismissal or set a reminder without leaving the inbox.
- **Keyboard navigation.** Use Alt Shift ↑/↓ to skip to unread chats. In ⌘/Ctrl K, combine chat and network names, press Alt U to see unread chats, or start with `>` for actions and `/` for commands.
- **Chat options.** Pin chats, organize groups, choose alerts and highlight phrases. Watch a second chat on wide screens. Use ⌘/Ctrl K for recent chats, actions and live EPIC aliases.
- **EPIC tools.** Scripts can define text panels and shortcuts with `/webui`. The editor includes syntax coloring, line numbers, load reports and the last ten encrypted revisions. Collapse private WHOIS, WHOWAS and LINKS replies.
- **Install and choose alerts.** Add EPIC to the home screen and opt in to background notifications on supported HTTPS browsers. Preserve the new web-only `notifications` volume for the push identity. No chat text is included.
- **Image lifetimes.** Choose one hour, one day, seven days or the existing 30-day lifetime for each upload.

- **Uploaded media.** Visit **Settings → Uploaded media** to review active image links and expire individual links before 30 days. Expiring a link deletes the file immediately and removes previews from connected tabs. Messages and downloaded copies remain.
- **Draft recovery.** Refreshing in the same tab restores unsent messages and prepared images in open chats without sending anything. The update button warns about excluded commands, sensitive conversations and storage failures. Finish existing drafts before the first refresh to enable recovery.
- **Update notice.** Open chats now show a banner when a new web client is available. Reload when ready or dismiss that update. Refresh existing tabs once to enable these notices.
- **Emoji suggestions.** Type `:sm` in a message or image caption to see matching emoji. Choose with ↑/↓ and press Tab or Enter, or tap a suggestion. Escape keeps the original text.
- **Mute senders per network.** Use the bell in a direct message, click a nickname or open **Settings → Muted senders**. Messages and notices remain searchable without desktop alerts, highlights or unread badges. Mutes sync across devices.
- **Channel preview controls.** Select **Previews** beside search to follow account defaults, expand automatically, show only media, load on click or turn previews off. Existing **Images only** choices carry over to **Media only**.
- **Inline video.** Direct MP4, M4V, MOV, WebM and OGV links open in a paused player when the browser supports the format. The authenticated preview proxy streams videos up to 128 MiB from hosts supporting byte ranges. Whole-file previews remain limited to 16 MiB. Failed previews now offer **Retry**.

### Changed

- **Confirmations.** EPIC now asks for confirmation inside the app, including over open dialogs. Cancel or press Escape to return to your work. Network settings explain which username ident uses. Browsers still control warnings when leaving a page with unsaved edits.

- **Channel joins.** Select **Joined #channel** to expand the original join notice, topic, member list, modes and creation time, including in saved history. Turn off **Collapse channel activity** in Settings to keep all lines visible.

- **Safer input.** Tab completion prioritizes recent participants. The composer warns about pasted commands and likely credentials. Multiline review blocks command fragments and preserves unsent lines if a send fails.

- **Long conversations and reconnects.** Distant lines use measured placeholders, previews reserve space and search pages stay bounded. Compatible tabs share a live connection. Short interruptions can replay missed activity without fetching the entire conversation again.

- **Return to reading.** Go back to your previous position after jumping to a message. Split view also remembers the second chat when you reload the tab.
- **Reading and performance.** Recover the same spot after switching chats or reloading. Jump to the first unread line even beyond one page. Search runs in a separate worker. Large rosters send incremental updates, and distant previews release memory while keeping their space.
- **Reliability.** Short storage failures buffer history without dropping IRC. Longer failures report gaps. Network edits check for stale changes and lost send confirmations trigger a receipt check. This upgrade replaces the interpreter and IRC service, reconnecting networks once. Later palette and display-only changes leave IRC running.

- **IRC stays connected during web updates.** A dedicated `irc` service keeps EPIC sessions, live aliases and message history running while `web` or `frontend` restarts. The first upgrade reconnects once. `scripts/deploy` handles the switch. For manual upgrades, [build first and stop the old web service](README.md#upgrading-an-existing-installation) before starting the new services with the same volumes.

### Fixed

- **Ident replies.** The optional Linux helper now reports `UNIX` so ircu can accept the username. Set [`IDENT_PORT_ALIASES=auto`](deploy/ident/README.md#server-port-aliases) to handle different internal server ports across networks when the peer and public client port identify one registration. Existing strict matching and manual rules remain available. [Update the installed responder](deploy/ident/README.md#disable-upgrade-or-remove) separately. Existing connections are unchanged until they reconnect.

- **Chat spacing.** Aligned message timestamps, sidebar badges, member rows and composer controls. Narrow screens now leave more room for channel names and multiline drafts. Member filtering, suggestions and formatting controls stay within the visible area above the phone keyboard.

- Keep action labels and icons aligned across dialogs and menus. Keep the Settings header visible while scrolling and give controls room on narrow screens, including separate Save search and Refresh buttons in Catch up.

- Separate the sender from the message preview in Message actions, align the private note button with other actions and leave more space before Delete local copy.

- Inset the message action button from the highlighted row edges and center its three dots, bookmark and reminder icons on hover and keyboard focus.

- Bound large EPIC channel lists to keep networks online and reject reviewed actions if the connection changed. This update replaces the IRC service once and includes an optional registration signal for a host ident responder. No public listener is installed by the application.

- Keep commands and messages submitted immediately after joining or reconnecting in order with EPIC’s channel state.

- **Desktop alerts across tabs.** Coordinate open tabs to avoid duplicate alerts and skip alerts for conversations you’re already following in the foreground. Background push settings stay the same.
- **WHOIS in the current chat.** Replies to `/whois nick` appear in the channel or conversation where you ran the command. They are never posted to the chat. Updating the EPIC engine reconnects IRC.
- **Follow the latest message.** Image-heavy chats stay at the bottom as previews load after a refresh or a tab switch. Scrolling up to read older messages still holds your place.
- **Resume typing after a tab switch.** On desktop, returning from another tab restores the message box when the page or transcript had focus. Search, dialogs, other controls and selected text keep their focus.
- **Keep your nickname on reconnect.** Once the server accepts `/nick NewNick`, EPIC Web saves it for that network without interrupting the session. Rejected changes, forced renames and temporary login nicknames leave your preference intact. Saving an unrelated edit from an older settings tab also preserves the new nickname. [`0f77105`][0f77105]

## [0.1.0-beta.1](https://github.com/wjrus/epicweb/releases/tag/v0.1.0-beta.1) — 2026-12-21

The first public beta brought persistent EPIC5 sessions, native scripting and a browser client together in a [single Docker Compose download](https://github.com/wjrus/epicweb/releases/download/v0.1.0-beta.1/docker-compose.yml).

### December 20 · First public build ([`805edf1`][805edf1])

- **Persistent IRC.** Each network runs its own EPIC5 3.0.3 interpreter. Closing the browser leaves it connected. Channels, private conversations, read positions and searchable scrollback follow you across devices.
- **Native scripting.** The browser editor can load EPIC aliases and hooks live or autoload scripts on reconnect. The chat interface uses The Lounge’s formatting, nickname colors and input history.
- **Certificate pinning.** Inspect an IRC server’s certificate before signing in and trust that exact certificate for one host and port.
- **Custom themes.** Start with eight presets, edit colors, typography and message layout, and preview changes in your chats. The theme library syncs across devices and supports JSON import and export.
- **Local diagnostics.** The sample `/webinfo` alias displays the EPIC version and your current nickname without sending anything to IRC.
- **Legacy TLS servers.** Networks can opt out of certificate verification individually. TLS still encrypts the connection, but the server’s identity goes unchecked. Verification stays on by default.

### December 20 · Images and aliases

- **Paste to upload.** Paste an image into the composer, preview it and add a caption. Uploading starts when you send. Anyone with the resulting IRC link can view the image for up to 30 days. [`11a956e`][11a956e]
- **Inline images.** Uploads and direct image links from other people appear in chat and scrollback. Collapse a thumbnail or open it in the larger viewer. [`fc05e48`][fc05e48]
- **Reloadable aliases.** [`custom.epic`](epic/custom.epic) combines `/webinfo` with `/shrug`. Use `/shrug` with optional text to send `¯\_(ツ)_/¯` in the current channel. [`70427e2`][70427e2]

### December 21 · Networks and conversations

- **Fewer reconnects.** Renaming a network or editing its autojoin list keeps the interpreter running. Split deployments can replace the frontend while IRC stays connected. [`df97a83`][df97a83]
- **Sidebar and chat.** Give each network a custom heading. Link cards show page titles, descriptions and thumbnails, with an option to wait for a click before loading previews. Consecutive joins, parts and mode changes fold into one expandable row. Search still finds individual events. [`b51e412`][b51e412]
- **Channel controls.** Activity summaries now include quits and nickname changes. Choose **Images only** in a channel to keep pictures visible and skip page cards when a bot already posts titles. [`9869a41`][9869a41]
- **Shared preferences.** Reorder whole network groups by dragging, tapping or using the keyboard. Network order, preview choices, activity grouping and timestamp precision sync across devices. Each tab restores its own chat on reload. [`3b2710e`][3b2710e]

### December 21 · Packaging the beta

- **Standalone installation.** The Compose file builds from the exact release commit. A container command creates the private setup page. No local Node.js installation or Git checkout is required. [`4b2b0de`][4b2b0de]
- **Upstream source.** The [engine guide](engine/README.md) identifies the official EPIC5 repository and the `epic5-3.0.3` tag that matches the release archive. [`34139be`][34139be]

[805edf1]: https://github.com/wjrus/epicweb/commit/805edf153d931a74b83ed4e30046593134b91323
[11a956e]: https://github.com/wjrus/epicweb/commit/11a956ee3583ad48aabe22b0fa13f4242380f4b1
[fc05e48]: https://github.com/wjrus/epicweb/commit/fc05e487a7d2473af64d3733cb39f73a7a1b891a
[70427e2]: https://github.com/wjrus/epicweb/commit/70427e22f949973fd1cac91e438c333bbc8fea8b
[df97a83]: https://github.com/wjrus/epicweb/commit/df97a83680408fc5849995751954fb4765a2e061
[b51e412]: https://github.com/wjrus/epicweb/commit/b51e4124d386a81de5e28c14c6c4b6db09263c77
[9869a41]: https://github.com/wjrus/epicweb/commit/9869a41d2e21838964a9c5586735a1e3b0708f36
[3b2710e]: https://github.com/wjrus/epicweb/commit/3b2710e1e29cf6176dcbe4e6154d7b8f474e80ff
[4b2b0de]: https://github.com/wjrus/epicweb/commit/4b2b0ded1cc5f44f0d75f6c911f976069fcd943c
[34139be]: https://github.com/wjrus/epicweb/commit/34139bea92915c2faba83285bf99048404efe3b4
[0f77105]: https://github.com/wjrus/epicweb/commit/0f77105a7d0a4527476c5117cbd31853a284d965
