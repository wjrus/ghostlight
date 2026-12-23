<script setup lang="ts">
import { ArrowLeft, X } from '@lucide/vue'
import { onBeforeUnmount, ref, useId, watch, watchPostEffect } from 'vue'

const props = defineProps<{
  backTo?: string
  suspended?: boolean
  preview?: boolean
  title: string
  size?: 'large' | 'medium' | 'small' | 'themes' | 'settings'
}>()
const emit = defineEmits<{ close: []; back: [] }>()
const back = ref<HTMLButtonElement>()
const dialog = ref<HTMLDialogElement>()
const heading = useId()

watchPostEffect(() => {
  if (props.suspended) dialog.value?.close()
  else dialog.value?.showModal()
})
watch(
  () => props.backTo,
  () => back.value?.focus(),
  { flush: 'post' },
)
onBeforeUnmount(() => dialog.value?.close())

function outside(event: MouseEvent) {
  if (event.target !== dialog.value) return
  const box = dialog.value.getBoundingClientRect()
  if (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  ) {
    emit('close')
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    :class="[size, { overview: preview }]"
    :aria-labelledby="heading"
    @cancel.prevent="backTo ? emit('back') : emit('close')"
    @click="outside"
  >
    <div class="modal-heading row">
      <button
        v-if="backTo"
        ref="back"
        type="button"
        class="quiet back"
        :aria-label="'Back to ' + backTo"
        :title="'Back to ' + backTo"
        @click="emit('back')"
      >
        <ArrowLeft /><span>{{ backTo }}</span>
      </button>
      <h2 :id="heading" class="grow truncate">{{ title }}</h2>
      <slot name="status" />
      <button type="button" class="icon" aria-label="Close dialog" @click="emit('close')">
        <X />
      </button>
    </div>
    <div class="modal-body">
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  position: fixed;
  padding: 0;
  width: min(540px, calc(100% - 30px));
  max-width: none;
  max-height: calc(100dvh - max(36px, env(safe-area-inset-top) + env(safe-area-inset-bottom)));
  color: var(--text);
  background: var(--panel);
  border: 1px solid var(--edge);
  border-radius: calc(var(--round) * 1.8);
  box-shadow: var(--shadow);
  overflow: hidden;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: #06090fb8;
}
dialog.small {
  width: min(430px, calc(100% - 30px));
}
dialog.large {
  width: min(900px, calc(100% - 30px));
}
dialog.themes {
  width: min(1010px, calc(100% - 36px));
  height: min(780px, calc(100dvh - 36px));
}
dialog.settings {
  width: min(900px, calc(100% - 36px));
  height: min(640px, calc(100dvh - 36px));
}
.settings .modal-body,
.themes .modal-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: hidden;
  padding: 0;
}
.modal-heading {
  flex: none;
  padding: 15px 16px 15px 24px;
  border-bottom: 1px solid var(--line);
}
.back {
  flex: none;
  min-height: 36px;
}
.back span {
  border-inline-end: 1px solid var(--line);
  padding-inline-end: 14px;
}
.modal-body {
  position: relative;
  min-height: 0;
  overflow-wrap: anywhere;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 23px 24px 24px;
}
@media (max-width: 720px) {
  .back span {
    display: none;
  }
  .back {
    min-width: 40px;
    min-height: 44px;
    justify-content: center;
  }
  .modal-heading {
    padding: 11px 12px 11px 18px;
  }
  .modal-body {
    padding: 18px;
  }
  dialog.themes,
  dialog.settings {
    width: 100%;
    height: 100dvh;
    max-height: none;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
    border: none;
    border-radius: 0;
  }
  dialog.large {
    width: calc(100% - 14px);
  }
  h2 {
    font-size: 19px;
  }
}
dialog.themes.overview {
  width: max-content;
  height: auto;
  padding: 0;
  margin: auto auto calc(var(--bottom) + 70px);
  border-radius: var(--round);
}
.overview .modal-heading {
  display: none;
}
.themes.overview .modal-body {
  flex: none;
}
dialog.overview::backdrop {
  background: transparent;
}
</style>
