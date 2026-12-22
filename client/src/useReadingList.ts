import { computed, onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import type { Message, ReadingList } from '../../contract.ts'
import { errorText, get, post } from './api.ts'

export function useReadingList() {
  const list = shallowRef<ReadingList>({ bookmarks: [], reminders: [], handled: [] })
  const bookmarks = computed(() => new Set(list.value.bookmarks))
  const reminders = computed(() => new Set(list.value.reminders.map((item) => item.id)))
  const problem = ref('')
  const now = ref(Date.now())
  const due = computed(() => list.value.reminders.find((item) => item.due <= now.value))
  let timer: number
  let generation = 0
  async function refresh() {
    const request = ++generation
    try {
      const value = await get('reading')
      if (request === generation) list.value = value
    } catch (error) {
      if (request === generation) problem.value = errorText(error)
    }
    now.value = Date.now()
  }
  async function change(
    id: number,
    patch: { bookmark: boolean } | { due: number } | { handled: boolean },
  ) {
    const request = ++generation
    problem.value = ''
    try {
      const value = await post('reading', { id, ...patch })
      if (request === generation) list.value = value
      return true
    } catch (error) {
      problem.value = errorText(error)
      return false
    }
  }
  function bookmark(message: Message) {
    return change(message.id, { bookmark: !bookmarks.value.has(message.id) })
  }
  onMounted(() => {
    void refresh()
    timer = window.setInterval(() => {
      now.value = Date.now()
    }, 15000)
    window.addEventListener('focus', refresh)
    window.addEventListener('ghostlight-reading', refresh)
  })
  onBeforeUnmount(() => {
    generation++
    clearInterval(timer)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('ghostlight-reading', refresh)
  })
  return { list, bookmarks, reminders, due, bookmark, problem, change, refresh }
}
