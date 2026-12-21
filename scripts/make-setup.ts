import { createHash, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { publicOrigin } from '../server/origin.ts'

const [, , url, file] = process.argv
if (!url || !file || process.stdout.isTTY) {
  throw new Error(
    'Specify the application origin and a new private HTML path, and pipe stdout to server/owner.ts.',
  )
}
const { origin } = publicOrigin(url)
const code = randomBytes(32).toString('base64url')
const link = origin + '/#setup=' + code
writeFileSync(
  file,
  `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Set up EPIC Web</title>
<style>
body{background:#10151d;color:#f2f6fb;font:18px/1.65 system-ui;margin:15vh auto;max-width:34em;padding:24px}
a{color:#0a2421;background:#5ae1c8;padding:12px 18px;font-weight:650;text-decoration:none;border-radius:8px}
code{user-select:all;overflow-wrap:anywhere}
</style>
<h1>Set up EPIC Web</h1>
<p>This private link lets you choose the owner password for ${origin}. Keep it private until setup is complete, then delete this file.</p>
<p style="margin:2em 0"><a href="${link}">Choose my password →</a></p>
<details><summary>Show setup code for manual entry</summary><code>${code}</code></details>
</html>`,
  { flag: 'wx', mode: 0o600 },
)
process.stdout.write(createHash('sha256').update(code).digest('hex') + '\n')
