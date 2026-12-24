import { Worker } from 'node:worker_threads'
import type { History } from '../contract.ts'
import type { Database } from './database.ts'
import { HistoryQuery } from './history-query.ts'
import { check, HttpError } from './validation.ts'

interface Reply {
  id: number
  result: History
  status?: number
  error?: string
}

export class HistoryReader {
  readonly #path: string | null
  readonly #local?: HistoryQuery
  readonly #pending = new Map<number, PromiseWithResolvers<History>>()
  #worker?: Worker
  #next = 0
  #stopped = false

  constructor(database: Database) {
    this.#path = database.db.location()
    // A private :memory: database cannot be reopened by another connection.
    if (!this.#path) this.#local = new HistoryQuery(database.db)
  }

  #start() {
    const worker = new Worker(new URL('./history-worker.ts', import.meta.url), {
      workerData: this.#path,
      execArgv: [],
    })
    worker.on('message', ({ id, result, status, error }: Reply) => {
      const pending = this.#pending.get(id)
      this.#pending.delete(id)
      if (status && error) pending?.reject(new HttpError(status, error))
      else pending?.resolve(result)
    })
    const fail = () => {
      if (this.#worker !== worker) return
      this.#worker = undefined
      for (const pending of this.#pending.values())
        pending.reject(new HttpError(503, 'History unavailable.'))
      this.#pending.clear()
    }
    worker.on('error', fail)
    worker.on('exit', fail)
    this.#worker = worker
    return worker
  }

  async read(path: string, params: URLSearchParams): Promise<History> {
    check(!this.#stopped, 'History unavailable.', 503)
    if (this.#local) return this.#local.read(path, params)
    check(this.#pending.size < 32, 'History is busy. Try again shortly.', 503)
    const worker = this.#worker ?? this.#start()
    const id = ++this.#next
    const pending = Promise.withResolvers<History>()
    worker.postMessage({ id, path, params: params.toString() })
    this.#pending.set(id, pending)
    return pending.promise
  }

  async stop() {
    this.#stopped = true
    await this.#worker?.terminate()
  }

  discardPending() {
    // Worker request IDs keep increasing, so late replies cannot satisfy
    // a new read of the restored workspace.
    for (const pending of this.#pending.values())
      pending.reject(new HttpError(409, 'History changed. Try again.'))
    this.#pending.clear()
  }
}
