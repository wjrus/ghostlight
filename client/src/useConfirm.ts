import {
  inject,
  nextTick,
  onScopeDispose,
  provide,
  shallowRef,
  type InjectionKey,
  type ShallowRef,
} from 'vue'

interface Question {
  title: string
  message: string
  action: string
  danger?: boolean
}
interface Confirmation extends Question {
  answer: (accepted: boolean) => void
}

const context: InjectionKey<ShallowRef<Confirmation | undefined>> = Symbol('confirmation')

export function provideConfirm() {
  const confirmation = shallowRef<Confirmation>()
  provide(context, confirmation)
  return { confirmation, ask: useConfirm(confirmation) }
}

// A single top-level dialog keeps the calling dialog mounted and inert. Never
// queue actions or let one caller approve a request from another component.
export function useConfirm(host = inject(context)!) {
  let current: Confirmation | undefined
  let disposed = false

  async function ask(question: Question) {
    if (disposed || current || host.value) return false
    return new Promise<boolean>((resolve) => {
      const request: Confirmation = {
        ...question,
        answer(accepted) {
          if (host.value !== request) return
          host.value = undefined
          // Let <dialog> close and restore focus before the next action or question.
          void nextTick(() => {
            const valid = current === request
            if (valid) current = undefined
            resolve(accepted && valid)
          })
        },
      }
      current = request
      host.value = request
    })
  }

  ask.cancel = () => {
    current?.answer(false)
    current = undefined
  }
  onScopeDispose(() => {
    disposed = true
    ask.cancel()
  })
  return ask
}
