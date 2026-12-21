import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { HistoryQuery } from './history-query.ts'
import { HttpError } from './validation.ts'

const db = new DatabaseSync(workerData, { readOnly: true, timeout: 2000 })
db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
const history = new HistoryQuery(db)
const port = parentPort!

port.on('message', ({ id, path, params }) => {
  try {
    port.postMessage({ id, result: history.read(path, new URLSearchParams(params)) })
  } catch (error) {
    const failure = error instanceof HttpError ? error : new HttpError(503, 'History unavailable.')
    port.postMessage({ id, status: failure.status, error: failure.message })
  }
})

// Interleave indexing with reads and pick up new messages in batches.
function warm() {
  if (history.warm()) setImmediate(warm)
  else setTimeout(warm, 30000).unref()
}
warm()
