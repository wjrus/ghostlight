import { computed, inject, provide, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { Session } from '../../contract.ts'

const context: InjectionKey<ComputedRef<Session['stage']>> = Symbol('hosted IRC session')

export function provideStage(session: Ref<Session | undefined>) {
  provide(
    context,
    computed(() => session.value?.stage),
  )
}

export function useStage() {
  return inject(context)!
}
