import type { Counts, State } from '../../contract.ts'
import { chatKey } from './chat.ts'
import { applySync } from './roster.ts'
import { applyCounts, eventStream, streamKey, type Frame } from './stream-source.ts'

// Dedicated to one authenticated session and one worker build. Messages
// travel on authorized private ports only. Never broadcast chat on origin-
// wide channels or persist the model or session rendezvous name.
const tabs = new Map<MessagePort, boolean>()
const counts = new Map<string, Counts>()
let state: State | undefined
let paused = false
let close: (() => void) | undefined

function reset() {
  close?.()
  close = undefined
  state = undefined
  paused = false
  counts.clear()
}

function initialize(port: MessagePort) {
  if (!state || paused) return
  state = applyCounts(state, counts)
  port.postMessage({ type: 'state', data: JSON.stringify(state) })
  tabs.set(port, true)
}

function disconnect(type: string) {
  reset()
  for (const port of tabs.keys()) {
    port.postMessage({ type, data: '' })
    port.close()
  }
  tabs.clear()
}

function receive(frame: Frame) {
  try {
    switch (frame.type) {
      case 'logout':
      case 'closed':
        return disconnect(frame.type)
      case 'pause':
        paused = true
        break
      case 'resume':
        if (!state) return disconnect('closed')
        paused = false
        break
      case 'reset':
        state = undefined
        counts.clear()
        return
      case 'state':
        paused = false
        state = JSON.parse(frame.data)
        counts.clear()
        break
      case 'sync':
        if (!state) return disconnect('closed')
        state = applySync(state, JSON.parse(frame.data))
        counts.clear()
        break
      case 'counts': {
        const update: Counts = JSON.parse(frame.data)
        counts.set(chatKey(update), update)
        break
      }
    }
    for (const [port, ready] of tabs) {
      if (!ready && frame.type === 'resume') initialize(port)
      else {
        if (frame.type === 'state') tabs.set(port, true)
        port.postMessage(frame)
      }
    }
  } catch {
    // The browser must obtain a new snapshot if a roster edit failed.
    disconnect('closed')
  }
}

function attach(port: MessagePort) {
  let pending = true
  let left = false
  function leave() {
    left = true
    pending = false
    tabs.delete(port)
    port.close()
    if (!tabs.size) reset()
  }
  port.addEventListener('close', leave, { once: true })
  port.onmessageerror = leave
  port.onmessage = async ({ data }) => {
    if (data === 'leave') return leave()
    if (!pending || typeof data?.key !== 'string') return
    const identity = typeof data.identity === 'string' ? data.identity : undefined
    pending = false
    // A worker can outlive the tab that opened it. Check the current cookie
    // again for every consumer, including after page restoration.
    const owner = data.owner === true
    const key = await streamKey(identity, owner).catch(() => undefined)
    if (left) return
    if (!key || key !== data.key || self.name !== 'ghostlight-' + key) {
      port.postMessage({ type: 'closed', data: '' })
      return leave()
    }
    tabs.set(port, false)
    try {
      close ??= eventStream(receive, key, identity, owner)
    } catch {
      // A browser may expose SharedWorker but not EventSource inside it.
      return disconnect('unsupported')
    }
    initialize(port)
  }
}

self.addEventListener('connect', (event) => {
  const [port] = (event as MessageEvent).ports
  if (port) attach(port)
})
