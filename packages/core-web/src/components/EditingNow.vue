<script setup lang="ts">
import { computed } from 'vue';
import type { RecordEditor } from '@cde/sdk';
import { useCde } from '../lib/context.ts';

/** "Bob Keller is editing": the other pages that have this record open for editing. `also` when this page does too. */
const props = defineProps<{ editors: RecordEditor[]; also?: boolean }>();
const { user } = useCde();

const text = computed(() => {
  const isMe = (e: RecordEditor) => !!e.user && e.user.id === user.value?.id;
  const people = new Map(props.editors.filter((e) => !isMe(e)).map((e) => [e.user?.id, e.user?.name ?? 'Someone']));
  const names = [...people.values()];
  const editing = props.also ? 'also editing' : 'editing';
  if (!names.length) return props.editors.length ? `You are ${editing} this in another tab` : '';
  return `${new Intl.ListFormat('en').format(names)} ${names.length > 1 ? 'are' : 'is'} ${editing}`;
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
