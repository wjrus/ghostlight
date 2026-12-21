import { writeFileSync } from 'node:fs'
import { makeSetup } from '../server/setup.ts'

const [, , url, file] = process.argv
if (!url || !file || process.stdout.isTTY) {
  throw new Error(
    'Specify the application origin and a new private HTML path, and pipe stdout to server/owner.ts.',
  )
}
const { digest, html } = makeSetup(url)
writeFileSync(file, html, { flag: 'wx', mode: 0o600 })
process.stdout.write(digest + '\n')
