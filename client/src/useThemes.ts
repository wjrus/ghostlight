import {
  computed,
  inject,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue'
import type { State } from '../../contract.ts'
import { defaultLibrary, parseLibrary, type Theme, type ThemeLibrary } from '../../themes.ts'
import { ApiError, errorText, get, post } from './api.ts'
import { resolveTheme, themeStyle } from './theme.ts'
import { messageColors } from './message-colors.ts'
import type { Fragment } from './lounge/parseStyle.ts'

const currentTheme: InjectionKey<Ref<Theme>> = Symbol('currentTheme')

export function useMessageColors() {
  const theme = inject(currentTheme)!
  return (part: Fragment) => messageColors(theme.value, part)
}

export function useThemes(state: Ref<State | undefined>, connected: Ref<boolean>) {
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  const dark = ref(system.matches)
  const safe = ref(new URL(location.href).searchParams.get('theme') === 'safe')
  const library = shallowRef<ThemeLibrary>()
  const preview = shallowRef<Theme>()
  const loading = ref(false)
  const problem = ref('')
  const applied = computed(
    () =>
      preview.value ??
      resolveTheme(safe.value || !library.value ? defaultLibrary : library.value, dark.value),
  )
  provide(currentTheme, applied)
  const style = computed(() => themeStyle(applied.value))
  let pending: AbortController | undefined

  function setSystem() {
    dark.value = system.matches
  }
  system.addEventListener('change', setSystem)
  onBeforeUnmount(() => {
    pending?.abort()
    system.removeEventListener('change', setSystem)
  })

  function accept(data: unknown) {
    const result = parseLibrary(data)
    // SSE can reach this tab before its own POST returns.
    if (!library.value || result.revision > library.value.revision) library.value = result
    return result
  }

  async function refresh() {
    pending?.abort()
    const request = new AbortController()
    pending = request
    problem.value = ''
    loading.value = true
    try {
      const data = await get(
        'themes',
        undefined,
        AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
      )
      if (!request.signal.aborted) accept(data)
    } catch (error) {
      if (!request.signal.aborted) problem.value = errorText(error)
    } finally {
      if (!request.signal.aborted) loading.value = false
    }
  }

  watch(
    [() => state.value?.themeRevision, connected],
    ([revision, online]) => {
      if (revision === undefined || !online) return
      if (!library.value || library.value.revision < revision) void refresh()
    },
    { immediate: true },
  )

  async function save(value: ThemeLibrary) {
    try {
      const saved = accept(await post('themes', parseLibrary(value)))
      if (saved.revision !== library.value?.revision) {
        throw new ApiError(409, 'Themes changed again. Review the latest version before saving.')
      }
      if (safe.value) {
        const url = new URL(location.href)
        url.searchParams.delete('theme')
        history.replaceState(history.state, '', url)
        safe.value = false
      }
      problem.value = ''
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) void refresh()
      throw error
    }
  }

  return { applied, style, dark, library, preview, loading, problem, safe, refresh, save }
}
