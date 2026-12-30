# Ghostlight changelog

[All releases](https://github.com/wjrus/ghostlight/releases) · [Commit history](https://github.com/wjrus/ghostlight/commits/main/) · [Self-hosting guide](docs/install.md)

## [Unreleased](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.11...main)

### Changed

- Preferred nicknames sync across devices for each network. Open the browser with your previous list first to import it. Updating the IRC service reconnects your networks once.
- Inline chat previews line up with nicknames when timestamps are visible.
- On phones, swipe right across messages to open the networks sidebar or left across the list to close it. The sidebar keeps your place and slides in and out unless you use reduced motion. Swipes no longer switch chats and stay off if you disabled them.
- The [install wizard](https://ghostlight.chat/install.html) now uses the verified Beta 11 images. Open a saved Beta 10 wizard file in [Upgrade](https://ghostlight.chat/install.html#upgrade) to keep your settings and storage. Remove the old `lab` container when prompted and expect IRC to reconnect.

### Fixed

- Ghostlight keeps trying to reclaim a busy login nickname after reconnecting, even with all tabs closed. A manual nickname change takes priority.
- Confirmed nickname changes appear in your joined channels. Direct message headers show your current nickname.

## [0.1.0-beta.11](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.11) — 2026-12-28

Beta 11 adds a browser wizard for installing and upgrading a private Ghostlight workspace. It simplifies the EPIC5 editor, removes the extra script testing container from both stacks and shows live channel modes on desktop.

[Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.11/docker-compose.yml) · [Print all 12 explainers](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.11/ghostlight-explainers.pdf) · [Compare with Beta 10](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.10...v0.1.0-beta.11)

### Upgrading from Beta 10

- [Back up the database, uploads, pastes and both keys](docs/install.md#back-up-and-restore). Keep the same Compose project, storage paths and volumes. [Upgrade in place](docs/install.md#upgrading-an-existing-installation) and skip owner setup. For [manual image installs](docs/images.md), use `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.11` with the matching Compose files.
- **Before replacing the Compose files**, run `docker compose rm --stop --force lab` with the old files and project name. In a stack manager, update the existing stack and remove only the retired `lab` container if it remains. Keep all volumes for rollback. The [managed owner deployment](docs/operations.md#updates-without-interrupting-irc) removes the old container automatically.
- **Plan for IRC to reconnect.** Community hosts should [back up and upgrade the public stack](demo/README.md#storage-and-upgrades) in the same maintenance window, removing its own `lab` container with the old public Compose files. Replacing the gateway ends guest sessions and signs members out. Reload open tabs after the upgrade.

### Added

- The [website installation wizard](docs/install.md#install-with-the-wizard) creates a single `compose.yaml` with prebuilt images and instructions for your host, storage and access choices. [Upgrade](docs/install.md#upgrade-a-wizard-installation) checks an unchanged wizard file in your browser and offers an updated download when a newer release is available. Nothing is uploaded or applied to your host. [`7833def`](https://github.com/wjrus/ghostlight/commit/7833def1ae5e956c3ccba0ea111fc66d3e2f3401) [`4c95993`](https://github.com/wjrus/ghostlight/commit/4c95993f76cf04e0b91bdec47218ee905580da5c)
- EPIC5 scripts can read the engine’s `$GHOSTLIGHT_VERSION` and, when available, `$GHOSTLIGHT_COMMIT` before autoload. [Load the updated sample script](docs/scripts.md) to share the EPIC5 and Ghostlight versions with `/sv` in a channel or private chat. [`d0af784`](https://github.com/wjrus/ghostlight/commit/d0af784a45adb4719d664b714a5fa97586ed8cb7) [`ac6b440`](https://github.com/wjrus/ghostlight/commit/ac6b44041e58dbaf30b4269c8248cd1d3f6c45d7)
- The desktop channel header shows live IRC modes such as `+nt` beside the connection dot. It hides modes in sensitive chats and omits arguments such as channel keys. [`22e5ba0`](https://github.com/wjrus/ghostlight/commit/22e5ba06c71a13cdac5bf1d3a588814e3e05fd6d)

### Changed

- The script editor shows one **Load report** for all networks and channels. Scripts still load once in the shared EPIC5 process. The editor identifies the connection used for immediate commands. The console keeps its own network selector. [`c8410c9`](https://github.com/wjrus/ghostlight/commit/c8410c944912d15e6bd436f5764af048cd440e94)
- The [Nginx Proxy Manager guide](docs/lan.md) now covers remote access through a gateway that forwards HTTPS to NPM. A new optional [Compose override](docs/compose.lan.yaml) lets a proxy on another LAN machine reach Ghostlight. The default web port stays on loopback. [`d9a2e11`](https://github.com/wjrus/ghostlight/commit/d9a2e11494fa2b8cbc66d78f27487bcf089fc6e3)

### Fixed

- Pasting an image puts its link at the cursor or replaces the selected text when you send. The position survives switching chats and reloading the tab. [`eedcaf7`](https://github.com/wjrus/ghostlight/commit/eedcaf7bda1c47b9270eba8f6640e7ef9d183ca5)
- The MOTD editor and preview keep ASCII art aligned and show each line as entered. Turn on **Wrap lines** to read long paragraphs without changing the saved message. [`6d7fa14`](https://github.com/wjrus/ghostlight/commit/6d7fa149d7e8b52270a40646ce6420ddfc3e158d)

### Removed

- **Test draft**, its `/api/trial` endpoint and the `lab` container are gone from both owner and community installations. You can still save and load scripts without reconnecting and enable autoload at startup. Community scripting requires the live engine to pass its [sandbox check](docs/engine.md#stage-guests-and-accounts). [`108709d`](https://github.com/wjrus/ghostlight/commit/108709dc9379dff29cd3611bf99cd8bb1b0a7194)

## [0.1.0-beta.10](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.10) — 2026-12-25

Beta 10 fixes gaps in sensitive chat privacy, history deletion and backup restores. It adds a LAN installation guide for Nginx Proxy Manager and lets community hosts customize their IRC welcome and send network-wide announcements.

[Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.10/docker-compose.yml) · [Print all 12 explainers](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.10/ghostlight-explainers.pdf) · [Compare with Beta 9](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.9...v0.1.0-beta.10)

### Upgrading from Beta 9

- [Back up the database, uploads and keys](docs/install.md#back-up-and-restore). Keep the same Compose project and volumes, [upgrade in place](docs/install.md#upgrading-an-existing-installation) and skip owner setup. For [prebuilt images](docs/images.md), use `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.10` with the matching Compose files.
- **Plan for all IRC networks to reconnect.** Reload each browser after the upgrade. If you host a community, [back up and upgrade the public stack](demo/README.md#storage-and-upgrades) alongside the private installation. Keep your Compose overlays. Replacing the gateway ends guest sessions and signs members out.

### Added

- [LAN and Nginx Proxy Manager setup](docs/lan.md) covers HTTPS, private Docker networking, client addresses, logging and live updates. The proxy override adds `ghostlight-owner` as an alias for `web` on its private network. Use `GHOSTLIGHT_PROXY_ALIAS` to give each installation a distinct name. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)
- [Server hosting](demo/README.md#server-identity-and-announcements) lets owners change the IRC network name, welcome channel, public greeting and formatted message of the day without disconnecting users. New browser workspaces and direct IRC guests automatically join the welcome channel (default `#stage`). Existing profiles keep their rooms. Only the host can moderate the welcome channel. [`9e5cbfa`](https://github.com/wjrus/ghostlight/commit/9e5cbfae123f3552b0a2b0cfa9514436b374fa9f)
- **Announce** lets owners review and send a live IRC notice to everyone online, including guests and users on linked servers. [`9e5cbfa`](https://github.com/wjrus/ghostlight/commit/9e5cbfae123f3552b0a2b0cfa9514436b374fa9f)

### Changed

- The [Guides page](https://ghostlight.chat/guides.html) now includes all 12 printable explainers alongside the step-by-step instructions. Existing bookmarks still work. [`a58735f`](https://github.com/wjrus/ghostlight/commit/a58735ff52fd3757fc14955bc95d0fdf567e747f)
- Server hosting, Friends and public moderation now use your signed-in owner session without asking for the password again. Account security and portable backups still require your password. [`9e5cbfa`](https://github.com/wjrus/ghostlight/commit/9e5cbfae123f3552b0a2b0cfa9514436b374fa9f)

### Fixed

- Portable backups restore notes and watches for closed conversations after history pruning. This also works with existing archives. Search finds restored messages even when a previous network used the same message IDs. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)
- Closing a chat or removing a network on another device cancels open deletion reviews and room edits before they can affect another conversation. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)

### Security

- Sensitive conversations recognize equivalent nicknames and channel names on the connected IRC network. **Review older history and exported backups** for messages previously recorded under alternate spellings. The update leaves existing copies untouched. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)
- History deletion covers messages waiting for storage to recover. Both panes honor your choice to disable link previews even if saving the preference takes time or fails. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)
- Disabling community hosting closes all community browser sessions and stops managed IRC even if a member workspace fails to save. Retrying the switch checks shutdown again. [`f2282fb`](https://github.com/wjrus/ghostlight/commit/f2282fb5986625dfa2f2cf789286549f6ba013d5)

## [0.1.0-beta.9](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.9) — 2026-12-23

Beta 9 adds a first-run experience for joining a network, hosting a community or restoring a backup. Community members can keep one IRC session open across devices and run EPIC5 scripts. Owners can welcome native IRC clients and link trusted servers with Friends.

[Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.9/docker-compose.yml) · [Print all 12 explainers](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.9/ghostlight-explainers.pdf) · [Compare with Beta 8](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.8...v0.1.0-beta.9)

### Upgrading from Beta 8

- [Back up the database, keys and notifications](docs/install.md#back-up-and-restore). Keep the same Compose project and volumes, [upgrade in place](docs/install.md#upgrading-an-existing-installation) and skip owner setup. For [prebuilt images](docs/images.md), use `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.9` with the matching Compose files.
- **Plan for all IRC networks to reconnect.** The owner’s networks now share one EPIC5 interpreter. Check [autoload scripts](docs/scripts.md) for conflicting aliases, hooks and commands meant for just one network.
- **Community hosts** should also [back up and upgrade the public stack](demo/README.md#storage-and-upgrades), including the draft lab, and check the [shared proxy routes and upload limits](demo/README.md#one-domain-for-everyone). Replacing the gateway ends guest sessions and signs members out. Review member storage and preview settings before reopening. Only the project website needs the website overlay.

### Added

- **[One-page explainers](https://ghostlight.chat/explainers.html).** Browse guest, member, owner and operator stories separately from the step-by-step guides. Each page links to the matching instructions and fits on a printed sheet. Rebuild the optional website to publish them. [`9d5b1af`](https://github.com/wjrus/ghostlight/commit/9d5b1af7c6f7c824e6670182bfb2d83a7e861149)
- **Community accounts.** Sign in from multiple devices on one local IRC connection. Members can save and run EPIC5 aliases, hooks and timers, test drafts in a separate lab and autoload scripts. The public runners require Linux sandbox support for scripting. Guests keep the limited command set. [`8d6110c`](https://github.com/wjrus/ghostlight/commit/8d6110cd1aea6f19759ef765c3f66af6e28cbb80) [`e1c7927`](https://github.com/wjrus/ghostlight/commit/e1c7927c0bc322da4b5d04977ff948ee7d9582a9)
- **Member access.** Image uploads, shared pastes, link previews and Web Push default to enabled for new and existing communities, with per-account limits. Owners can switch each off under **Settings → Server hosting**. Review [storage, proxy and upgrade steps](demo/README.md#storage-and-upgrades) and rebuild the public services including the new lab. Replacing the gateway ends browser sessions and reconnects local IRC. Update the owner services too, which reconnects owner networks. [`e1c7927`](https://github.com/wjrus/ghostlight/commit/e1c7927c0bc322da4b5d04977ff948ee7d9582a9)
- **First run.** New owners can join an IRC network, host a community or restore an encrypted backup. A private installation explains the optional Docker services. Managed hosts can enable Local IRC and choose a nickname without leaving setup. [`e983268`](https://github.com/wjrus/ghostlight/commit/e98326858cd116416e6335465ee3d14071f3ccfe)
- **[Ghostlight guides](https://ghostlight.chat/guides.html).** The homepage, chat entrance and client link to walkthroughs for chat, phones, installation, backups, sharing, EPIC5, hosting, direct IRC and Friends. Publish the website build alongside the client to enable the links. Community gateways still serve chat alone by default. [`e983268`](https://github.com/wjrus/ghostlight/commit/e98326858cd116416e6335465ee3d14071f3ccfe)
- **[Friends](demo/friends.md#manage-friends-in-settings).** Managed UnrealIRCd owners can enable linking, send or withdraw requests, vote and check live links in **Settings → Friends**. Add `demo/linking.yaml` to the public stack, rebuild the public services and update the owner installation. Back up the new link volumes. Linking starts off. Switching it or changing membership restarts Local IRC and disconnects local users. Every server can relay traffic. After the first pair, additions require a strict majority of existing servers. Command-line links remain supported. [`62f7a1b`](https://github.com/wjrus/ghostlight/commit/62f7a1b779f3e27b8a8a00fe2d6485d88b062c2d) [`9707fae`](https://github.com/wjrus/ghostlight/commit/9707fae9d5e2a320834d01b9285dc877ac11cdf4)
- **[Direct IRC](demo/friends.md#direct-tls-guests).** Accept native TLS guests on any supported daemon. Managed hosts can switch access on or off in Server hosting after provisioning the optional TLS overlay. It starts off. Set `GHOSTLIGHT_SERVER_NAME` to advertise your own name in IRC replies. Rebuild the public stack and update the owner installation for these controls. This reconnects Local IRC and ends guest sessions. Keep the account and key volumes. [`513b8f6`](https://github.com/wjrus/ghostlight/commit/513b8f69e07edaf6e682ea8cdf9743a091aa1d11) [`62f7a1b`](https://github.com/wjrus/ghostlight/commit/62f7a1b779f3e27b8a8a00fe2d6485d88b062c2d)
- **[Community sign-in](demo/README.md#one-domain-for-everyone).** Owners and members can sign in on one domain. Use the shared proxy configuration and enable `OWNER_SIGN_IN=1` on the managed gateway. An optional `COMMUNITY_ORIGIN` keeps an existing owner address and its passkeys working. New passkeys on dual-domain installations show the site name alongside the device. [`b03f89d`](https://github.com/wjrus/ghostlight/commit/b03f89d5e351744fb0b4fc9887ec6738330eea86)
- **[Public accounts](demo/README.md#manage-public-access).** Owners can see active guests and saved accounts, disconnect clients, ban accounts or guest addresses and lift bans. The owner’s Local IRC profile receives operator privileges on all three managed daemons. Update the private and public services together. This ends guest sessions and reconnects IRC. Preserve the existing account, key and hosting volumes. [`b03f89d`](https://github.com/wjrus/ghostlight/commit/b03f89d5e351744fb0b4fc9887ec6738330eea86)
- **[Ghostlight Stage](demo/README.md).** Run an opt-in multi-user demo with a local IRC server. Temporary guests get separate EPIC5 processes and a shared room. The gateway forwards the visitor address over TLS with WEBIRC. Guests can return for 30 seconds after closing their tabs. Leaving ends the session immediately. [`6ab52ca`](https://github.com/wjrus/ghostlight/commit/6ab52ca3ad618779c490fb6b8d3d0ff4185ed1d9) [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **[Server hosting](demo/README.md).** On managed installations, open **Settings → Server hosting** to choose UnrealIRCd (default), InspIRCd or Ergo and control signups. Stop local IRC and save before switching servers. The website opens the regular Ghostlight workspace with settings, themes, search and commands including `/whois`. Signing up keeps the live session. Saved clients stay online after sign-out and restore rooms and recent messages after restarts. Choose **Disconnect & sign out** to pause. [`b8d3fec`](https://github.com/wjrus/ghostlight/commit/b8d3fec1039a60e0a17fa295e410c82393f076be) [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **Public website.** The homepage and chat entrance share the stage artwork and navigation. Enter a guest nickname, roll the dice for a suggestion or join with an automatic name. Try interactive IRC examples before connecting. [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **Signoffs.** Type `/quit` and a space to choose from 16 editable farewells, supply your own message or leave it blank for a random one. Signing out of a persistent session keeps it online. [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **[Network profiles](docs/using.md#try-it).** Add network lists existing connections as saved profiles. Hosting owners get a default Local IRC profile for `#stage` alongside their other networks. [`b8d3fec`](https://github.com/wjrus/ghostlight/commit/b8d3fec1039a60e0a17fa295e410c82393f076be)

### Changed

- **[Project website](site/README.md).** The expanded Features section includes a collapsible WHOIS example, a search you can try and guides to scripting, guest access and server linking. The example preserves the IRC address behind proxies that hide email addresses. [`b72dcf6`](https://github.com/wjrus/ghostlight/commit/b72dcf6d7efb26863eaaa4a4d6bded99953c9659) [`eac520a`](https://github.com/wjrus/ghostlight/commit/eac520aef045afb32738fe2a7754479aecd80906)
- **[Self-hosted communities](demo/README.md).** The public gateway now opens the IRC entrance directly at `/chat`. Only the [website build](site/README.md#serving-the-page) includes the project homepage, tour and screenshots. Rebuild the gateway and update the shared frontend together. Restarting the gateway ends guest sessions and requires members to sign in again. [`8fd10a1`](https://github.com/wjrus/ghostlight/commit/8fd10a124d7159501e7e8e907e1e13c4a8b4caca)
- **Settings.** The desktop window is larger and still fits smaller screens. Shared files and System have separate sections. Hosting owners can open Server hosting, Friends and Public accounts directly from the desktop sidebar or phone menu. [`b03f89d`](https://github.com/wjrus/ghostlight/commit/b03f89d5e351744fb0b4fc9887ec6738330eea86) [`9707fae`](https://github.com/wjrus/ghostlight/commit/9707fae9d5e2a320834d01b9285dc877ac11cdf4)
- **Nicknames and sign-in.** Guests and members can change nicknames with `/nick` without reconnecting. A nickname change leaves your public sign-in name alone. Create a public account from the sign-in dialog or the chat entrance. You can also sign in to a saved account directly from guest chat. [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **Roaming.** Changing IP addresses keeps guest and saved sessions connected. The next WEBIRC connection uses the latest verified address, including for the owner’s Local IRC profile. [`b69989c`](https://github.com/wjrus/ghostlight/commit/b69989cd4f19877a027e81dfd420372f53c022cc)
- **Public IRC access.** Guests and saved public accounts can use only the local server. Old external profiles stay offline. Rebuild the public services together. This ends guest sessions and reconnects active accounts. Preserve both `accounts` and `keys` volumes. Enabling managed hosting on the owner installation replaces `web` and `irc` and reconnects IRC. [`b8d3fec`](https://github.com/wjrus/ghostlight/commit/b8d3fec1039a60e0a17fa295e410c82393f076be)
- **[Shared EPIC5 interpreter](docs/engine.md).** One process now handles the owner’s networks. Select a network for commands when loading a script. Aliases, hooks and settings apply across networks. Review [autoload scripts](docs/scripts.md) for commands that should run on each connection. Replacing `irc` and `engine` on upgrade will reconnect all networks. A process failure affects every connection it hosts. [`6ab52ca`](https://github.com/wjrus/ghostlight/commit/6ab52ca3ad618779c490fb6b8d3d0ff4185ed1d9)

### Fixed

- **History & privacy.** The dialog now shows the hosted workspace’s standard limit of about 1,000 lines across chats. Private clients still show about 100,000 per network. Retention itself is unchanged. [`9d5b1af`](https://github.com/wjrus/ghostlight/commit/9d5b1af7c6f7c824e6670182bfb2d83a7e861149)
- **Owner setup and connections.** The setup screen offers the terminal command and checks for a new owner. The terminal prints the sign-in address. A wrong local browser address now points to the configured one. The network form accepts supported ports in pasted addresses, keeps TLS settings and shows errors beside the field. Joining a room returns desktop focus to the composer. [`e983268`](https://github.com/wjrus/ghostlight/commit/e98326858cd116416e6335465ee3d14071f3ccfe)
- **Community access.** Local IRC checks hosting before connecting. Disabled servers still allow an offline profile, missing services have setup guidance and guests can check again when the server reopens. [`e983268`](https://github.com/wjrus/ghostlight/commit/e98326858cd116416e6335465ee3d14071f3ccfe)
- **Docker builds.** Runtime files are readable by the unprivileged services even when the source checkout has restricted permissions. Rebuild the owner and optional public images to apply this fix. Replacing the IRC and engine services reconnects networks and restarting the gateway ends guest sessions. Keep existing volumes. [`e983268`](https://github.com/wjrus/ghostlight/commit/e98326858cd116416e6335465ee3d14071f3ccfe)
- **IRC server links.** UnrealIRCd can reload friend routes on ARM64 without running out of temporary space. Recreate the public IRC server with the updated Compose file. This reconnects Local IRC and disconnects guests. [`ef3a26a`](https://github.com/wjrus/ghostlight/commit/ef3a26adc8f342b3e0c5fc9f49776b9117a01ac1)
- **Ergo.** Simultaneous joins no longer leave people out of the initial channel list. Rebuild the managed IRC server image to apply the patch. Replacing that container reconnects local IRC. [`707580a`](https://github.com/wjrus/ghostlight/commit/707580aaa54060a1b7986a18cae769d405d079e9)
- **Shared client updates.** The [nginx example](deploy/nginx-community.conf.example) serves chat and owner sign-in from one frontend. Apply the new `/chat` routes to keep both workspaces in sync during browser updates. [`2dbfa88`](https://github.com/wjrus/ghostlight/commit/2dbfa889f66f54e0f97007c6a43c7552d861fdaf)
- **Channel joins.** The server’s initial mode change when creating a room, EPIC5’s mode fallback lines, channel modes and creation time now stay together in the expandable join row, including in saved history. [`2dbfa88`](https://github.com/wjrus/ghostlight/commit/2dbfa889f66f54e0f97007c6a43c7552d861fdaf) [`057c789`](https://github.com/wjrus/ghostlight/commit/057c789eef68627eb6abd2b2351fd7eaf78421b1)
- **WHOIS.** The reply card labels user modes, server notice masks, operator roles, security groups, WebIRC gateways, connection details and secure connections, including TLS information when the server supplies it. [`2dbfa88`](https://github.com/wjrus/ghostlight/commit/2dbfa889f66f54e0f97007c6a43c7552d861fdaf)

## [0.1.0-beta.8](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.8) — 2026-12-22

Beta 8 keeps Settings tools in one window, makes the channel preview button icon-only and publishes container images automatically with each release tag. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.8/docker-compose.yml) · [Compare with Beta 7](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.7...v0.1.0-beta.8)

### Upgrading from Beta 7

- [Back up the database and both keys](docs/install.md#back-up-and-restore), keep the existing Compose project and volumes, and [upgrade in place](docs/install.md#upgrading-an-existing-installation). Skip owner setup.
- For [prebuilt images](docs/images.md), set `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.8` with the matching Compose files. Replacing the full stack can reconnect IRC.
- Managed deployments with unchanged service settings replace only the frontend and keep IRC connected. Reload open tabs to see the changes.

### Changed

- **[Settings](docs/using.md#try-it).** Manage uploads, pastes, backups, system health, layouts and account security in one window. The back arrow and Escape return to the previous page. You can switch sections without losing unfinished settings edits. [`0e6c4e4`](https://github.com/wjrus/ghostlight/commit/0e6c4e4ebba15dd61e3e32ae3a5cf0d2173eb1a6)
- **[Channel previews](docs/using.md#choose-which-links-expand).** The chain-link button now sits alongside the other channel icons and highlights when a channel has its own preview setting. [`0e6c4e4`](https://github.com/wjrus/ghostlight/commit/0e6c4e4ebba15dd61e3e32ae3a5cf0d2173eb1a6)
- **[Container images](docs/images.md).** Pushing a new release tag automatically publishes all four images to GHCR for Linux AMD64 and ARM64. Version and commit tags identify the same builds. [`0e6c4e4`](https://github.com/wjrus/ghostlight/commit/0e6c4e4ebba15dd61e3e32ae3a5cf0d2173eb1a6)

## [0.1.0-beta.7](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.7) — 2026-12-22

Beta 7 organizes Settings into seven sections and shows outgoing messages as soon as you send them. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.7/docker-compose.yml) · [Compare with Beta 6](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.6...v0.1.0-beta.7)

### Upgrading from Beta 6

- [Back up the database and both keys](docs/install.md#back-up-and-restore), keep the existing Compose project and volumes, and [upgrade in place](docs/install.md#upgrading-an-existing-installation). Skip owner setup.
- For [prebuilt images](docs/images.md), set `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.7` with the matching Compose files. Replacing the full stack can reconnect IRC.
- Managed deployments with unchanged service settings replace only the frontend and keep IRC connected. Reload open tabs to see the changes.

### Changed

- **[Settings](docs/using.md#try-it).** Choose a section in the desktop sidebar or the phone menu. Switching sections keeps unfinished edits, and labels show which choices sync across devices. [`35cd941`](https://github.com/wjrus/ghostlight/commit/35cd941bbf2dbd39b74c9397a3c6400c64295c7d)
- **[Sending messages](docs/using.md#compose-and-review).** Ordinary messages and `/me` actions appear immediately with a clock and stay faded until EPIC5 echoes them. Failed sends still return to your draft. [`6b922ed`](https://github.com/wjrus/ghostlight/commit/6b922ed0bb6db9cc2a90ce39be68680d751c3130)

## [0.1.0-beta.6](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.6) — 2026-12-22

Beta 6 brings terminal-style IRC replies, a local `/clear` command and more reliable media playback. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.6/docker-compose.yml) · [Compare with Beta 5](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.5...v0.1.0-beta.6)

### Upgrading from Beta 5

- [Back up the database and both keys](docs/install.md#back-up-and-restore), keep the existing Compose project and volumes, and [upgrade in place](docs/install.md#upgrading-an-existing-installation). Skip owner setup.
- For [prebuilt images](docs/images.md), use `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.6` with the matching Compose files. Replacing the full stack can reconnect IRC.
- Managed deployments with unchanged service settings update only the frontend and keep IRC connected. Reload open tabs to use the new features.

### Added

- **[Clear screen](docs/using.md#compose-and-review).** Type `/clear` to move earlier messages above the screen and let new ones fill it from the top. Scroll up to see the earlier lines. The command works locally, even offline. [`011867d`](https://github.com/wjrus/ghostlight/commit/011867d629f8a34dc1a5c209b63bfa221a811aad)

### Changed

- **[WHOIS](docs/using.md#channel-directory-and-controls).** Standard `/whois nick` replies now appear in a collapsible terminal-style box with labeled fields and clickable channels. Member profiles use the same fields. Search keeps the original EPIC5 lines. [`b85bdb2`](https://github.com/wjrus/ghostlight/commit/b85bdb201c331eec0198c9bd9769c287bb5dc344)
- **[WHO, LIST and LINKS](docs/using.md#channel-directory-and-controls).** Standard replies use the same collapsible frame as WHOIS with aligned columns on desktop and stacked details on phones. Select a channel in LIST to open it or review joining it. [`4a4a3c5`](https://github.com/wjrus/ghostlight/commit/4a4a3c56efd642f862bf57589a630fc07d6be9a1)

### Fixed

- **[Media previews](docs/using.md#supported-links-and-media).** Portrait videos keep their original proportions and brief scrolls preserve playback position. Tall images fit their frames. Returning to a chat restores expired thumbnails and reduces flicker from unavailable links. Temporary loading failures offer a retry in place. [`a398bc4`](https://github.com/wjrus/ghostlight/commit/a398bc4223d6b2e3d9dfab20fbd167cde397d087) [`c3f9f5c`](https://github.com/wjrus/ghostlight/commit/c3f9f5cf5ffc2d225b6d8246f0b77f21758a2c7a)

## [0.1.0-beta.5](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.5) — 2026-12-22

Beta 5 improves keyboard navigation and readability, protects sign-out and data recovery, and adds an optional Cloudflare Tunnel. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.5/docker-compose.yml) · [Compare with Beta 4](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.4...v0.1.0-beta.5)

### Upgrading from Beta 4

- [Back up the database and both keys](docs/install.md#back-up-and-restore), keep the existing Compose project and volumes, and [upgrade in place](docs/install.md#upgrading-an-existing-installation). Skip owner setup.
- For [prebuilt images](docs/images.md), use `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.5` with the matching Compose files. Replacing the full stack can reconnect IRC. The managed deployment updates only web and frontend when service settings are unchanged.
- Reload open tabs to use the new controls. The [accessibility review](docs/audit.md) lists the manual checks still needed for WCAG 2.2 AA.

### Added

- **[GoldenEye theme](docs/using.md#make-a-theme).** Choose **Themes → Add GoldenEye** for an editable N64-inspired watch display with segmented gauges and a mountain dam backdrop. No IRC reconnect is needed. [`a1f817f`](https://github.com/wjrus/ghostlight/commit/a1f817f71e7f1fb865544c5f3bd5be53a7bdef7a)
- **[Cloudflare Tunnel](docs/cloudflare.md).** Self-host Ghostlight on your own HTTPS hostname without opening inbound ports. The optional Compose override works with source builds, GHCR images and Unraid storage. [`9786498`](https://github.com/wjrus/ghostlight/commit/9786498889a68c155d701cb2de2a7ff972d4706d)
- **[Ghostlight website](https://ghostlight.chat/).** Tour the client, explore the EPIC5 editor, visit the [EPIC project](https://www.epicsol.org/) and find installation options for your own server. [`92eb735`](https://github.com/wjrus/ghostlight/commit/92eb7353e991c77661d6f9cd0c1031157e820dff) [`c4e78bf`](https://github.com/wjrus/ghostlight/commit/c4e78bf3c79170e5f715dff6975e3333b24f5695)

### Removed

- **Beta 3 prebuilt images.** The `ghcr.io/wjrus/epicweb-*` packages have been retired. For Beta 3 installs or rollbacks, [build from source](docs/images.md). Running containers are unaffected. [`94bc6de`](https://github.com/wjrus/ghostlight/commit/94bc6de5fdacdc9c7d6b6be9ac7651561f0a0162)

### Fixed

- **[Keyboard and touch controls](docs/using.md#arrange-your-workspace).** Skip directly to chat or the composer. Escape then Tab leaves completion. Set panel widths without dragging, tap two points to edit an image and use a list to explore chart values. [`b098d74`](https://github.com/wjrus/ghostlight/commit/b098d74e1d905a8e9369b509aa58866331a74a4c)
- **[Readability](docs/audit.md).** Supplied themes keep IRC text readable against message backgrounds. The client, setup file and website handle narrow windows and increased text spacing better. Links, focus, security warnings and controls have clearer labels or visual cues. [`b098d74`](https://github.com/wjrus/ghostlight/commit/b098d74e1d905a8e9369b509aa58866331a74a4c)
- **Downloads.** Canceling an image or paste request while the file opens no longer leaves an open file descriptor. [`ad91735`](https://github.com/wjrus/ghostlight/commit/ad917358fa50e9a197f2c5f2ba226eedcf9dd947)

### Security

- **Sign-out.** A failed access-log write no longer keeps the browser session active. [`ad91735`](https://github.com/wjrus/ghostlight/commit/ad917358fa50e9a197f2c5f2ba226eedcf9dd947)
- **[Restore](docs/operations.md#data-and-credentials).** Restore both matching keys, even on HTTP. If encrypted notes, watches or saved searches exist, the web service now stops on a missing notification key instead of creating a replacement. [`ad91735`](https://github.com/wjrus/ghostlight/commit/ad917358fa50e9a197f2c5f2ba226eedcf9dd947)
- **[Managed deployment](docs/operations.md#updates-without-interrupting-irc).** Start with a clean checkout. The release plan and activation script now come from the archived commit. These changes require no IRC reconnect on the split service layout. [`ad91735`](https://github.com/wjrus/ghostlight/commit/ad917358fa50e9a197f2c5f2ba226eedcf9dd947)

## [0.1.0-beta.4](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.4) — 2026-12-22

The first Ghostlight release keeps your existing networks, scripts and history. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.4/docker-compose.yml) · [Compare with Beta 3](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.3...v0.1.0-beta.4)

### Changed

- **The client is now Ghostlight.** EPIC5 still powers every network. [Keep your existing Compose project and storage](docs/install.md#upgrading-an-existing-installation), update any prefixed settings to `GHOSTLIGHT_*` and allow for an IRC reconnect. [Managed deployments](docs/operations.md#upgrading-to-ghostlight) also need the existing release directory accessible at `/srv/ghostlight`. Reload each browser after upgrading. Older backups and themes still import. [`0c4f01d`](https://github.com/wjrus/ghostlight/commit/0c4f01ddcd447c3e3458ae265f70909ef70a9f42)
- **Docker images and Unraid.** Use the new [GHCR image names](docs/images.md) with `GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.4` and matching Compose files. On [Unraid](docs/unraid.md), keep the existing pool directories and set `GHOSTLIGHT_APPDATA` to their parent.

## [0.1.0-beta.3](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.3) — 2026-12-22

Beta 3 separates alerts from unread history, adds opt-in channel statistics and makes self-hosting easier. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.3/docker-compose.yml) · [Compare with Beta 2](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.2...v0.1.0-beta.3)

### Upgrading from Beta 2

- **Expect one IRC reconnect per network.** Keep the same project and volumes, [back up the data and both keys](docs/install.md#back-up-and-restore), then [upgrade in place](docs/install.md#upgrading-an-existing-installation). Skip owner setup.
- **Permanent logging starts off.** Back up long histories before rolling back. Older versions can prune them, and large logs can exceed the portable export limit.

### Added

- **Permanent channel logs and statistics.** Opt in per channel under **Chat options → History & privacy**. **Channel statistics** shows activity over time, busiest hours, top speakers and message and participant totals. Logs can grow indefinitely. Turning logging off reapplies normal cleanup immediately. Changing the setting keeps IRC connected. [`2f6a0b6`][2f6a0b6]
- **Terminal setup.** Create the first owner with `docker compose exec web node server/owner.ts --create`. The prompts hide your password. Private setup files still work. Source installations now match the localhost address to `WEB_PORT` automatically. [`4b84eb8`][4b84eb8]
- **Hosting options.** Compose overrides support [managed HTTPS proxies](docs/cloud.md), [Unraid appdata](docs/unraid.md) and [prebuilt GHCR images](docs/images.md). The manual workflow builds AMD64 and ARM64 images and can tag them with a verified release version. [`459e5ee`][459e5ee]
- **License and credits.** Original Ghostlight work is now available under the [MIT License](LICENSE). See [third-party notices](docs/licenses.md) for the separate terms covering EPIC5, The Lounge and bundled dependencies. [`7a7cc15`][7a7cc15]

### Changed

- **Notification badges.** Only pending mentions, highlights and direct messages count in the sidebar, Catch up, page title and favicon. **Done** clears the alert across devices without moving your reading position. **Undo** restores it. Ordinary messages remain in **All unread**. The phone shortcut now visits chats with pending alerts. Highlighted script output stays visible without creating an alert for a message that cannot appear in Catch up. [`8946e7a`][8946e7a] [`f118d1e`][f118d1e]
- **Member list.** Operator, voice and other mode prefixes are about a third larger. Nicknames keep their existing size. [`3e15f39`][3e15f39]
- **Documentation.** The [README](README.md) now includes a screenshot tour and quick start. The [documentation index](docs/README.md) brings together installation, everyday use, scripts, upgrades and recovery. [`459e5ee`][459e5ee]

## [0.1.0-beta.2](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.2) — 2026-12-21

Beta 2 adds a cross-network inbox, a separate lab for testing EPIC5 scripts and more control over what gets saved, shared and previewed. [Download docker-compose.yml](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.2/docker-compose.yml) · [Compare with Beta 1](https://github.com/wjrus/ghostlight/compare/v0.1.0-beta.1...v0.1.0-beta.2)

### Upgrading from Beta 1

- **Expect one IRC reconnect per network.** Keep the same Compose project and volumes. Back up `data` and `keys`, build the new images, stop the old `web` service, then start the stack. Skip owner setup. The new `irc` service keeps connections, live aliases and history running through later `web` or `frontend` restarts. [Manual upgrade steps](docs/install.md#upgrading-an-existing-installation) · [Managed upgrades](docs/operations.md#updates-without-interrupting-irc) [`d06e8c2`][d06e8c2]
- **Back up the new `notifications` volume**, even on HTTP. It holds keys for private notes, saved searches, watches and push subscriptions. [`d6436af`][d6436af] [`35a883a`][35a883a]
- **Finish drafts and refresh every browser** to enable update notices and draft recovery. Update all devices before using sensitive chats. Disable affected networks before rolling back to a version that could record those chats again. [`f7a75c4`][f7a75c4] [`27e0b64`][27e0b64] [`ebec8d4`][ebec8d4]

### Added

#### Catch up and search

- **Catch up** brings together mentions, highlights and direct messages across networks. Choose **All unread** for ordinary channel messages or **While you were away** for a summary by conversation. Preview nearby messages without changing your read position. Undo a dismissal or mark a chat read through a specific line. [`d6436af`][d6436af] [`74e1ab2`][74e1ab2] [`35a883a`][35a883a]
- **Search and watches.** Filter by sender, chat, date, image or mention. Save a search as a live sidebar view. Watch phrases, nicknames, arrivals, topic changes or operator status. In a chat, jump to a date, browse links and media or focus on a participant. [`74e1ab2`][74e1ab2] [`35a883a`][35a883a]
- **Message actions.** Quote a selection, save a bookmark or schedule a reminder. Add a private note to a message, chat or nickname. Notes, reminders and chat snoozes follow you across devices. [`d6436af`][d6436af] [`35a883a`][35a883a]

#### Writing and sharing

- **Composer.** Type `:sm` to choose an emoji in a message or caption. Tab completion favors recent speakers. Style text, save templates in this browser and review multiline messages before sending. An optional send delay gives you time to cancel a message or image. [`d1f81f1`][d1f81f1] [`5c47f1f`][5c47f1f]
- **Drafts and updates.** Browse drafts in this tab. When a new client is available, reload at your convenience. A same-tab refresh restores eligible messages, captions and prepared images without sending them. The update button warns when recovery is unavailable. [Draft recovery limits](docs/using.md#draft-recovery) [`f7a75c4`][f7a75c4] [`27e0b64`][27e0b64] [`5c47f1f`][5c47f1f]
- **Images and pastes.** Reorder, caption, crop, annotate or redact up to four images before sending. Share longer text as a readable paste with a raw text link. Link cards list size and expiry without quoting the paste. Anyone with a link can access it until it expires. [`5c47f1f`][5c47f1f] [`0f391f6`][0f391f6]
- **Link lifetimes.** Choose one hour, one day, seven days or 30 days. Expire links early in **Settings → Uploaded media** or **Shared pastes**. Expiration deletes the file and leaves the IRC message and any downloaded copies intact. [`18d649a`][18d649a] [`d6436af`][d6436af] [`5c47f1f`][5c47f1f]
- **Preview controls.** Select **Previews** beside search in a channel or **Chat options → Link previews** in a direct message. Follow account defaults, expand automatically, choose **Media only**, wait for a click or turn previews off. Choices sync across devices. **Images only** becomes **Media only**. [`e980d0e`][e980d0e] [`ebec8d4`][ebec8d4]
- **Inline video.** Direct MP4, M4V, MOV, WebM and OGV links open paused in supported browsers. The authenticated proxy streams up to 128 MiB when the host supports byte ranges. Whole files are limited to 16 MiB. Use **Retry** if playback fails. [`e980d0e`][e980d0e] [`d9ccc47`][d9ccc47]

#### Workspace and alerts

- **Layouts.** Pin and group chats, watch a second chat in split view, resize panes and save named layouts in this browser. Adjust density, timestamps and sender grouping, use focus mode and customize keyboard shortcuts. [`d6436af`][d6436af] [`3e5639e`][3e5639e]
- **Navigation.** Use ⌘/Ctrl K for chats, actions and live EPIC5 aliases. Filter by chat and network together, press Alt U for unread chats or start with `>` for actions and `/` for commands. Alt Shift ↑/↓ jumps between unread chats. On phones, tap the unread button or enable swipe navigation. [`74e1ab2`][74e1ab2] [`3e5639e`][3e5639e]
- **Notifications.** Choose alerts and highlight phrases by chat. Mute a nickname from a direct message, its nickname menu or **Settings → Muted senders**. Mutes sync per network and keep new messages searchable without alerts, highlights or unread badges. [`e980d0e`][e980d0e] [`d6436af`][d6436af]
- **Home screen and background alerts.** Install Ghostlight as a web app and opt into push on supported HTTPS browsers. Push alerts omit chat text. The page title and favicon show unread activity. Choose a tone, snooze alerts or set quiet hours for this browser. Quiet hours silence tones and desktop alerts. Background push stays visible and requests silent delivery. [`d6436af`][d6436af] [`3e5639e`][3e5639e]

#### EPIC5 and IRC

- **Script workbench.** Explore live aliases, variables, settings and hooks. Use syntax coloring and line numbers, jump to definitions and inspect load reports. Restore one of ten encrypted revisions into a draft or load a saved revision on selected networks. The console runs reviewed commands on a live interpreter. [`d6436af`][d6436af] [`c11b2e3`][c11b2e3]
- **Test draft.** The new `lab` service runs a disposable, networkless EPIC5 process. Compare displayed output with the lines EPIC5 would send without touching live connections or saved scripts. [`c11b2e3`][c11b2e3]
- **Script controls.** Use `/webui` for panels, badges, buttons, shortcuts, member actions and forms. Generated commands open in the composer for review. [Script guide](docs/scripts.md#add-commands-and-panels-to-chat-options) [`d6436af`][d6436af] [`c11b2e3`][c11b2e3]
- **Colors.** Messages, script output and MOTDs display ANSI and EPIC5 foreground and background colors. [Import and load the updated custom script](docs/scripts.md) to send `/rainbow <text>` in channels or private chats. [`c54522b`][c54522b]
- **Channel tools.** Browse the channel directory and review topic, mode, access list and member changes before sending. Inspect shared channels, recent messages and WHOIS results. Choose preferred nicknames, automatic recovery and idle away per browser. Manual commands take priority. [`0f391f6`][0f391f6]
- **System health.** Review the last 20 connection periods, advertised limits and latency from existing heartbeats. Check stream recovery, browser delay and storage cleanup. Restart one network’s interpreter or [stage a compatible engine](docs/operations.md#stage-an-individual-engine) for it without reconnecting other networks. [`7108bf6`][7108bf6] [`c11b2e3`][c11b2e3] [`0f391f6`][0f391f6]
- **Optional ident.** A [separate Linux helper](docs/ident.md) for the default Compose project answers matching IPv4 registration queries with a `UNIX` username. The standalone download leaves it disabled. [Port aliases](docs/ident.md#server-port-aliases) support explicit rules and `IDENT_PORT_ALIASES=auto` for unambiguous matches. Strict matching is the default. [Update the helper separately](docs/ident.md#disable-upgrade-or-remove) for the next connection. [`c947541`][c947541] [`f8b68b5`][f8b68b5] [`29fd206`][29fd206] [`03f6bba`][03f6bba]

### Changed

- **Reading position.** Resume at the same line after switching chats or reloading, including in split view. Reach the first unread line beyond the newest page and return to your previous spot after a jump. New inbox results wait while you read. [`d6436af`][d6436af] [`74e1ab2`][74e1ab2]
- **Long conversations.** The transcript reserves space for distant lines and media. Search runs in a separate worker, large rosters update incrementally and compatible tabs share a live feed. Short interruptions can replay missed activity. [`d6436af`][d6436af] [`7108bf6`][7108bf6]
- **Channel joins.** Expand **Joined #channel** to see your original join notice, topic, members, modes and creation time. Disable **Collapse channel activity** to keep every line visible. [`efb7fcf`][efb7fcf]
- **Confirmations.** Themed dialogs keep your edits in place when you cancel. The composer warns about pasted commands and likely credentials, blocks multiline command fragments and keeps unsent lines after an error. [`5c47f1f`][5c47f1f] [`27096c0`][27096c0]

### Fixed

- **Nickname persistence.** A server-confirmed `/nick` becomes the saved nickname for reconnects. Rejected changes, forced renames, temporary login nicknames and stale settings edits leave the preferred nickname intact. [`0f77105`][0f77105]
- **Private replies.** `/whois` replies appear where you requested them and stay private. Collapse grouped WHOIS, WHOWAS and LINKS output when finished. [`1e7cb78`][1e7cb78] [`d6436af`][d6436af]
- **IRC reliability.** Large channel lists stay bounded. Commands sent just after a join or reconnect follow EPIC5’s channel state. Ghostlight detects stale edits and rejects reviewed actions if the connection changed. [`0f391f6`][0f391f6] [`c11b2e3`][c11b2e3] [`d6436af`][d6436af]
- **History and delivery.** Ghostlight buffers history during brief storage failures while IRC stays connected. It reports gaps if the buffer fills. If a send confirmation is lost, the browser checks for a bridge receipt without automatically resending. [`d6436af`][d6436af]
- **Focus and scrolling.** Returning to a desktop tab restores typing focus without stealing it from a selection or another control. Image-heavy chats follow the latest message as previews load unless you scroll up. Compatible tabs coordinate desktop alerts to avoid duplicates. [`d1f81f1`][d1f81f1] [`27e0b64`][27e0b64] [`74e1ab2`][74e1ab2]
- **Message actions.** The hover button stays inside its row. Dialogs separate the sender from the preview and leave more room around **Delete local copy**. [`0e64563`][0e64563] [`a928235`][a928235] [`526156d`][526156d]
- **Small screens.** Settings headers and search actions stay visible. Channel names and multiline drafts have more space, and member filtering, suggestions and formatting controls fit above the phone keyboard. [`f345d47`][f345d47] [`efb7fcf`][efb7fcf]

### Security

- **Account access.** Add passkeys on HTTPS or localhost, review and revoke devices, set an inactivity timeout and inspect recent security activity. Keep your password for recovery, account changes and backups. [`ebec8d4`][ebec8d4]
- **Local history.** Set retention by network or chat. Shortening it can delete history immediately. Remove one message, clear a chat or choose which side of a date to delete. [`ebec8d4`][ebec8d4]
- **Sensitive chats.** New messages appear only in a focused, open chat. Ghostlight skips saved history, draft recovery, automatic previews and alerts. Missed messages cannot be recovered. IRC servers, recipients and EPIC5 scripts can still see the traffic. [`ebec8d4`][ebec8d4]
- **Portable backups.** Export encrypted settings and optional history with a separate passphrase. Restore into an empty installation. Networks start offline with script autoload disabled. Re-enter IRC credentials and review certificate settings because the export omits passwords and certificate exceptions. Passkeys, sessions, subscriptions, uploads and pastes stay outside the archive. [Backup and restore](docs/using.md#backup-and-restore) [`ebec8d4`][ebec8d4]

## [0.1.0-beta.1](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.1) — 2026-12-21

The first public beta brought persistent EPIC5 sessions, native scripting and a browser client together in a [single Docker Compose download](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.1/docker-compose.yml).

### December 20 · First public build ([`805edf1`][805edf1])

- **Persistent IRC.** Each network runs its own EPIC5 3.0.3 interpreter. Closing the browser leaves it connected. Channels, private conversations, read positions and searchable scrollback follow you across devices.
- **Native scripting.** The browser editor can load EPIC5 aliases and hooks live or autoload scripts on reconnect. The chat interface uses The Lounge’s formatting, nickname colors and input history.
- **Certificate pinning.** Inspect an IRC server’s certificate before signing in and trust that exact certificate for one host and port.
- **Custom themes.** Start with eight presets, edit colors, typography and message layout, and preview changes in your chats. The theme library syncs across devices and supports JSON import and export.
- **Local diagnostics.** The sample `/webinfo` alias displays the EPIC5 version and your current nickname without sending anything to IRC.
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
- **Upstream source.** The [engine guide](docs/engine.md) identifies the official EPIC5 repository and the `epic5-3.0.3` tag that matches the release archive. [`34139be`][34139be]

[2f6a0b6]: https://github.com/wjrus/ghostlight/commit/2f6a0b6c14af9115c55830bc38cf03ccc33b71ee
[4b84eb8]: https://github.com/wjrus/ghostlight/commit/4b84eb84309d92ca90422b8dd8a29eb5ec40545c
[459e5ee]: https://github.com/wjrus/ghostlight/commit/459e5eee648706076fd78cc9db6084c9306db368
[7a7cc15]: https://github.com/wjrus/ghostlight/commit/7a7cc156bb7fa4c8662a37da893719c3be2a90f0
[8946e7a]: https://github.com/wjrus/ghostlight/commit/8946e7acd4015d70864ef3d092c1bd0630545fca
[f118d1e]: https://github.com/wjrus/ghostlight/commit/f118d1eeaa2fbdf1703ee21e5713c77f032ba553
[3e15f39]: https://github.com/wjrus/ghostlight/commit/3e15f39ecf8859626fbe749ab707aca50123413f
[805edf1]: https://github.com/wjrus/ghostlight/commit/805edf153d931a74b83ed4e30046593134b91323
[11a956e]: https://github.com/wjrus/ghostlight/commit/11a956ee3583ad48aabe22b0fa13f4242380f4b1
[fc05e48]: https://github.com/wjrus/ghostlight/commit/fc05e487a7d2473af64d3733cb39f73a7a1b891a
[70427e2]: https://github.com/wjrus/ghostlight/commit/70427e22f949973fd1cac91e438c333bbc8fea8b
[df97a83]: https://github.com/wjrus/ghostlight/commit/df97a83680408fc5849995751954fb4765a2e061
[b51e412]: https://github.com/wjrus/ghostlight/commit/b51e4124d386a81de5e28c14c6c4b6db09263c77
[9869a41]: https://github.com/wjrus/ghostlight/commit/9869a41d2e21838964a9c5586735a1e3b0708f36
[3b2710e]: https://github.com/wjrus/ghostlight/commit/3b2710e1e29cf6176dcbe4e6154d7b8f474e80ff
[4b2b0de]: https://github.com/wjrus/ghostlight/commit/4b2b0ded1cc5f44f0d75f6c911f976069fcd943c
[34139be]: https://github.com/wjrus/ghostlight/commit/34139bea92915c2faba83285bf99048404efe3b4
[0f77105]: https://github.com/wjrus/ghostlight/commit/0f77105a7d0a4527476c5117cbd31853a284d965
[e980d0e]: https://github.com/wjrus/ghostlight/commit/e980d0efb64aa50d8bd634b6b98a071f1009cb4e
[d1f81f1]: https://github.com/wjrus/ghostlight/commit/d1f81f11554a54d97ed01201400a241ac7378ace
[f7a75c4]: https://github.com/wjrus/ghostlight/commit/f7a75c410650f3c990554e969e3064e4a2411090
[27e0b64]: https://github.com/wjrus/ghostlight/commit/27e0b64b0e4707aedf7a8f1a3a2a61735b34c7f0
[18d649a]: https://github.com/wjrus/ghostlight/commit/18d649a89773e8eac06223e63b463b1026f8dd44
[1e7cb78]: https://github.com/wjrus/ghostlight/commit/1e7cb78940b8a12f9fcb5db35c82b4e3f82254c7
[d06e8c2]: https://github.com/wjrus/ghostlight/commit/d06e8c2b368cc7b819f2ad6047c748b9d72ae16c
[d6436af]: https://github.com/wjrus/ghostlight/commit/d6436afff1a137b5087b417b29a99fcb734f81cd
[74e1ab2]: https://github.com/wjrus/ghostlight/commit/74e1ab257c47d7c33bf3f0de56d836f2e760baed
[7108bf6]: https://github.com/wjrus/ghostlight/commit/7108bf6abebff143910c7e059dd505f5c9d1ec63
[5c47f1f]: https://github.com/wjrus/ghostlight/commit/5c47f1f5d7234f5af7ff7049140edd369b5afda9
[35a883a]: https://github.com/wjrus/ghostlight/commit/35a883a860836ea49e7178d025583054cac8e9cc
[ebec8d4]: https://github.com/wjrus/ghostlight/commit/ebec8d49a09e72d7c6b41c889317c7c646bdb2d6
[c11b2e3]: https://github.com/wjrus/ghostlight/commit/c11b2e39dd93353b35c77b56668aaf3232dad60a
[0f391f6]: https://github.com/wjrus/ghostlight/commit/0f391f6003cc726d10c07acfd705e4cb764f56d5
[3e5639e]: https://github.com/wjrus/ghostlight/commit/3e5639eed989236065f0dab5003a52a840b9bcb2
[0e64563]: https://github.com/wjrus/ghostlight/commit/0e64563e69f0779816823d3f0fa6302af53f21de
[a928235]: https://github.com/wjrus/ghostlight/commit/a928235d0058f157c169e9721180ee628dab9872
[c947541]: https://github.com/wjrus/ghostlight/commit/c947541d98d05e41fbcfd537ee4607dd17329638
[526156d]: https://github.com/wjrus/ghostlight/commit/526156de5a8937d09f12edbfc36c240afafc51d8
[f345d47]: https://github.com/wjrus/ghostlight/commit/f345d47731ef8eff2a6e4998f5a9496e054ae217
[c54522b]: https://github.com/wjrus/ghostlight/commit/c54522be4bcdb9bffe347b61826256927f96844d
[efb7fcf]: https://github.com/wjrus/ghostlight/commit/efb7fcfde5b9ef0255b19d627d52e77efeff7e61
[f8b68b5]: https://github.com/wjrus/ghostlight/commit/f8b68b536e1a2ca8c77be47e785ff575802bda23
[29fd206]: https://github.com/wjrus/ghostlight/commit/29fd206f2d1f6a667043be3b6150e308dc8f4452
[27096c0]: https://github.com/wjrus/ghostlight/commit/27096c042368be928a8d9d0a0ee616302033b510
[03f6bba]: https://github.com/wjrus/ghostlight/commit/03f6bba243d6dfd7036c5531b49b060bd74a69a1
[d9ccc47]: https://github.com/wjrus/ghostlight/commit/d9ccc47d65d953917b1c10584a800469d5b5df9b
