// Geometry hints are scoped to this tab and never contain message text, URLs,
// thumbnails or user names. Network-wide message IDs identify each preview.
const key = 'ghostlight.preview-sizes'
const limit = 512
const previewId = /^\d{1,16}\.\d{1,6}$/
interface Size {
  width: number
  height: number
}
const sizes = new Map<string, Size>()
const misses = new Map<string, number>()
let dirty = false
let loaded = false

function valid(side: unknown): side is number {
  return typeof side === 'number' && side > 0 && side <= 32768 && Number.isInteger(side)
}

// A virtualized row can remount several times while the proxy still has
// a cached miss. Avoid inserting and removing its placeholder each time.
// Keep these hints in memory only and never store the resource itself.
export function recordMiss(id: string) {
  if (!previewId.test(id)) return
  misses.delete(id)
  misses.set(id, Date.now() + 30_000)
  if (misses.size > limit) misses.delete(misses.keys().next().value!)
}

export function recentMiss(id: string) {
  return (misses.get(id) ?? 0) > Date.now()
}

export function recordSize(id: string, width: number, height: number) {
  if (!previewId.test(id) || !valid(width) || !valid(height)) return
  misses.delete(id)
  const prior = sizes.get(id)
  if (prior?.width === width && prior.height === height) return
  sizes.delete(id)
  sizes.set(id, { width, height })
  if (sizes.size > limit) sizes.delete(sizes.keys().next().value!)
  dirty = true
}

export function mediaSize(id: string) {
  if (!loaded) {
    loaded = true
    try {
      const raw = sessionStorage.getItem(key)
      const hints: unknown = raw && raw.length <= 32768 ? JSON.parse(raw) : []
      if (Array.isArray(hints)) {
        for (const hint of hints.slice(-limit)) {
          if (Array.isArray(hint) && typeof hint[0] === 'string')
            recordSize(hint[0], hint[1], hint[2])
        }
      }
      dirty = false
    } catch {
      // A thumbnail can always be measured again when it arrives.
    }
  }
  return sizes.get(id)
}

// Flush on the same lifecycle as the reading marker, not on every image load.
export function saveMediaSizes() {
  if (!dirty) return
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify(Array.from(sizes, ([id, size]) => [id, size.width, size.height])),
    )
    dirty = false
  } catch {
    // Reuse dimensions in memory even when tab storage is unavailable.
  }
}

export function clearMediaSizes() {
  sizes.clear()
  misses.clear()
  dirty = false
  loaded = false
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Storage can be disabled.
  }
}
