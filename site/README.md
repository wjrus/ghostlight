# Ghostlight website

The landing page at [ghostlight.chat](https://ghostlight.chat/) shares an origin
with the public Ghostlight client. **Join as a guest** opens `/chat`.
**Sign in** opens `/chat?signin=1`. **Sign up** opens `/chat?signup=1`. Visitors can also sign up from chat and use the
local IRC network. **Start a server** leads to the self-hosting instructions
and the [local IRC server options](../demo/README.md).

The homepage and chat entrance share [brand.css](brand.css), including the navigation, buttons, typography and stage artwork. The chat client scopes these styles to the entrance so workspace themes stay independent.

The page uses static HTML, CSS, JavaScript, local fonts and
[screenshots with sample conversations](../docs/README.md). Loading it makes
no external requests and starts no IRC session.

## Preview and test

From the repository root, install the [locked dependencies](../AGENTS.md#start-on-another-computer)
and preview the landing page on its own.

```sh
npm run site:preview
```

This static preview only serves the landing assets. To exercise guest chat
and sign-in, run the [public client and server together](../demo/README.md).

After editing the page or shared screenshots, rebuild and run the Chrome
checks for navigation, keyboard access, narrow screens, clipboard fallback
and use without JavaScript.

```sh
npm run site:build
node --test test/site-browser.ts
```

## Serving the page

The [build script](../scripts/build-site.ts) writes the landing page, assets
and licenses to `site/dist/`. The combined build serves the landing page at
`/` and the chat client at `/chat`. When using a reverse proxy, forward
both routes, their assets and the API to the same server. Keep the query
string on `/chat` so direct sign-in links work.
