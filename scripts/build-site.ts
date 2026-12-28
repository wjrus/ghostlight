import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sections } from '../site/explainers.ts'

// The public site shares the client's artwork, fonts and documentation
// captures. Keep the app (including its worker and manifest) out of it.
const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'site/dist')
mkdirSync(output, { recursive: true })
function copy(source: string, name = basename(source)) {
  copyFileSync(join(root, source), join(output, name))
}

for (const file of [
  'index.html',
  'site.css',
  'brand.css',
  'guides.css',
  'explainers.css',
  'site.js',
  'install.html',
  'install.css',
  'install.js',
])
  copy('site/' + file)

// Serve the tested renderer and its published release snapshot together.
// No registry requests or host environment values enter the browser build.
const { previous = [], ...release } = JSON.parse(
  readFileSync(join(root, 'site/wizard-release.json'), 'utf8'),
)
const wizard = stripTypeScriptTypes(readFileSync(join(root, 'site/wizard-compose.ts'), 'utf8'))
writeFileSync(
  join(output, 'wizard.js'),
  `${wizard}
export const release = ${JSON.stringify(release)}
export const previous = ${JSON.stringify(previous)}
`,
)
for (const file of ['chat.png', 'mobile.png', 'inbox.png', 'scripts.png', 'statistics.png'])
  copy('docs/' + file)
for (const file of [
  'ghostlight.svg',
  'ghostlight-192.png',
  'stage.webp',
  'ghostlight-license.txt',
  'plex-license.txt',
])
  copy('client/public/' + file)

const fonts = 'client/node_modules/'
copy(
  fonts + '@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2',
  'plex-sans.woff2',
)
copy(
  fonts + '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
  'plex-mono.woff2',
)

// Generate independent, linkable pages. No client JavaScript, account or
// request to an IRC service is needed to read or print an explainer.
function escape(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function documentPage(path: string, title: string, description: string, main: string) {
  writeFileSync(
    join(output, path),
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} | Ghostlight</title>
  <meta name="description" content="${escape(description)}">
  <meta name="theme-color" content="#0e0f17">
  <meta name="referrer" content="no-referrer">
  <link rel="canonical" href="https://ghostlight.chat/${path}">
  <link rel="icon" href="/ghostlight.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/site.css">
  <link rel="stylesheet" href="/brand.css">
  <link rel="stylesheet" href="/explainers.css">
</head>
<body>
  <a href="#main" class="skip">Skip to content</a>
  <header class="wrap">
    <a class="brand" href="/"><img src="/ghostlight.svg" width="44" height="44" alt="">Ghostlight</a>
    <nav aria-label="Main">
      <a href="/#tour">Tour</a>
      <a href="/guides.html">Guides</a>
      <a class="sign-in" href="/chat?signin=1">Sign in</a>
    </nav>
  </header>
  <main class="wrap" id="main">${main}</main>
  <footer class="wrap">
    <nav aria-label="More resources">
      <a href="/">Ghostlight home</a>
      <a href="/guides.html">Guides</a>
      <a href="https://github.com/wjrus/ghostlight/blob/main/docs/README.md">Technical reference</a>
    </nav>
  </footer>
</body>
</html>\n`,
  )
}

mkdirSync(join(output, 'explainers'), { recursive: true })
const collection: string[] = []
let number = 0
for (const section of sections) {
  const entries: string[] = []
  for (const story of section.stories) {
    const { id, guide, title, intro, example, questions } = story
    const path = 'explainers/' + id + '.html'
    const sheet = String(++number).padStart(2, '0')
    entries.push(`<li><a href="/${path}">${escape(title)}</a></li>`)
    documentPage(
      path,
      title,
      intro,
      `
    <article class="story">
      <p class="eyebrow">Explainer ${sheet} · ${escape(section.name)}</p>
      <h1>${escape(title)}</h1>
      <p class="lead">${escape(intro)}</p>
      <dl aria-label="Example">
        ${example.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('\n')}
      </dl>
      ${questions.map(([question, answer]) => `<section><h2>${escape(question)}</h2><p>${escape(answer)}</p></section>`).join('\n')}
      <div class="follow">
        <a class="cta primary" href="/guides.html#${guide}">Open the step-by-step guide</a>
        <a href="/guides.html#explainers">All explainers</a>
        <span class="print-address">ghostlight.chat/guides.html#${guide}</span>
      </div>
    </article>`,
    )
  }
  collection.push(
    `<section><h2>${escape(section.name)}</h2><ul>${entries.join('\n')}</ul></section>`,
  )
}

const guides = readFileSync(join(root, 'site/guides.html'), 'utf8')
writeFileSync(
  join(output, 'guides.html'),
  guides.replace('<!-- explainer directory -->', () => collection.join('\n')),
)

// Older clients and bookmarks still use the original directory URL.
writeFileSync(
  join(output, 'explainers.html'),
  `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=/guides.html#explainers">
<link rel="canonical" href="https://ghostlight.chat/guides.html">
<title>Ghostlight guides</title>
<a href="/guides.html#explainers">Browse the guides and one-page explainers</a>
</html>\n`,
)
