# <img src="client/public/ghostlight.svg" width="48" height="48" align="middle" alt=""> Ghostlight

**Close the tab. Stay on IRC.**

Ghostlight is a self-hosted IRC client for one person, across all your devices. A real [EPIC5](https://git.epicsol.org/epic5.git/) interpreter stays connected to each network on your server. Open your browser on the train and pick up the conversation you left on your desktop. Your aliases, hooks and ignore rules are still running.

**[Get started](docs/install.md)** · [Try your first alias](docs/using.md#try-it) · [Documentation](docs/README.md) · [What’s new](CHANGELOG.md)

![Ghostlight on desktop with an inline sunset photo, a highlighted mention, a channel list and a live roster](docs/chat.png)

## Keep the good parts of IRC

- **Bring your scripts.** Edit EPIC5 scripts in the browser, try a draft in an isolated test channel and load it on a live network without reconnecting.
- **Catch up over coffee.** See mentions, highlights and direct messages across networks. Mark one **Done** without losing your place in scrollback.
- **Make each channel work for you.** Collapse joins and quits, mute a noisy bot, or show photos and video while leaving link cards off. Paste a screenshot straight into the composer.
- **Choose what stays.** Search your history, bookmark a line, or keep a sensitive chat live only. Opt individual channels into permanent logs and explore busiest hours and top speakers.
- **Settle in.** Customize colors, fonts and spacing, put two chats side by side, or swipe between channels on your phone.

| [Script editor](docs/using.md#develop-epic5-scripts) | [Channel statistics](docs/using.md#permanent-channel-logs-and-statistics) |
| --- | --- |
| [![The EPIC5 editor with an on-air radio alias and autoload enabled](docs/scripts.png)](docs/scripts.png) | [![Thirty days of channel activity and the top speakers](docs/statistics.png)](docs/statistics.png) |

## Run your own

Start with Docker Compose on a laptop, a home server or a small VPS. The default install keeps the web port private. You can add HTTPS when you want to reach it from anywhere.

For a fresh install from source, run these commands in a private terminal.

```sh
git clone https://github.com/wjrus/ghostlight.git
cd ghostlight
docker compose up --build --detach --wait
docker compose exec web node server/owner.ts --create
```

Choose your password, then open [localhost:8787](http://localhost:8787). On a remote server, [connect over SSH](docs/install.md#connect-over-ssh) or [use HTTPS](docs/install.md#use-https).

| Where do you want to run it? | Start here |
| --- | --- |
| My computer or a VPS | [Install with Docker Compose](docs/install.md) |
| A managed server with a built-in HTTPS address | [Cloud and PaaS guide](docs/cloud.md) |
| An Unraid server | [Unraid and appdata](docs/unraid.md) |
| A host that pulls prebuilt images | [GHCR availability and setup](docs/images.md) |

The [0.1.0 Beta 3 download](docs/install.md#self-host-the-beta) predates the Ghostlight name. For the version pictured here, build from source. If you already have an installation, [keep your existing Compose project and volumes](docs/install.md#upgrading-an-existing-installation). The screenshots use sample conversations.

## Built on EPIC5

EPIC5 3.0.3 runs your aliases, applies your hooks and decides which lines you see in chat. Our thanks to EPIC Software Labs and everyone who has built and maintained [EPIC5](https://git.epicsol.org/epic5.git/). Ghostlight also adapts [The Lounge’s](https://github.com/thelounge/thelounge) formatting, nickname colors and input history.

[How it works](docs/development.md#how-it-works) · [Script compatibility](docs/development.md#limits) · [Contributing](AGENTS.md)

Original Ghostlight work is [MIT licensed](LICENSE). [Upstream licenses and credits](docs/licenses.md) cover EPIC5, The Lounge, fonts, icons and other dependencies.
