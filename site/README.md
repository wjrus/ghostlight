# Ghostlight website

The landing page at [ghostlight.chat](https://ghostlight.chat/) shares an origin
with the public Ghostlight client. **Join as a guest** opens `/chat`.
**Sign in** opens `/chat?signin=1`. **Sign up** opens `/chat?signup=1`. Visitors
can also sign up from chat and use the local IRC network.
**Install Ghostlight** leads to the private client instructions.

The [one-page explainers](https://ghostlight.chat/explainers.html) describe
what to expect in each situation. Edit [the stories](explainers.ts) to update
the directory and individual `/explainers/<id>.html` pages. Keep IDs stable.
The first-run screen links to `/explainers.html#first-run`. Each story has a
short example, answers to common questions and a link to the matching guide.

The [task guides](guides.html) live at `/guides.html`. Keep their fragment IDs
stable so links from the homepage and private client open the right steps.
They cover public chat, private workspaces and hosting. Link to the GitHub
reference for deployment configuration and advanced scripting.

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

This static preview serves the homepage, explainers, guides and assets. To exercise guest chat
and sign-in alongside the website, use the combined build below.

After editing the page or shared screenshots, rebuild and run the Chrome
checks for navigation, keyboard access, narrow screens, clipboard fallback
and use without JavaScript. Preview each changed explainer in print at 100%
on US Letter and A4. Keep its example and guide link on the same sheet.

```sh
npm run site:build
node --test test/site-browser.ts
```

## Serving the page

The [build script](../scripts/build-site.ts) writes the homepage, explainers, guides, assets
and licenses to `site/dist/`. Normal self-hosted installations leave these
files out. Only the project website needs the `stage-with-site` gateway.
Append `-f demo/website.yaml` after the other Compose files in the
[public server instructions](../demo/README.md), including on subsequent
updates. Keep `demo/managed.yaml` for a managed server. Rebuild the gateway
when changing targets. This ends guest sessions and requires members to
sign in again.

The combined build serves the landing page at `/`, the explainer directory
at `/explainers.html`, individual pages under `/explainers/`, guides at
`/guides.html` and the chat client at `/chat`. When using a reverse proxy, forward
these routes, their assets and the API to the same server. Keep the query
string on `/chat` so direct sign-in links work.
