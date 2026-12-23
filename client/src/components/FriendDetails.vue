<script setup lang="ts">
import type { FriendIdentity } from '../../../contract.ts'
defineProps<{ peer: FriendIdentity }>()
</script>
<template>
  <div class="small">
    <p>Server ID {{ peer.sid }} · {{ peer.linkHost ?? peer.name }}:6900</p>
    <p>Public key fingerprint</p>
    <code>{{ peer.pin }}</code>
  </div>
</template>
<style scoped>
.small {
  overflow-wrap: anywhere;
  margin-bottom: 6px;
}
p + p {
  margin-top: 6px;
}
code {
  user-select: all;
  color: var(--ink);
}
</style>
