<script setup lang="ts">
import { computed } from 'vue';
import type { RecordEditor } from '@cde/sdk';
import { useCde } from '../lib/context.ts';

/** "Bob Keller is also editing": the other pages that have this record open for editing. */
const props = defineProps<{ editors: RecordEditor[] }>();
const { user } = useCde();

const text = computed(() => {
  const isMe = (e: RecordEditor) => !!e.user && e.user.id === user.value?.id;
  const people = new Map(props.editors.filter((e) => !isMe(e)).map((e) => [e.user?.id, e.user?.name ?? 'Someone']));
  const names = [...people.values()];
  if (!names.length) return props.editors.length ? 'You are also editing this in another tab' : '';
  return `${new Intl.ListFormat('en').format(names)} ${names.length > 1 ? 'are' : 'is'} also editing`;
});
</script>

<template>
  <!-- the wrapper always exists, so screen readers announce people arriving -->
  <div role="status">
    <span v-if="text" class="pill" data-testid="editing-now"><i class="pi pi-pencil" /> {{ text }}</span>
  </div>
</template>

<style scoped>
.pill { display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.35rem 0.8rem; border-radius: 999px; background: var(--p-orange-100); color: var(--p-orange-900); font-size: 0.9rem; font-weight: 600; }
</style>
