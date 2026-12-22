<script setup lang="ts">
import { ArrowUp, Hash, MessageCircle, Users } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Theme } from '../../../themes.ts'
import { themeStyle } from '../theme.ts'

const props = defineProps<{ theme: Theme; monospace: boolean; irc: boolean }>()
const style = computed(() => themeStyle(props.theme))
const messages = ref<HTMLElement>()
let observer: ResizeObserver | undefined
// Limit the sample to whole rows, even with large text or a stacked layout.
onMounted(() => {
  const box = messages.value!
  const rows = Array.from(box.children) as HTMLElement[]
  observer = new ResizeObserver(() => {
    const bottom = box.getBoundingClientRect().bottom
    for (const row of rows.slice(1)) {
      row.style.visibility =
        row.getBoundingClientRect().bottom > bottom + 0.5 ? 'hidden' : 'visible'
    }
  })
  observer.observe(box)
  for (const row of rows) observer.observe(row)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div
    class="themed preview"
    aria-label="Chat preview"
    role="img"
    :style="style"
    :class="{ monospace }"
    :data-theme="theme.id"
    :data-layout="theme.layout.messageLayout"
    :data-striped="theme.layout.striped"
    :data-time="theme.layout.showTime"
    :data-own="theme.layout.ownColor"
    :data-irc="theme.layout.ircColors"
  >
    <div class="rail">
      <b><span class="status online"></span> Ghostlight</b>
      <div class="selected"><Hash />radio</div>
      <div><Hash />dev <span class="badge">3</span></div>
      <div><MessageCircle />nova</div>
    </div>
    <div class="sample">
      <div class="top"><Hash /> radio <Users /></div>
      <div ref="messages" class="messages">
        <div>
          <div class="line">
            <time>10:24</time>
            <span class="author nick color-1 truncate">nova</span>
            <div class="body">See you in <span class="link">#dev</span>?</div>
          </div>
        </div>
        <div>
          <div class="line highlight">
            <time>10:24</time>
            <span class="author nick color-2 truncate">luna</span>
            <div class="body" v-if="irc">
              <span class="formatted"
                ><span v-for="i in 16" :key="i" :class="'irc-fg' + (i - 1)">■</span></span
              >
            </div>
            <div v-else class="body">pilot, are you there?</div>
          </div>
        </div>
        <div>
          <div class="line own action">
            <time>10:25</time>
            <span class="author nick color-3 truncate">∗ pilot</span>
            <div class="body">waves</div>
          </div>
        </div>
      </div>
      <div class="entry">Message #radio <ArrowUp /></div>
    </div>
  </div>
</template>

<style scoped>
.preview {
  display: flex;
  container-type: size;
  background: var(--chat-bg);
  border: 1px solid var(--line);
  border-radius: var(--round);
  overflow: hidden;
  min-height: 0;
  font-size: 13px;
  pointer-events: none;
  user-select: none;
}
.rail {
  background: var(--side-bg);
  padding: 8px;
  width: min(26%, var(--sidebar-width) * 0.55);
  border-right: 1px solid var(--line);
  color: var(--subtle);
  flex: none;
}
.rail > *,
.top,
.entry {
  display: flex;
  align-items: center;
  gap: 6px;
}
.rail > * {
  padding: var(--list-padding) 7px;
}
.rail b {
  color: var(--ink);
  font-weight: 600;
  margin-bottom: 6px;
}
.selected {
  color: var(--selected-text);
  background: var(--highlight);
  border-radius: var(--round);
}
.lucide {
  width: 14px;
  height: 14px;
}
.badge {
  margin-left: auto;
  background: var(--badge);
  color: var(--on-badge);
  font: 11px var(--mono);
  border-radius: 10px;
  padding: 1px 5px;
}
.sample {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.top {
  background: var(--header-bg);
  font-weight: 600;
  color: var(--ink);
  padding: 6px 12px;
  border-bottom: 1px solid var(--line);
}
.top .lucide:last-child {
  margin-left: auto;
  color: var(--muted);
}
.messages {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding-block: 3px;
  --time-width: calc(var(--time-size) * 3.5);
}
.messages .line {
  padding-inline: 8px;
  column-gap: 9px;
  line-height: min(calc(var(--line-height) * var(--font-size)), 39cqh);
  padding-block: min(var(--row-padding), 9cqh);
}
.messages .link {
  color: var(--blue);
}
.entry {
  margin: 5px 10px 8px;
  border-radius: var(--round);
  padding: 4px 6px 4px 10px;
  color: var(--muted);
  background: var(--composer);
  font-family: var(--chat-font);
}
.entry .lucide {
  width: 18px;
  height: 18px;
  margin-left: auto;
  background: var(--mint);
  color: var(--mint-dark);
  border-radius: calc(var(--round) * 0.55);
  padding: 2px;
}
.messages time {
  line-height: min(calc(var(--line-height) * var(--font-size)), 39cqh);
}
[data-layout='stacked'] .entry {
  display: none;
}
@container (max-height: 180px) {
  [data-layout='stacked'] .top {
    display: none;
  }
}
@container (max-height: 165px) {
  .rail > div:last-child {
    display: none;
  }
}
@container (max-height: 146px) {
  .entry,
  .top {
    display: none;
  }
}
@media (max-width: 800px) {
  .rail {
    display: none;
  }
}
@media (max-width: 740px) {
  .messages > div:last-child {
    display: none;
  }
  .top {
    display: none;
  }

  .messages {
    padding-block: 0;
  }
}
</style>
