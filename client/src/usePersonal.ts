import {
  computed,
  onBeforeUnmount,
  onMounted,
  provide,
  inject,
  ref,
  shallowRef,
  type InjectionKey,
} from 'vue'
import type { Personal, PrivateNote } from '../../contract.ts'
import { chatKey, type Address } from './chat.ts'
import { get, post, errorText } from './api.ts'

export type NoteRef = Pick<PrivateNote, 'kind' | 'target' | 'networkId' | 'messageId'>
const token: InjectionKey<ReturnType<typeof providePersonal>> = Symbol('personal')
export function usePersonal() {
  return inject(token)!
}
export function providePersonal() {
  const items = shallowRef<Personal>({ notes: [], snoozes: [] })
  const problem = ref('')
  const now = ref(Date.now())
  let timer: number
  let generation = 0
  function accept(value: Personal) {
    items.value = value
    problem.value = ''
    now.value = Date.now()
    clearTimeout(timer)
    const next = Math.min(...value.snoozes.map((s) => s.until).filter((t) => t > now.value))
    if (Number.isFinite(next))
      timer = window.setTimeout(() => accept(items.value), Math.min(next - now.value + 1, 86400000))
  }
  async function refresh() {
    const current = ++generation
    try {
      const value = await get('personal')
      if (current === generation) accept(value)
    } catch (error) {
      if (current === generation) problem.value = errorText(error)
    }
  }
  async function change(body: Record<string, unknown>) {
    const current = ++generation
    try {
      const value = await post('personal', body)
      if (current === generation) accept(value)
    } catch (error) {
      void refresh()
      throw error
    }
  }
  onMounted(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('ghostlight-reading', refresh)
  })
  onBeforeUnmount(() => {
    generation++
    clearTimeout(timer)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('ghostlight-reading', refresh)
  })
  const muted = computed(
    () =>
      new Map(
        items.value.snoozes.filter((s) => s.until > now.value).map((s) => [chatKey(s), s.until]),
      ),
  )
  function until(address: Address) {
    return muted.value.get(chatKey(address))
  }
  function find(item: NoteRef) {
    return items.value.notes.find(
      (n) => n.kind === item.kind && n.messageId === item.messageId && chatKey(n) === chatKey(item),
    )
  }
  const source = { items, problem, refresh, change, until, find }
  provide(token, source)
  return source
}
