# Using Ghostlight

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

Ghostlight keeps IRC connected when you close the tab or sign out of a saved account. Sign in on another device to pick up the same conversations, including messages that arrived while you were away. To leave just the current network, use **Disconnect** in its settings or type `/quit`.

## In this guide

| I want to… | Go to |
| --- | --- |
| Start chatting | [First connection](#try-it) · [Keyboard shortcuts](#keyboard-shortcuts) · [Networks](#organize-a-network) · [Certificates](#irc-server-certificates) |
| Find something I missed | [Catch up](#catch-up-and-find-a-message) · [Search](#search-history) · [Watches](#saved-searches-and-watches) · [Notes and reminders](#notes-bookmarks-and-reminders) |
| Control notifications | [Alerts and quiet hours](#install-and-choose-alerts) · [Mute a sender](#mute-a-sender) |
| Write and share | [Compose](#compose-and-review) · [Pastes](#share-a-text-paste) · [Draft recovery](#draft-recovery) · [Images](#share-an-image) · [Link previews](#choose-which-links-expand) |
| Customize the client | [Layouts and mobile navigation](#arrange-your-workspace) · [Themes](#make-a-theme) · [EPIC5 scripts](#develop-epic5-scripts) |
| Manage my data | [Sign-in](#control-sign-in-and-storage) · [Retention](#history-limits-and-deletion) · [Permanent logs and statistics](#permanent-channel-logs-and-statistics) · [Sensitive chats](#sensitive-chats) · [Backups](#backup-and-restore) |

## Try it

| How you enter | What you can do |
| --- | --- |
| [Join #stage](https://ghostlight.chat/guides.html#chat) as a guest | Pick a nickname or leave it blank for an automatic one. **Leave** ends your session. If you close all your tabs, you have 30 seconds to return. |
| **Sign up** or **Sign in → Public account** | Share one persistent local IRC connection, nickname, history and EPIC5 interpreter across devices. When registration is open, sign up from guest chat to keep that conversation. Signing in to an existing account discards the guest session. |
| Sign in as the **Server owner** | Connect to your own choice of networks. Each has its own connection, nickname and channels. Your networks normally share one private EPIC5 interpreter. |

On a shared site, use `/chat` for public chat and `/owner` for the owner workspace. Separate installations may have a single sign-in option. A community account belongs to the site where you created it, even when [Friends](../demo/friends.md) connects several IRC servers.

New owner accounts start with [Join an IRC network](https://ghostlight.chat/guides.html#join), [Host a community](https://ghostlight.chat/guides.html#host) and [Restore a backup](https://ghostlight.chat/guides.html#restore). Restore requires an empty installation. Hosting requires the [optional community services](../demo/README.md#start-a-server-from-your-settings).

Owners can open **Settings → Server hosting → Server identity** to choose the network name, a welcome channel (`#stage` by default), the greeting before sign-in and a formatted IRC message of the day. New workspaces and direct guests join the welcome channel automatically. Existing profiles keep their channels. Use **Announce** to [review and send a notice](../demo/README.md#server-identity-and-announcements) to everyone online across linked servers. Look for a notice from Ghostlight, usually in the server console.

On community servers, [image uploads, shared pastes, previews and background notifications](../demo/README.md#member-access) start enabled for registered members. The host can disable each feature. Guests have a limited set of chat commands. Members can [try an alias](https://ghostlight.chat/guides.html#scripts) when the server supports script isolation.

In the owner workspace, **Add network** lists existing connections under **Saved profiles**. Choose one to edit or connect it in place. Saved passwords stay on the server. **Custom network** accepts a hostname or a hostname and supported port. Pasting a port leaves TLS and verification settings unchanged. You can join channels later with `/join #room` or [browse the directory](#channel-directory-and-controls).

With [managed hosting](../demo/README.md), **Local IRC** shares the private EPIC5 process with your other networks. Your owner profile receives operator privileges. Guests and public accounts cannot access your private networks. You can save an offline profile while Local IRC is off. See [public account moderation](../demo/README.md#manage-public-access) for server kicks and bans.

**Settings** opens to **Appearance**. Choose a section from the sidebar on desktop or the menu at the top on phones. Open a tool such as **Shared files → Uploaded media** and use the back arrow or Escape to return one level. You can also switch sections directly. The × closes Settings.

## Keyboard shortcuts

| Action | Default keys or command |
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
| Change the theme | Palette icon, **Settings → Appearance → Themes** or Alt Shift T |
| Search this chat | Magnifying glass in the chat header |
| Attach an image | Paste, drag into the input bar or use the paperclip |
| Save a script | ⌘/Ctrl S in the editor |
| Leave one network | Disconnect in network settings or `/quit`. Signing out only closes the web session. |

In the chat switcher, combine parts of a network and chat name to narrow the list. Use ↑/↓ or Page Up and Page Down to browse, then Enter to choose. Selecting a command puts it in the input box for review.

**Settings → Keyboard shortcuts** lets you reassign or disable workspace shortcuts. Editing, completion and the numbered EPIC5 commands have dedicated keys. The switcher shows current bindings. Use `>layouts` and `>focus` there to find the display controls.

On desktop, returning to the tab puts the cursor back in the message box if the page or transcript had focus. You can still scroll the transcript with the keyboard and select text to copy. Typing with the transcript focused resumes your draft unless you have text selected.

## Organize a network

With multiple networks, drag a network heading or its dotted handle to move the whole group, including channels and direct messages. You can also tap the handle for **Up** and **Down** buttons or focus it and use the arrow keys. The order syncs across devices. Reloading a tab returns to the chat you were viewing there, as long as it's still open.

Use the sliders beside a network heading to connect, disconnect or change your nickname. On a community account, this affects all your devices. Owners can also edit network profiles and select **Save changes**. Network names sync across browsers.

| Change | Effect on IRC |
| --- | --- |
| Edit **Network name** or save unchanged settings | The session stays connected. |
| Edit **Autojoin channels** while online | EPIC5 sends JOIN or PART for the changes and keeps the connection. |
| Change the server, IRC identity, credentials or TLS settings | That network reconnects. |

### Channel directory and controls

Use **Join channel → Browse channels** to request a list. Enter part of a name before requesting to narrow the results in EPIC5. Up to 1,000 standard directory rows are shown. Filter by name or topic, sort by population or name and select **Join** to review the channel. EPIC5’s normal output also appears in the console. Scripts that suppress or reformat replies can affect these views.

On desktop, the flags beside the connection dot (for example, `+nt`) show the channel’s current modes. They update as the server reports changes. The header omits mode arguments such as channel keys and hides modes in sensitive chats.

Open **Chat options → Manage channel** to read modes, edit the topic, inspect supported bans, exceptions, invite exceptions or quiets, and review moderation commands. The controls use the mode groups and ranks the server advertises. You may need channel privileges. On a community server, only the host can moderate the welcome channel. Read the proposed EPIC5 command before confirming it. Aliases and hooks can affect the result.

Select a nickname to see shared channels, recent messages and optional WHOIS output. Select the status dot beside the chat name for network limits, uptime, connection history and the last heartbeat.

Use `/whois nick`, `/whowas nick` or `/links` to see grouped replies in the chat where you ran the command. Collapse the output when done. Only you see the results.

Standard replies appear in collapsible boxes that follow your theme.

- `/whois nick` shows the user’s identity, channels, server and other details. Prefixes such as `@` and `+` show the user’s status in each channel.
- `/who *` lists people in the current channel. **H** means here and **G** means away. The stock EPIC5 script shortens nicknames to nine characters, so use the member list for a full nickname.
- `/list` shows channels, user counts and topics in the network console. Select the network name to see it.
- `/links` shows servers, their uplinks, hop counts and descriptions.

Select a channel name to open it or review joining it. Search and **Message actions** still show the original EPIC5 lines. Custom script output and unrecognized replies keep their text.

When you join a channel, EPIC5’s standard join notice, initial server modes on a new channel, topic, member list, mode report and creation time fold into one **Joined #channel** row. Select it to see each original line and timestamp. Consecutive joins by others, parts, quits, nickname changes and channel mode changes share a separate summary row. Search shows individual matches. In **Settings → Appearance**, turn off **Collapse channel activity** to always see all events. Scripts that rewrite EPIC5’s standard announcements can keep those lines separate.

### Nickname and away settings

Type `/quit` followed by a space to browse signoffs. Selecting one fills the draft so you can edit it before sending. Use `/quit` on its own for a random farewell, or type your own message after the command. Ghostlight sends one IRC quit reason when you disconnect. A saved session stays online when you simply close a tab or sign out. An EPIC5 alias or custom quit message takes precedence on your own networks.

Use `/nick NewNick` while connected. Once IRC confirms the change, each joined channel shows your old and new nicknames. Direct messages show your current nickname in the header. Ghostlight saves a confirmed manual change for the next connection to that network. A rejected request or temporary login nickname leaves your saved nickname alone.

On your own networks, if your login nickname is still taken after a restart, Ghostlight will try to reclaim it even with every browser closed. It watches for the other connection to quit or change nicknames. If the server doesn't report the departure, Ghostlight retries periodically, starting after 15 seconds and spacing attempts up to five minutes apart.

To choose alternatives, select a chat on that network and open **Settings → Chat & presence → Nickname and away settings**. List up to five names in preference order and enable **Automatically recover a preferred nickname**. Ghostlight tries the first name at login and keeps trying higher choices if you get a fallback. A manual `/nick`, a **Use** button or an edit to your login nickname turns off list recovery for that network. Changing the server address, port or TLS setting clears the list.

The list syncs across devices. After upgrading, open the browser with your previous list first. Ghostlight imports it once for the matching network if the server has no saved choice.

Automatic away depends on a running tab and confirmation from your own entry in a joined channel. Tabs share a local activity time. Activity reported from another signed-in device delays automatic away. Use one browser for automatic away. A manual `/away` suspends that feature in this browser. If a connection or device changes, check your actual status before resuming. Turning off automation leaves any existing away status in place.

### Ident username

On a compatible Linux host, an operator can [enable ident](ident.md) for the owner’s external networks. Set **Network settings → Identity, SASL & connection → Username** and select **Save changes**. Leaving it blank uses your nickname at save time, with unsupported characters replaced by underscores. Changing the username reconnects only that network. The helper answers matching IPv4 queries during registration. If servers report a different internal port, the operator can [enable automatic port matching](ident.md#server-port-aliases) once for all networks.

## Catch up and find a message

Open **Catch up** with Alt Shift U. Its inbox collects mentions, custom highlights and direct messages across networks. The counts in the sidebar, **Catch up**, the page title and the favicon all show pending alerts. **All unread** also includes ordinary channel messages and alerts you dismissed.

| Action | Effect |
| --- | --- |
| Select a result | Read nearby lines while keeping your read position. |
| **Done** | Dismiss one alert across devices. The message stays in **All unread**. Choose **Undo dismissal** to restore the alert. |
| **Read to here** | Mark that conversation read through the selected line. |
| Clear **Unread** in the inbox | Revisit earlier results. |
| **Open chat** | Jump to the original message. **Return to reading** takes you back to your previous spot or resumes following live messages. |

Use ↑/↓ to move through matches, including older pages. When new messages arrive in an unfiltered view, select the new message count to refresh when you’re ready. For text searches, use the refresh button.

**Catch up → While you were away** groups unread counts by conversation and samples recent activity, links, direct messages and highlights. It checks the newest 100 unread lines and 100 unread highlights or direct messages. Possible replies begin with your current nickname. Open a line to see its context. The summary does not mark it read.

### Search history

Press ⌘/Ctrl Shift F to search across open chats. Use the filter form beside the search box or combine words and operators. For example, `from:bob in:#radio has:image` finds messages from Bob containing image links in `#radio`.

| Filter | Matches |
| --- | --- |
| `from:bob` | Sender nickname |
| `in:#radio` | Chat name |
| `has:image` | An image link |
| `has:mention` | A mention or highlight |
| `after:2026-12-01 before:2027-01-01` | December 2026. Dates start at midnight UTC. The start date is inclusive and the end date is exclusive. |

The magnifying glass in a chat header searches that conversation for literal text. **Go to date** shows activity by local day. **Links & media** browses retained links using the chat’s preview settings. To dim unrelated lines, select a nickname and choose **Focus conversation**.

**First unread** can reach beyond the most recent 100 lines. The transcript follows new messages as previews load. Scroll up to read older messages and choose **Jump to latest** to follow live messages again.

Ghostlight remembers the line and its position on screen in this tab across chat changes, reloads and reconnects. The tab keeps recent history in memory and saves position markers in session storage.

### Saved searches and watches

Use **Search → Save search** to give a query a name in the sidebar. Its live view collects matching lines across open chats.

**Watches** can alert you when a nick speaks, a phrase appears, someone joins, a topic changes or you receive operator status. Choose a one-time or recurring watch and an optional end time. The server follows EPIC5’s roster while at least one sign-in remains valid, even with no open tabs. A new nickname can look like an arrival. Roster and topic changes during disconnection can be missed. Message watches catch up from retained history.

### Notes, bookmarks and reminders

Add a private note from **Chat options**, a person’s nickname or **Message actions**. Review notes on any device under **Catch up → Private notes**. Notes stay off IRC. A nickname note follows that nickname on its network, even if a different person uses it. A message note expires with the message. The owner’s `notifications` volume holds the owner’s note encryption key, including on local HTTP installations. Community accounts use separate keys in their encrypted workspaces.

Open a line’s **Message actions** to quote an excerpt in your draft, bookmark the line or schedule a reminder. Review the quoted text before sending. **Saved** and **Reminders** in Catch up each hold up to 100 references across devices. These expire when the underlying history is removed. Dismiss or snooze due reminders at the top of chat.

## Install and choose alerts

[Set up a phone and catch up](https://ghostlight.chat/guides.html#mobile). Notification permissions and subscriptions are specific to each browser.

- **Desktop notifications** work with open tabs. The tabs coordinate to avoid duplicates and suppress alerts while you’re following a conversation in a focused tab. Browsers without Web Locks can still show duplicates.
- **Background notifications** work on supported HTTPS browsers using Apple, Google or Mozilla push services. Enable them in **Settings → Notifications** and grant browser permission on each device. Community accounts can subscribe up to four browsers. Push takes precedence over desktop alerts. Its encrypted payload includes an activity type and ID. Notifications omit names, channels and text. Open one to visit the activity after signing in.

Signing out, changing your password or letting a session expire ends that browser’s push subscription. Enable it again after signing back in.

### Chat alerts and quiet hours

In **Chat options**, choose alerts for that chat and up to 12 highlight phrases. Phrase matches ignore case and apply to new messages. You can snooze notifications for that chat across devices for an hour, until 9 tomorrow morning or until a local date and time. Unread counts continue.

Owners and members with access to background notifications can open **Settings → Notifications → Sounds and quiet hours**. Choose a tone, schedule a quiet period using local time, or snooze alerts just on this device. Tones start off and need an open tab you have interacted with. Quiet periods suppress desktop alerts and tones. Background push stays visible and requests silent delivery from the operating system. Browser settings remain local after sign-out.

## Mute a sender

Open a direct message and select **Mute** (the bell on phones), or click a nickname in chat and choose **Mute notifications**. To mute a service before it messages you, open **Settings → Notifications → Muted senders**, select the network, enter the nickname and press **Mute**. You can unmute it there even after closing the conversation.

New messages, mentions and notices from that nickname stay in chat and search without desktop alerts, highlights or unread badges. Existing history stays unchanged. Mutes follow the nickname regardless of capitalization, apply only to the selected network and sync across devices. Each browser still controls its own desktop notification permission.

## Compose and review

Type `/clear` and press **Enter** to start with a blank screen in the current chat. New messages fill the space from the top. Scroll up to see the earlier lines. This works offline and affects only this browser tab. It leaves saved history intact. When scripting is available, use `//clear` to run the EPIC5 command directly.

When you send a message or `/me` action, a faded line with a clock appears in the current tab. EPIC5’s local echo replaces it at normal brightness. This confirms what EPIC5 displayed. IRC doesn’t guarantee that other people received it. If sending fails, check the draft and any warning before trying again. Sensitive chats, service conversations, likely credentials and other commands skip the temporary line.

Tab completes nicknames and commands. Recent participants appear first in nickname suggestions. To leave the message box without completing or to stop cycling through matches, press Escape then Tab or Shift+Tab. For emoji, type `:sm` in a message or image caption. Pick a suggestion with ↑/↓ and press Tab or Enter, or tap it. Escape keeps what you typed.

In a chat, paste text or use Shift Enter to add another line. If the review hasn’t opened already, Enter opens it for a multiline or oversized message. A short single line sends immediately. Check the exact lines before sending, combine them in your draft or choose **Create paste**.

The review splits at the IRC byte limit, respects emoji sequences, skips blank lines and sends up to 12 plain messages one second apart. A split line starting with a slash cannot run as an EPIC5 command. Switching chats stops the remaining lines. Suspected credentials and pasted commands prompt for confirmation. Warnings cannot catch every secret.

Select text and open **Formatting and templates** to style it, choose a color or remove formatting. **Message templates** saves reusable text in this browser, including optional `{nick}`, `{chat}`, `{selection}` and `{cursor}` placeholders. Inserting a template changes your draft. Templates remain on the device after sign-out. Avoid private information on shared devices.

**Settings → Chat & presence → Send delay** gives you 3, 5 or 10 seconds to cancel before sending ordinary messages and images. It starts off disabled. Commands run immediately. During the countdown, press Escape or **Cancel send** to keep the draft. Switching away cancels a pending countdown. Use **Drafts** to review drafts in this tab, return to a chat or discard a draft after confirmation.

### Share a text paste

Choose **Create paste** in the message review. It uploads plain UTF-8 text of up to 128 KiB and puts a link into the draft. Choose one hour, one day, seven days or 30 days. In **Settings → Shared files → Shared pastes**, you can copy a link or expire it early. Expiring a link deletes the file from the server. Recipients keep copies they already downloaded.

The shared page renders the paste as escaped text, with a **Raw text** link. Its link card lists line count, byte size and expiration. Anyone with the link, including a preview bot, can still read the entire paste. Legacy `.txt` links offer the page to clients that prefer HTML. Append `?raw=1` to the text link for the exact original bytes. To reshare a paste with a bot that skips text files, copy the new link from **Shared pastes**.

### Draft recovery

When a new web client is available, a notice appears above chat. Select **Reload** to apply it or dismiss the notice for that build. Reloading keeps IRC connected and returns to your current chat.

A refresh in the same tab restores unsent messages, captions and prepared images for chats that are still open. Nothing is sent or uploaded automatically. Drafts stay in memory while you type. During navigation the tab briefly uses session storage for text and image keys and its history entry for encrypted images. Ghostlight clears the saved copy when it reads it, rejects copies older than five minutes and clears recovery data on sign-out.

The update button warns if anything cannot be saved. This includes slash commands other than `/me`, recognized service conversations and credential commands, existing upload links, and images still being prepared. Recovery supports up to eight images and depends on available browser storage. Finish sensitive messages before refreshing. Closing the tab, signing out or a browser crash can lose drafts.

## Share an image

See [Share photos and pastes](https://ghostlight.chat/guides.html#media) for the upload and expiration steps. Each message can include up to four PNG, JPEG or WebP images. Review and reorder them before sending. Press **Escape** or select **Remove image** to cancel. The preview stays in your browser until you send.

Paste an image where you want its link in the message. The link takes the place of any selected text and appears when you send. If you paste several images, the first uses your draft and each additional image gets its own caption.

The local editor can crop, draw, add arrows and highlight. Drag or tap the start and end points separately. With the keyboard, move with the arrow keys and press Space at each point. Hold Shift for larger steps or press Escape to cancel a pending edit. **Use opaque black pixels to redact sensitive details.** Highlighting leaves the text visible. Apply and review your edits before sending.

Each image is limited to 8 MiB, 24 megapixels and 8192 pixels per side. The browser redraws the pixels before upload to omit the original filename and metadata. Animated images become still images.

Ghostlight stores the image on your server and sends a regular IRC message with a random link. **Anyone with that link can view the image for up to 30 days**, even if you shared it in a private conversation. If you change chats during the upload, the completed link stays in the original draft for you to send.

Open **Settings → Shared files → Uploaded media** to see your active uploads and their expiration dates. Select a thumbnail to check the full image. Choose **Expire link** and confirm to permanently delete that image from the server. The link stops working immediately and connected Ghostlight tabs hide its preview. The original chat message stays in place. Recipients and preview services may still have copies.

## Choose which links expand

Open a channel and select the chain-link icon beside search to change link previews. You can also open **Settings → Previews** with the channel selected. In a direct message, open **Chat options → Link previews**. The choice syncs across devices for that conversation on that network. Sensitive chats skip automatic previews.

| Preview setting | What happens |
| --- | --- |
| Account defaults | Use the defaults in **Settings → Previews**. |
| Expand automatically | Show page cards and allowed media as you scroll. |
| Media only | Skip page cards. Keep uploads, direct images and videos. Useful when a bot already posts titles. |
| Click to expand | Wait until you open an individual preview before loading it. |
| Off | Leave the original links clickable without loading previews. |

Existing **Images only** choices become **Media only**. That option follows your default for starting media collapsed. The account’s image and video permissions apply in every mode.

### Preview defaults

- **Start previews collapsed** waits for you to open a card, image or video before loading it.
- **Show link previews** controls page cards. An earlier opt-out from external images keeps page cards off until you enable them.
- Turn off **Preview external images and videos** to hide external thumbnails and direct media while keeping local uploads and card text.
- Turn off **Show image and video previews** to hide all media, including uploads.

Ghostlight syncs preview choices, channel activity grouping and timestamp seconds across devices. Opening Ghostlight in a browser with older settings imports its non-default choices where the server has no saved preference. Desktop notification permission, forced monospace and the member list stay local to the browser.

### Supported links and media

Ghostlight previews up to three distinct links per message. A web page can supply a title, description and thumbnail. A card always shows the linked hostname. Pages without usable metadata stay clickable. Direct PNG, JPEG, WebP and GIF links also work, including common `format` and `fm` query parameters.

Your uploads and direct image links from other people appear beneath the original messages, including in scrollback. Select a thumbnail to open the larger viewer. Press **Escape** to close it, or use the chevron on a thumbnail to collapse just that image.

Direct MP4, M4V, MOV, WebM and OGV links can play inline with browser controls. Videos start paused and the player fits the clip’s proportions when the browser reads its dimensions. Scrolling away pauses playback. A quick scroll back keeps your place. A longer absence releases the player to save memory. Ghostlight streams files up to 128 MiB when the host supports byte ranges. Hosts that only send whole files have a 16 MiB limit. Pasting a file into the composer still supports images only.

Previews load as you scroll. If a preview temporarily fails, select **Retry** to load it again. Use the chevron to hide one preview in the current tab. External sites see the Ghostlight server’s IP address when it fetches a preview. Opening the original link visits the site directly in your browser.

## Arrange your workspace

In **Chat options**, pin a chat to the top of the list or assign a sidebar group. On wide desktops, **Open split view** lets you watch another chat alongside the active one. Swap panes to type there. The watching pane leaves unread markers alone. Reloading the same tab restores both panes if both chats are still open.

Open **Settings → Appearance → Workspace layouts** for compact, comfortable or spacious rows, timestamp choices and consecutive sender grouping. Use **Panel widths** in that dialog or drag desktop dividers to resize the sidebars and split view. With a divider focused, use the arrow keys and Home or End. Enter or double-click restores the default. Use **Focus mode** to show the current chat on its own, then **Exit focus** to return.

Save up to 16 named layouts in this browser. Each keeps the selected chat, optional second chat across networks, widths and display choices. Closed and sensitive chats cannot be restored from a layout. Layout names stay readable in browser storage. References to chats use a hash of the network ID and folded target.

### Phone navigation

Tap **Open networks** or swipe right across messages to open the sidebar. Start away from links, buttons and screen edges. Swipe left across the network list or tap **Close networks** to return to your chat. The list keeps its scroll position even after you choose another channel.

Swiping is on by default unless you previously turned it off. Change it for this browser under **Settings → Chat & presence → Swipe to open and close networks**. You can’t swipe to open the sidebar in sensitive chats or **Focus mode**. The sidebar slides in and out unless your device requests reduced motion.

Tap the bell shortcut to visit the next chat with pending alerts. Its count shows how many other chats have alerts.

## Make a theme

Open **Themes** from the palette icon or **Settings → Appearance**. Try **Phosphor** for green text and inline `<nick>` prefixes, **Amber** for a warm terminal, **Paper** for a light reading view or **System** to follow the device. The original dark theme is **Midnight**.

1. Choose a starting point. Editing a preset makes a named copy. Use **Duplicate theme** to branch off an existing custom theme.
2. Change colors using swatches or hex values. **Text** controls the fonts, size, line height and nickname weight. **Layout** offers columns, stacked messages or inline nicks, plus timestamps, row spacing, widths, alternating rows and corner radius. Adjust the nickname palette, your own nick and the first 16 IRC colors separately.
3. Check the sample and contrast report. **Preview workspace** shows your real chats. **Cancel** discards the draft. **Save & apply** syncs the library and the selection to other signed-in devices. Browser-specific preferences like forced monospace still apply.

Use **Export theme** to save a theme as a portable `.ghostlight.json` file. **Import theme** makes a new editable copy and accepts JSON themes from earlier versions. Files are limited to 16 KiB and the library holds up to 24 custom themes. The editor validates [the supported colors, fonts and layout ranges](../themes.ts) before applying them. Files cannot load scripts, external resources or arbitrary CSS.

For a look inspired by GoldenEye on the Nintendo 64, choose **Add GoldenEye** and **Save & apply**. This adds an editable copy to **My themes**. The watch appears below the member list when there’s room. Older clients can import the [GoldenEye theme file](../client/src/themes/goldeneye.ghostlight.json) for the colors and layout. After upgrading, choose **Add GoldenEye** to get the watch and dam artwork.

With the supplied themes, Ghostlight adjusts low-contrast IRC text colors for readability while preserving the original messages. Check your own color combinations in both normal and highlighted rows when making a theme.

If a theme makes it hard to use chat, open your workspace with `?theme=safe`. Use `/?theme=safe` on a private installation, `/chat?theme=safe` for community chat or `/owner?theme=safe` for the owner on a shared site. This uses Midnight on that page without deleting your library. Choose a readable theme and save to leave recovery mode. The theme editor itself always uses a separate, readable palette.

## Control sign-in and storage

### Devices and passkeys

In **Settings → Account**, open **Account security** to review devices, recent activity and background notification subscriptions. An older sign-in may appear as **Existing session** until you sign in again. Device names are hints based on the browser and operating system. Revoke a session to disconnect that browser and remove its push subscription. IRC keeps running.

You can require sign-in after inactivity across your devices. The timeout starts out disabled. Incoming messages and background refreshes do not count as activity. Each sign-in lasts up to 30 days for owners or seven days for members. Restarting a community gateway ends its browser sessions.

In **Settings → Account**, use **Change password** to replace your password and sign out other devices. **Sign out** discards unsent drafts in this browser. Members choose **Sign out options → Sign out** to leave their other devices connected or **Disconnect & sign out** to stop IRC and sign out everywhere.

Owners using HTTPS or localhost can choose **Add passkey** under **Account security** and confirm their password. Follow your device’s prompt, then try **Sign in with a passkey**. Keep your password for recovery, security settings and backups. Changing the password ends existing sessions and keeps registered passkeys. Remove any passkey you no longer control.

The recent security log records sign-ins and administrative actions with a coarse device label. It leaves out chat text, server names, credentials and addresses.

### History limits and deletion

Open **Chat options → History & privacy** to set retention for one chat or its network. Choose 1, 7, 30, 90 or 365 days. The shorter age limit applies alongside the rolling history limit of about 100,000 lines per network for owners or 1,000 across chats for community accounts. **A shorter limit can delete older history immediately.**

To remove a single message, use **Message actions → Delete local copy**. To clear a conversation or delete lines before or from a specific date, use **Delete local history** in **History & privacy**. Date boundaries use local midnight.

Deleting local history removes associated bookmarks, reminders and message notes across your devices. Existing uploads, recipients’ copies and earlier backups survive deletion.

### Permanent channel logs and statistics

1. Open the channel and select **Chat options → History & privacy**.
2. Check **Permanent logging and statistics**, then choose **Review changes → Apply changes**. The setting takes effect across devices and keeps IRC connected.
3. Open **Chat options → Channel statistics**. Choose **7 days**, **30 days**, **90 days** or **All time**. Refresh the report to include newer messages.

Permanent logging is off by default. Enabling it keeps the remaining searchable history and all new lines received while Ghostlight is connected, even with your browser closed. It cannot recover expired lines or traffic Ghostlight missed. Direct messages, server windows and sensitive chats are ineligible.

Permanent logs bypass the network’s age and message limits. **On a private installation, logs can grow indefinitely on disk.** A community account still has a [bounded workspace](../demo/README.md#storage-and-upgrades) and can run out of space. Manual deletion and removing the network still delete history. Turning off permanent logging disables statistics and immediately reapplies normal limits, which can delete older lines.

The report shows activity over time, messages by hour, the busiest hour, the ten most active speakers and totals for messages and participants. The day ranges include today and use your device’s time zone. Longer **All time** reports group activity by month or year.

Statistics count retained messages and actions, including your own. Notices, events and script output are excluded. Participants are distinct nicknames, ignoring ASCII case. A nickname change can count as another participant.

### Sensitive chats

In **Chat options → History & privacy**, select **Sensitive chat**. Turn off permanent logging first if it is enabled. Sensitive mode applies across devices. **Only messages received while you’re viewing this chat in a focused tab are shown.** Messages that arrive while you’re away cannot be recovered.

Ghostlight skips saved history, draft recovery, automatic previews, uploads, watches and alerts for that chat. Existing history stays hidden until you turn off the setting, unless you choose **Also erase existing chat history**. IRC servers, other people and scripts inside EPIC5 can still see traffic. Load only scripts you trust.

### Backup and restore

In the owner workspace, [create or restore an encrypted backup](https://ghostlight.chat/guides.html#restore) from **Settings → System → Backup and restore**. You can also restore encrypted backups made before the rename. Use your current password and a separate backup passphrase of at least 16 characters. Keep the passphrase and file in separate safe places. The host backs up [community accounts separately](../demo/README.md#storage-and-upgrades).

The backup includes network profiles, current scripts, display settings, themes, notes, watches and saved searches. Select **Include message history and saved messages** to add retained conversations, including closed chats. Ghostlight excludes sensitive chat history. Scripts and notes may contain secrets. The encrypted file must fit within 8 MiB.

Restore only your own trusted backup into a newly set up, empty installation. Automatic connections and script loading stay off. Review scripts, network settings and certificates before reconnecting. You’ll need to re-enter your IRC credentials.

The archive excludes IRC credentials, certificate exceptions, uploads, paste files, browser sessions, passkeys and push subscriptions. Keep a separate [operator backup](operations.md) for disaster recovery.

**Settings → System → System health** shows the last backup export, disk use, files due to expire and cleanup results. You can run cleanup early or open either file manager to expire active links.

## Develop EPIC5 scripts

**Only load scripts you trust.** They can read your IRC traffic, send commands as you and keep running after you sign out. Private owner scripts can access all networks sharing the interpreter and run programs inside the engine container. [Hosted scripts](engine.md#stage-guests-and-accounts) run on one local network and cannot start programs or open additional sockets.

Open **EPIC5 scripts** to write a file, choose **Import script** or drop a UTF-8 file into the editor. The library holds up to 32 files totaling 1 MiB, with a 128 KiB limit per file. For a first script, choose **Try an example** or paste these definitions into a new file. Both use `echo` to display messages locally.

```irc
alias webhello { echo Hello from $J! }
on -connect "*" { echo Connected to $0 on $1 }
```

### Save, load and restore

**Save** syncs the source. While connected to IRC, choose **Save & load** to run it. For a saved revision, choose **Load** or type `/load hello.epic` with your filename. **Scripts are global across all your networks and channels.** One EPIC5 process loads each file once. Commands that run immediately use the active connection. Loading keeps connections intact. Saving or deleting a file leaves live definitions in place until you redefine or remove them.

After the example loads successfully, type `/webhello` in chat. The greeting shows the EPIC5 version without sending a message to IRC.

Enable **Autoload** and save to load the file once when EPIC5 starts with the first network. Scripts run in filename order. Use a `CONNECT` hook like the one above for work that should run every time a network connects. If the action belongs to only one server, check the server in your hook.

Where available, **Reconnect this network** in network settings leaves other connections alone. Temporary aliases and settings survive while another network uses the shared interpreter. Disconnecting the last network ends that interpreter. If it crashes, all networks using it lose their connections. An [individually staged engine](operations.md#stage-an-individual-engine) has separate live definitions and runs its own autoload files.

**Revision history** keeps up to ten earlier encrypted copies per script. Community accounts keep at most 512 KiB of encrypted revisions across files. Restoring a revision opens a draft for review. Save and load it explicitly. Deleting a script also deletes its revision history.

### Explore live scripts and load reports

In **EPIC5 scripts**, search **Explore** to find live aliases, hook names and counts, variables and settings. The lists omit variable values and hook bodies. Choose a matching literal declaration to jump to the source. The editor shows usage hints for common commands.

Open **Load report** to compare the saved file with the last load. To run it again, choose **Review load**, then **Load script**. Check the report and jump to the first reported line in the editor if necessary.

**Console** runs commands in the selected network’s server window. Review the destination and command carefully. A command or alias can send messages, change shared settings or disconnect you. Use [script controls](scripts.md#add-commands-and-panels-to-chat-options) to add status, shortcuts and small forms to chat.

### Custom aliases and colors

See [custom.epic](../epic/custom.epic) for `/rainbow`, `/shrug`, `/sv` and `/webinfo`. The [script guide](scripts.md) covers updating the shared aliases. You can also add plain-text panels and shortcuts to **Chat options**. Shortcuts insert a command in the composer for review.

Chat, script output and server messages of the day can use ANSI and EPIC5 `Ctrl-X` foreground and background colors. The browser displays basic, bright, 256-color and RGB text. Cursor movement and other terminal commands are filtered out. [Load the custom aliases](scripts.md) and try `/rainbow Hello` in a joined channel or private chat.

## IRC server certificates

For external networks in the owner workspace, leave **Use TLS** and **Verify server certificate** enabled when possible. A server can fail to resolve your hostname and still let you sign in. A certificate verification failure happens earlier, before EPIC5 sends a nickname or any saved credentials.

### Trust a specific certificate

For a private network with an intentionally self-signed certificate, ask the operator for the **SHA-256 fingerprint of the client-facing certificate** through a trusted channel. This differs from a user certificate fingerprint for services and from a server-link public key fingerprint.

1. Open **Review settings** after a failed connection, or use the sliders beside the network name. Choose **Inspect certificate**. Inspection makes a separate TLS handshake with no IRC login.
2. Check the hostname, port, certificate name and expiration. Compare the full fingerprint with the operator's copy. If the name differs, confirm that the operator intends this certificate for this exact endpoint. Stop if anything is uncertain.
3. Once verified, check the confirmation box, choose **Trust this certificate**, enable **Connect now and after restarts** and save. An inspection expires after ten minutes if you have not saved it.

This trusts one exact certificate in place of the usual issuer and name checks for that network. Expired, future and replacement certificates are rejected. Verify a replacement separately before updating the saved fingerprint. If the server switches to a publicly trusted certificate for its hostname, choose **Use standard verification** and save. Do not use plaintext as a certificate workaround.

### Connect without verification

**Unverified TLS** encrypts the connection without confirming the server’s identity. An impostor could read messages and passwords. Avoid sending secrets in this mode. You must explicitly clear or re-enter any saved IRC passwords when switching to it.

For a network with an expired or otherwise invalid certificate, leave **Use TLS** on and uncheck **Verify server certificate** in network settings. Choose **Connect now and after restarts**, then save. This network will accept any certificate, including replacements, without a fingerprint prompt. Changing the host or port resets verification in the form.

Select the **Unverified TLS** warning in chat to return to settings and turn verification back on.

---

[Back to the guide](#in-this-guide) · [Documentation](README.md) · [Server operations](operations.md) · [Development](development.md)
