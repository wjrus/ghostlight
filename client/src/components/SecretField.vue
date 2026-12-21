<script setup lang="ts">
import { Eye, EyeOff } from '@lucide/vue'
import { ref, useId } from 'vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string }>()
const value = defineModel<string>({ required: true })
const revealed = ref(false)
const id = useId()
</script>

<template>
  <div class="field secret-field">
    <label :for="id" class="label">{{ label }}</label>
    <div>
      <input
        :id="id"
        v-model="value"
        :type="revealed ? 'text' : 'password'"
        autocapitalize="none"
        :spellcheck="false"
        v-bind="$attrs"
      />
      <button
        type="button"
        class="icon"
        :aria-label="(revealed ? 'Hide ' : 'Show ') + label.toLowerCase()"
        :aria-pressed="revealed"
        @click="revealed = !revealed"
      >
        <EyeOff v-if="revealed" />
        <Eye v-else />
      </button>
    </div>
    <slot></slot>
  </div>
</template>

<style scoped>
.secret-field > div {
  position: relative;
}
.secret-field input:not([type='checkbox']) {
  padding-right: 47px;
}
.secret-field button {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
}
</style>
