import { onBeforeUnmount, onMounted, reactive, watch, type Ref } from 'vue'
import type { WatchChange, WatchList } from '../../contract.ts'
import { errorText, get, post } from './api.ts'
import { watchId } from './watch-ui.ts'
import { canUse, useStage } from './useStage.ts'
export type { WatchView } from './watch-ui.ts'

export function useWatches(revision: Ref<number>) {
  const hosted = useStage()
  let closed = false
  let timer: number | undefined
  let dirty = false
  let request: AbortController | undefined
  const state = reactive({
    revision,
    data: { watches: [], alerts: [], searches: [] } as WatchList,
    problem: '',
    loading: true,
    saving: false,
    pending: undefined as number | undefined,
    refresh,
    change,
  })
  function apply(next: WatchList) {
    if (
      !Array.isArray(next.watches) ||
      !Array.isArray(next.alerts) ||
      !Array.isArray(next.searches)
    )
      throw Error('Invalid watch list')
    state.data = next
    state.problem = ''
  }

  function schedule() {
    if (closed) return
    if (request || state.saving) {
      dirty = true
      return
    }
    timer ??= window.setTimeout(() => void refresh(), 250)
  }
  async function refresh() {
    clearTimeout(timer)
    timer = undefined
    if (closed) return
    if (request || state.saving) {
      dirty = true
      return
    }
    dirty = false
    const task = (request = new AbortController())
    try {
      const next = await get(
        'watches',
        undefined,
        AbortSignal.any([task.signal, AbortSignal.timeout(15000)]),
      )
      if (task === request) apply(next)
    } catch (error) {
      if (task === request) state.problem = errorText(error)
    } finally {
      if (task === request) {
        request = undefined
        state.loading = false
        if (dirty) schedule()
      }
    }
  }
  async function change(update: WatchChange): Promise<WatchList | undefined> {
    if (closed || state.saving) return
    request?.abort()
    request = undefined
    state.saving = true
    state.problem = ''
    try {
      const next = await post('watches', update)
      if (closed) return
      apply(next)
      return next
    } catch (error) {
      if (!closed) state.problem = errorText(error)
      return
    } finally {
      state.saving = false
      state.loading = false
      if (dirty) schedule()
    }
  }
  function fromFragment() {
    const id = watchId(Number(location.hash.match(/^#watch=(\d+)$/)?.[1]))
    if (id && canUse(hosted.value, 'push')) {
      history.replaceState(history.state, '', location.pathname + location.search)
      state.pending = id
    }
  }
  function notified(event: MessageEvent) {
    if (
      event.origin !== location.origin ||
      event.data?.type !== 'ghostlight-watch' ||
      !canUse(hosted.value, 'push') ||
      !!event.data.member !== !!hosted.value
    )
      return
    const id = watchId(event.data.id)
    if (id) {
      state.pending = id
      void refresh()
    }
  }
  watch(
    revision,
    (value) => {
      if (value) void refresh()
    },
    { immediate: true },
  )
  onMounted(() => {
    fromFragment()
    window.addEventListener('hashchange', fromFragment)
    navigator.serviceWorker?.addEventListener('message', notified)
    window.addEventListener('ghostlight-watches', schedule)
    window.addEventListener('focus', schedule)
  })
  onBeforeUnmount(() => {
    closed = true
    request?.abort()
    request = undefined
    clearTimeout(timer)
    window.removeEventListener('hashchange', fromFragment)
    navigator.serviceWorker?.removeEventListener('message', notified)
    window.removeEventListener('ghostlight-watches', schedule)
    window.removeEventListener('focus', schedule)
  })
  return state
}
export type WatchSource = ReturnType<typeof useWatches>
