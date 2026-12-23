# Ghostlight documentation

[Project overview](../README.md) · [Changelog](../CHANGELOG.md) · [Releases](https://github.com/wjrus/ghostlight/releases)

Start with [Docker Compose](install.md) if you have one computer with a terminal. Once you can sign in, [join a channel and try an EPIC5 alias](using.md#try-it).

## Pick a host

| I have… | Guide |
| --- | --- |
| Docker Desktop or a Linux server | [Install from source](install.md#run-locally) or [download the beta](install.md#self-host-the-beta) |
| A VPS with SSH | [Connect privately](install.md#connect-over-ssh) |
| A domain and a reverse proxy | [Use HTTPS](install.md#use-https) |
| A Cloudflare domain and a server behind a router | [Use Cloudflare Tunnel](cloudflare.md) |
| A cloud provider with persistent Compose apps | [Connect its private proxy](cloud.md) |
| An Unraid server | [Set up appdata on a storage pool](unraid.md) |
| A registry tag or a fork to publish | [Use GHCR images](images.md) |
| An older installation | [Upgrade in place](install.md#upgrading-an-existing-installation) |

## Use the client

[Everyday guide](using.md) · [Shortcuts](using.md#keyboard-shortcuts) · [Search](using.md#search-history) · [Themes](using.md#make-a-theme) · [Link previews](using.md#choose-which-links-expand) · [Privacy](using.md#control-sign-in-and-storage) · [Channel logs and statistics](using.md#permanent-channel-logs-and-statistics)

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
