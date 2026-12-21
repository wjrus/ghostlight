<script setup lang="ts">
import { computed, reactive } from 'vue'
import { filterQuery, parseFilters } from '../inbox.ts'
import Modal from './Modal.vue'
const props = defineProps<{ query: string }>()
const emit = defineEmits<{ close: []; apply: [query: string] }>()
const fields = reactive(parseFilters(props.query))
const value = computed(() => filterQuery(fields))
const issue = computed(() => {
  if (/\s/.test(fields.from + fields.in)) return 'Enter one nickname and one chat without spaces.'
  if (fields.after && fields.before && fields.before <= fields.after)
    return 'Choose an end date later than the start date.'
  if (value.value.length > 256) return 'Shorten this search to 256 characters or fewer.'
  return ''
})
</script>
<template>
  <Modal title="Search filters" @close="emit('close')">
    <form class="stack" @submit.prevent="!issue && emit('apply', value)" autocomplete="off">
      <label class="field"
        ><span>Message contains</span><input v-model="fields.text" maxlength="256" autofocus
      /></label>
      <div class="pair">
        <label class="field"
          ><span>From nickname</span
          ><input
            v-model.trim="fields.from"
            maxlength="30"
            placeholder="bob"
            autocapitalize="none"
            spellcheck="false"
        /></label>
        <label class="field"
          ><span>In chat</span
          ><input
            v-model.trim="fields.in"
            maxlength="100"
            placeholder="#radio"
            autocapitalize="none"
            spellcheck="false"
        /></label>
        <label class="field"
          ><span>On or after</span><input type="date" v-model="fields.after"
        /></label>
        <label class="field"
          ><span>Before</span><input type="date" v-model="fields.before"
        /></label>
      </div>
      <p class="small">Dates start at midnight UTC. The end date is excluded.</p>
      <div class="row toggles">
        <label class="check"><input type="checkbox" v-model="fields.images" />Image links</label
        ><label class="check"><input type="checkbox" v-model="fields.mentions" />Highlights</label>
      </div>
      <p class="alert" role="alert" v-if="issue">{{ issue }}</p>
      <div class="actions">
        <button type="button" class="quiet" @click="emit('apply', '')">Clear search</button
        ><button type="submit" class="button primary" :disabled="!!issue">Apply filters</button>
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.pair input {
  width: 100%;
  min-width: 0;
}
.toggles {
  gap: 14px;
  flex-wrap: wrap;
}
@media (max-width: 420px) {
  .pair {
    gap: 8px;
  }
  .pair input {
    font-size: 14px;
    padding: 8px 4px;
  }
}
</style>
