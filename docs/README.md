# Ghostlight documentation

[Project overview](../README.md) · [Changelog](../CHANGELOG.md) · [Releases](https://github.com/wjrus/ghostlight/releases) · [Printable explainers (PDF)](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.10/ghostlight-explainers.pdf)

Visit [Guides](https://ghostlight.chat/guides.html) for one-page explainers and step-by-step instructions. The references below cover configuration, limits, troubleshooting and operations.

| I want to… | One-page explainer | Step-by-step guide |
| --- | --- | --- |
| Try IRC as a guest | [A first visit to #stage](https://ghostlight.chat/explainers/chat.html) | [Join a room](https://ghostlight.chat/guides.html#chat) |
| Keep my chat open across visits | [A community account](https://ghostlight.chat/explainers/account.html) | [Sign up](https://ghostlight.chat/guides.html#chat) |
| Catch up on another device | [From desktop to phone](https://ghostlight.chat/explainers/mobile.html) | [Use a phone](https://ghostlight.chat/guides.html#mobile) |
| Run a private workspace | [An always-on client](https://ghostlight.chat/explainers/install.html) | [Install Ghostlight](https://ghostlight.chat/guides.html#install) |
| Connect to an existing network | [Networks and rooms](https://ghostlight.chat/explainers/join.html) | [Join IRC](https://ghostlight.chat/guides.html#join) |
| Move my workspace | [What a backup contains](https://ghostlight.chat/explainers/restore.html) | [Restore a backup](https://ghostlight.chat/guides.html#restore) |
| Share a photo or a long message | [Uploads and pastes](https://ghostlight.chat/explainers/media.html) | [Share in chat](https://ghostlight.chat/guides.html#media) |
| Create a shortcut | [How EPIC5 scripts work](https://ghostlight.chat/explainers/scripts.html) | [Try an alias](https://ghostlight.chat/guides.html#scripts) |
| Invite people to my server | [Hosting a community](https://ghostlight.chat/explainers/host.html) | [Open a server](https://ghostlight.chat/guides.html#host) |
| Manage guests and members | [Looking after a room](https://ghostlight.chat/explainers/moderation.html) | [Manage access](https://ghostlight.chat/guides.html#host) |
| Use a native IRC client | [Direct TLS access](https://ghostlight.chat/explainers/direct.html) | [Enable direct IRC](https://ghostlight.chat/guides.html#direct) |
| Connect two communities | [Server links and votes](https://ghostlight.chat/explainers/friends.html) | [Set up Friends](https://ghostlight.chat/guides.html#friends) |

## Pick a host

For a new private workspace, the upcoming [install wizard](install.md#install-with-the-wizard) prepares a single Compose file with prebuilt images and instructions for your host.

| I have… | Guide |
| --- | --- |
| Docker Desktop or a Linux server | [Install from source](install.md#run-locally) or [download the beta](install.md#self-host-the-beta) |
| A VPS with SSH | [Connect privately](install.md#connect-over-ssh) |
| A home server and Nginx Proxy Manager | [Reach Ghostlight from outside your LAN](lan.md) |
| A domain and a reverse proxy | [Use HTTPS](install.md#use-https) |
| A Cloudflare domain and a server behind a router | [Use Cloudflare Tunnel](cloudflare.md) |
| A cloud provider with persistent Compose apps | [Connect its private proxy](cloud.md) |
| An Unraid server | [Set up appdata on a storage pool](unraid.md) |
| A registry tag or a fork to publish | [Use GHCR images](images.md) |
| An existing installation | [Check a wizard file for updates](install.md#upgrade-a-wizard-installation) or [upgrade manually](install.md#upgrade-manually) |

## Use the client

[Client reference](using.md) · [Shortcuts](using.md#keyboard-shortcuts) · [Search](using.md#search-history) · [Themes](using.md#make-a-theme) · [Link previews](using.md#choose-which-links-expand) · [Privacy](using.md#control-sign-in-and-storage) · [Channel logs and statistics](using.md#permanent-channel-logs-and-statistics)

<p>
  <img src="mobile.png" width="240" alt="Chat with a photo and a draft reply on a phone">
  <img src="inbox.png" width="240" alt="Catch up with a direct message and a channel mention on a phone">
</p>

## Write scripts and run the service

- [Custom aliases, live loading and script controls](scripts.md)
- [What the EPIC5 adapter does](engine.md)
- [Managed deployment, health checks, backup and rollback](operations.md)
- [Link IRC servers, vote on new members and welcome native IRC guests](../demo/friends.md)
- [Optional ident for Linux](ident.md)
- [Architecture, limits and verification](development.md)
- [Security, maintainability and accessibility audit](audit.md)
- [Licenses and third-party notices](licenses.md)
