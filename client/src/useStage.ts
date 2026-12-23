import { computed, inject, provide, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { MemberFeatures, Session } from '../../contract.ts'
import { isShareId } from './uploads.ts'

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

// Older gateways and guest sessions never advertise script access.
export function canUseScripts(stage: Session['stage']) {
  return !stage || (!!stage.account && stage.scripts === true)
}

export function canUse(stage: Session['stage'], feature: keyof MemberFeatures) {
  if (!stage) return true
  if (!stage.account || stage.features?.[feature] !== true) return false
  return (feature !== 'uploads' && feature !== 'pastes') || isShareId(stage.shareId)
}
