<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{ title: string; value: string }>()
const emit = defineEmits<{ change: [value: string] }>()
const raw = ref(props.value)
const valid = computed(() => /^#?[0-9a-f]{6}$/i.test(raw.value))

watch(
  () => props.value,
  (value) => {
    if (!valid.value || !value.endsWith(raw.value.toLowerCase())) raw.value = value
  },
)

function inputValue(event: Event) {
  raw.value = (event.currentTarget as HTMLInputElement).value
  if (valid.value) emit('change', '#' + raw.value.replace('#', '').toLowerCase())
}
</script>

<template>
  <div class="picker">
    <span class="label">{{ title }}</span>
    <div class="pair" :class="{ invalid: !valid }">
      <input type="color" :value="value" :aria-label="title + ' color'" @input="inputValue" />
      <input
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="#RRGGBB"
        :aria-label="title + ' hex'"
        :aria-invalid="!valid"
        :value="raw"
        maxlength="7"
        pattern="#?[a-fA-F0-9]{6}"
        required
        @input="inputValue"
        @change="raw = value"
        @focus="($event.currentTarget as HTMLInputElement).select()"
      />
    </div>
    <small v-if="!valid" role="alert">Enter six hex digits, for example #123abc.</small>
  </div>
</template>

<style scoped>
.picker {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.label {
  font-size: 13px;
  color: var(--subtle);
}
.pair {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px;
  background: var(--input);
  border: 1px solid var(--control-edge);
  border-radius: var(--round);
}
.pair:focus-within {
  border-color: var(--mint);
}
.pair.invalid {
  border-color: var(--red);
}
input[type='color'] {
  appearance: none;
  width: 32px;
  height: 29px;
  background: none;
  padding: 0;
  border: 0;
  cursor: pointer;
  flex: none;
}
input::-webkit-color-swatch-wrapper {
  padding: 0;
}
input::-webkit-color-swatch {
  border-radius: 4px;
  border: 1px solid #ffffff29;
}
input::-moz-color-swatch {
  border-radius: 4px;
  border: 1px solid #ffffff29;
}
input[type='text'] {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text);
  flex: 1;
  width: 70px;
  font: 13px var(--mono);
  text-transform: uppercase;
}
input[type='text']:focus-visible {
  outline-offset: 1px;
}
@media (max-width: 720px) {
  .pair {
    min-height: 42px;
    gap: 5px;
  }
  input[type='text'] {
    font-size: 16px;
  }
}
</style>
