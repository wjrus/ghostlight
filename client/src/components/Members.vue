<script setup lang="ts">
import { Search, X } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import type { Member } from '../../../contract.ts'
import { fold } from '../chat.ts'
import { colorClass } from '../lounge/helpers.ts'

const props = defineProps<{ members: Member[]; nick: string; mobile: boolean }>()
const emit = defineEmits<{ pick: [nick: string]; close: [] }>()
const filter = ref('')
const limit = ref(200)
const filtered = computed(() => {
  const needle = fold(filter.value.trim())
  return needle
    ? props.members.filter((member) => fold(member.nick).includes(needle))
    : props.members
})
watch(filter, () => {
  limit.value = 200
})
</script>

<template>
  <aside class="members" aria-label="Channel members">
    <header class="row">
      <h2 class="eyebrow grow">Members · {{ members.length }}</h2>
      <button
        v-if="mobile"
        class="icon"
        type="button"
        aria-label="Close members"
        @click="emit('close')"
      >
        <X />
      </button>
    </header>
    <label class="filter">
      <Search />
      <input
        v-model="filter"
        type="search"
        class="control"
        aria-label="Filter members"
        placeholder="Filter"
        autocapitalize="none"
        spellcheck="false"
      />
    </label>
    <div class="list">
      <button
        v-for="member in filtered.slice(0, limit)"
        :key="member.nick"
        type="button"
        class="row member"
        :class="{ away: member.away }"
        :title="member.prefix + member.nick + (member.away ? ' · away' : '')"
        @click="emit('pick', member.nick)"
      >
        <span class="role" :class="{ operator: /[~&@%]/.test(member.prefix) }">{{
          member.prefix
        }}</span>
        <span
          class="grow truncate nick"
          :class="[colorClass(member.nick), { own: fold(member.nick) === fold(nick) }]"
          >{{ member.nick }}</span
        >
        <span v-if="fold(member.nick) === fold(nick)" class="self">you</span>
        <span v-else-if="member.away" class="self">away</span>
      </button>
      <p v-if="!filtered.length" class="small">
        {{ filter ? 'No matching members' : 'No members listed' }}
      </p>
      <button v-if="filtered.length > limit" type="button" class="quiet" @click="limit += 200">
        Show more
      </button>
    </div>
  </aside>
</template>

<style scoped>
.members {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  background: var(--members-bg);
  border-left: 1px solid var(--line-dim);
}
header {
  height: var(--header);
  flex: none;
  padding: 0 12px 0 17px;
  border-bottom: 1px solid var(--line-dim);
}
.filter {
  margin: 15px 13px 9px;
  position: relative;
}
.filter .control {
  padding: 8px 9px 8px 32px;
  font-size: 14px;
  border-color: var(--line);
  background: var(--chat-bg);
}
.filter .lucide {
  width: 15px;
  height: 15px;
  color: var(--muted);
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
}
.list {
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding: 0 9px var(--bottom);
}
.member {
  text-align: left;
  gap: 6px;
  font-size: 14px;
  width: 100%;
  padding: var(--list-padding) 6px;
  border-radius: var(--round);
}
.member:hover {
  background-color: var(--raised);
}
.member:focus-visible {
  outline-offset: -2px;
}
.self {
  color: var(--muted);
  font-size: 12px;
}
.role {
  font: 18.67px/20px var(--mono);
  color: var(--mint);
  min-width: 12px;
  text-align: center;
}
.operator {
  color: var(--gold);
}
.member.away .nick {
  color: var(--muted);
}
.small {
  padding: 7px;
}
@media (max-width: 1050px) {
  .member,
  .list .quiet,
  .filter .control {
    min-height: 42px;
  }
  .member {
    font-size: 15px;
  }
  .filter .control {
    font-size: 16px;
  }
}
</style>
