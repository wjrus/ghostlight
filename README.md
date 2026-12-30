# <img src="client/public/ghostlight.svg" width="48" height="48" align="middle" alt=""> Ghostlight

**Close the tab. Stay on IRC.**

Ghostlight is a self-hosted IRC client that stays connected across devices. Run a private workspace for all your networks with one [EPIC5](https://git.epicsol.org/epic5.git/) interpreter. You can also host a community where each person gets a separate workspace on your local IRC server.

Open your browser on the train and pick up the conversation you left on your desktop. Your aliases, hooks and ignore rules are still running.

[Website](https://ghostlight.chat/) · [Guides](https://ghostlight.chat/guides.html) · [Technical reference](docs/README.md) · [What’s new](CHANGELOG.md) · [Printable explainers (PDF)](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.11/ghostlight-explainers.pdf)

![Ghostlight on desktop with an inline sunset photo, a highlighted mention, a channel list and a live roster](docs/chat.png)

## Keep the good parts of IRC

- **Bring your scripts.** Edit EPIC5 scripts in the browser and load them once to use your aliases across networks without reconnecting.
- **Catch up over coffee.** See mentions, highlights and direct messages across networks. [Search](docs/using.md#search-history) for Bob’s photo with `from:bob in:#radio has:image`.
- **Make each channel work for you.** Collapse joins and quits, mute a noisy bot, or show photos and video while leaving link cards off. Paste a screenshot straight into the composer.
- **Choose what stays.** Search your history, bookmark a line, or keep a sensitive chat live only. Opt individual channels into permanent logs and explore busiest hours and top speakers.
- **Settle in.** Customize colors, fonts and spacing, put two chats side by side, or swipe right to open the sidebar on your phone.

| [Script editor](docs/using.md#develop-epic5-scripts) | [Channel statistics](docs/using.md#permanent-channel-logs-and-statistics) |
| --- | --- |
| [![The EPIC5 editor with Radio Club aliases](docs/scripts.png)](docs/scripts.png) | [![Thirty days of channel activity and the top speakers](docs/statistics.png)](docs/statistics.png) |

## Try a room with friends

[Join #stage](https://ghostlight.chat/chat) as a guest or [host a server](demo/README.md) from your own Ghostlight. Sign up to share a persistent IRC connection across devices, run EPIC5 scripts and share media and pastes. Public accounts use your local IRC server. Choose UnrealIRCd, InspIRCd or Ergo. Only the private owner can add other networks. [Use a single domain](demo/README.md#one-domain-for-everyone) for both sign-in options and [manage public accounts](demo/README.md#manage-public-access) in Settings.

## What happens when you close the tab?

A **guest** can return for 30 seconds after closing the last tab. **Leave** ends the visit immediately. Sign up during your visit to keep your place.

A **member** stays connected when signing out of one browser. **Disconnect & sign out** stops IRC and signs out every device.

A **private owner** stays in all connected channels as long as the server keeps running. To leave one network, use **Disconnect** or type `/quit`.

Open [Catch up](docs/using.md#catch-up-and-find-a-message) on your phone and tap a mention to read the lines around it. Mark it **Done** to dismiss the alert across devices. You’ll still find the message under **All unread** on your desktop.

## Run your own

For a new private workspace on a computer, NAS or VPS, open the [install wizard](https://ghostlight.chat/install.html). It prepares one `compose.yaml` with prebuilt images and instructions for your setup. [Read the walkthrough](docs/install.md#install-with-the-wizard) or [use the published images directly](docs/images.md#install-from-a-published-tag).

Already running Ghostlight? [Check an existing wizard file for updates](https://ghostlight.chat/install.html#upgrade) or [upgrade manually](docs/install.md#upgrade-manually).

To build from source, run these commands in a private terminal. The default install keeps the web port private. For remote access through [Nginx Proxy Manager](docs/lan.md), follow that guide before starting the containers.

```sh
git clone https://github.com/wjrus/ghostlight.git
cd ghostlight
docker compose up --build --detach --wait
docker compose exec web node server/owner.ts --create
```

Choose your password, then open [localhost:8787](http://localhost:8787). On a remote server, [connect over SSH](docs/install.md#connect-over-ssh) or [use HTTPS](docs/install.md#use-https).

| Where do you want to run it? | Start here |
| --- | --- |
| My own public IRC community | [Optional server and guest access](demo/README.md) |
| A network with friends or native IRC clients | [Server links and TLS guests](demo/friends.md) |
| My computer or a VPS | [Install with Docker Compose](docs/install.md) |
| A home server behind Nginx Proxy Manager | [Reach Ghostlight from outside your LAN](docs/lan.md) |
| A managed server with a built-in HTTPS address | [Cloud and PaaS guide](docs/cloud.md) |
| A domain on Cloudflare and no open inbound ports | [Cloudflare Tunnel](docs/cloudflare.md) |
| An Unraid server | [Unraid and appdata](docs/unraid.md) |
| A host that pulls prebuilt images | [GHCR availability and setup](docs/images.md) |

When you first sign in, [compare the three options](https://ghostlight.chat/guides.html#first-run) or go straight to [Join an IRC network](https://ghostlight.chat/guides.html#join), [Host a community](https://ghostlight.chat/guides.html#host) or [Restore a backup](https://ghostlight.chat/guides.html#restore). Restore before adding any networks.

The default installation serves your private client. Adding the optional public server gives visitors a chat entrance. Neither installation hosts the Ghostlight project website.

Prefer a pinned release? Download [Ghostlight 0.1.0 Beta 11](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.11) and follow the [single-file installation guide](docs/install.md#self-host-the-beta). If you already have an installation, [keep your existing Compose project and volumes](docs/install.md#upgrading-an-existing-installation). The screenshots use sample conversations.

## Try your first alias

[Write a greeting](https://ghostlight.chat/guides.html#scripts) that displays your EPIC5 version without posting to a channel. See the [script reference](docs/scripts.md) for autoload, revisions and compatibility.

## Built on EPIC5

EPIC5 3.0.3 runs your aliases, applies your hooks and decides which lines you see in chat. Our thanks to EPIC Software Labs and everyone who has built and maintained [EPIC5](https://git.epicsol.org/epic5.git/). Ghostlight also adapts [The Lounge’s](https://github.com/thelounge/thelounge) formatting, nickname colors and input history.

[How it works](docs/development.md#how-it-works) · [Script compatibility](docs/development.md#limits) · [Contributing](AGENTS.md)

Original Ghostlight work is [MIT licensed](LICENSE). [Upstream licenses and credits](docs/licenses.md) cover EPIC5, The Lounge, fonts, icons and other dependencies.
