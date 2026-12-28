# Ghostlight website

The landing page at [ghostlight.chat](https://ghostlight.chat/) shares an origin
with the public Ghostlight client. **Join as a guest** opens `/chat`.
**Sign in** opens `/chat?signin=1`. **Sign up** opens `/chat?signup=1`. Visitors
can also sign up from chat and use the local IRC network.
**Install Ghostlight** opens the [personal installation wizard](install.html).

[Guides](guides.html) brings together step-by-step instructions and printable
one-page explainers. The first-run screen links to `/guides.html#first-run`.
Edit [the stories](explainers.ts) to update the list at `/guides.html#explainers`
and the individual `/explainers/<id>.html` pages. Each story links back to its
guide. Keep story and guide IDs stable so existing links still work.
Link to the GitHub reference for deployment configuration and advanced scripting.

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

Open `/install.html` on the preview server to try the install wizard. Under
**Upgrade** (`/install.html#upgrade`), choose a downloaded file or paste its
YAML and select **Check for updates**. The browser checks the file locally.
For guest chat and sign-in alongside the website, use the combined build below.

After editing the page or shared screenshots, rebuild and run the Chrome
checks for navigation, keyboard access, narrow screens, clipboard fallback
and use without JavaScript. Preview each changed explainer in print at 100%
on US Letter and A4. Keep its example and guide link on the same sheet.

```sh
npm run site:build
node --test test/site-browser.ts test/wizard-config.ts
```

## Update the wizard release

`npm run site:build` builds the install wizard from [the Compose generator](wizard-compose.ts)
and the [checked-in release snapshot](wizard-release.json). The Beta 11 tag
contains the Beta 10 snapshot. Refresh it on `main` after publishing and
verifying Beta 11. The wizard runs in the browser and takes no passwords or tokens.

After publishing a release and [verifying anonymous image pulls](../docs/images.md#publish-from-a-fork-or-the-upstream-repository),
set `release` to the full 40-character public release commit SHA. Run this
from a checkout containing that commit and the [snapshot generator](../scripts/wizard-release.ts).
The generator retains previous releases automatically so **Upgrade** can
recognize older files. Keep the current snapshot in place until the command succeeds.

```sh
(
  set -eu
  snapshot=$(mktemp site/wizard-release.XXXXXXXX)
  trap 'rm -f "$snapshot"' EXIT
  node scripts/wizard-release.ts "${release:?Set release to the full public commit SHA}" > "$snapshot"
  mv "$snapshot" site/wizard-release.json
)
```

Review the snapshot diff, update the version references in the installation guides,
rebuild the site and run the [browser checks](#preview-and-test). Test a download
in a fresh directory and check a file from the previous wizard release before
committing the verified snapshot. For the Beta 11 refresh, verify that a Beta 10
file keeps the same storage and proxy settings and that the instructions retire
only the old `lab` container. Updating the public website is a separate
step. Once it’s live, link the guides directly to `https://ghostlight.chat/install.html`
and `/install.html#upgrade` and remove the preview wording.

## Serving the page

The [build script](../scripts/build-site.ts) writes the homepage, explainers, guides, assets
and licenses to `site/dist/`. Normal self-hosted installations leave these
files out. Only the project website needs the `stage-with-site` gateway.
Append `-f demo/website.yaml` after the other Compose files in the
[public server instructions](../demo/README.md), including on subsequent
updates. Keep `demo/managed.yaml` for a managed server. Rebuild the gateway
when changing targets. This ends guest sessions and requires members to
sign in again.

The combined build serves the landing page at `/`, the wizard at `/install.html`, guides at `/guides.html`,
individual explainers under `/explainers/` and the chat client at `/chat`.
The old `/explainers.html` page redirects to `/guides.html#explainers` for
bookmarks and older clients. When using a reverse proxy, forward
these routes, their assets and the API to the same server. Keep the query
string on `/chat` so direct sign-in links work.
