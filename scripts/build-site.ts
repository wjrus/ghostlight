import { copyFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The public site shares the client's artwork, fonts and documentation
// captures. Keep the app (including its worker and manifest) out of it.
const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'site/dist')
mkdirSync(output, { recursive: true })
function copy(source: string, name = basename(source)) {
  copyFileSync(join(root, source), join(output, name))
}

for (const file of ['index.html', 'guides.html', 'site.css', 'brand.css', 'guides.css', 'site.js'])
  copy('site/' + file)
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
