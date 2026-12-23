import {
  inject,
  onScopeDispose,
  provide,
  reactive,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
} from 'vue'
import { layoutOptions, savedLayouts, type LayoutOptions, type SavedLayout } from './layout.ts'

const optionsKey = 'ghostlight-layout'
const appearance: InjectionKey<LayoutOptions> = Symbol('workspace appearance')

export function useAppearance() {
  return inject(appearance, layoutOptions())
}

export function useLayout(identity?: string) {
  const savedKey = identity ? 'ghostlight-layouts:' + identity : 'ghostlight-layouts'
  const temporary = ref(false)

  function read(key: string): unknown {
    try {
      const data = localStorage.getItem(key)
      if (data && data.length < 16_384) return JSON.parse(data)
    } catch {
      // Blocked browser storage or malformed data. Use defaults.
    }
    return undefined
  }

  function write(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      temporary.value = true
    }
  }

  const options = reactive(layoutOptions(read(optionsKey)))
  const layouts = shallowRef(savedLayouts(read(savedKey)))
  const focus = ref(false)
  provide(appearance, options)
  let timeout: number | undefined
  function flush() {
    if (!timeout) return
    window.clearTimeout(timeout)
    timeout = undefined
    write(optionsKey, options)
  }
  // A drag updates CSS on every move. Store only the final dimensions.
  watch(options, () => {
    window.clearTimeout(timeout)
    timeout = window.setTimeout(flush, 150)
  })
  function replace(next: SavedLayout[]) {
    layouts.value = next
    write(savedKey, next)
  }
  function sync(event: StorageEvent) {
    if (event.key === savedKey || event.key === null) layouts.value = savedLayouts(read(savedKey))
  }
  window.addEventListener('storage', sync)
  window.addEventListener('pagehide', flush)
  onScopeDispose(() => {
    flush()
    window.removeEventListener('storage', sync)
    window.removeEventListener('pagehide', flush)
  })
  return { options, layouts, replace, focus, temporary }
}
