# Ghostlight website

[ghostlight.chat](https://ghostlight.chat/) is a standalone static site. It shares the app’s artwork and fonts and uses [screenshots with sample conversations](../docs/README.md). It has no application server, owner account, analytics or external asset requests.

From the repository root, install the [locked dependencies](../AGENTS.md#start-on-another-computer) and run the preview.

```sh
npm run site:preview
```

Rebuild after editing the HTML, CSS or JavaScript in this directory. The [build script](../scripts/build-site.ts) copies the selected assets and their licenses. To check the site in Chrome, including keyboard navigation, narrow screens, clipboard fallback and use without JavaScript, run the following.

```sh
npm run site:build
node --test test/site-browser.ts
```

Serve the contents of a fresh `site/dist/` at the root of a dedicated HTTPS origin. Leave directory listing disabled. The page needs only local images, scripts, styles and fonts. Keep the IRC client on its own origin. The application deployment script does not publish the website.
