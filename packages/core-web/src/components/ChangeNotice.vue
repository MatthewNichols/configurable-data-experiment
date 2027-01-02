<script setup lang="ts">
import { computed } from 'vue';
import Message from 'primevue/message';
import type { ChangeEvent, RegistryEntity } from '@cde/sdk';

/** Baseline notice of other people's changes: one line per person, e.g. "Bob changed Colour, Year". */
const props = defineProps<{ entity: RegistryEntity; events: ChangeEvent[]; dismissible?: boolean }>();
defineEmits<{ dismiss: [] }>();

const lines = computed(() => {
  const byUser = new Map<string, { name: string; fields: Set<string>; deleted: boolean }>();
  for (const e of props.events) {
    const key = e.user?.id ?? '';
    if (!byUser.has(key)) byUser.set(key, { name: e.user?.name ?? 'Someone', fields: new Set(), deleted: false });
    const line = byUser.get(key)!;
    if (e.op === 'delete') line.deleted = true;
    for (const k of Object.keys(e.changes)) line.fields.add(props.entity.fields.find((f) => f.key === k)?.label ?? k);
  }
  return [...byUser.values()].map((l) =>
    l.deleted ? `${l.name} deleted this ${props.entity.label.toLowerCase()}` : `${l.name} changed ${[...l.fields].join(', ')}`,
  );
});
</script>

<template>
  <Transition name="fade">
    <div v-if="lines.length" style="margin-bottom: 1rem">
      <Message severity="info" :closable="dismissible" data-testid="change-notice" @close="$emit('dismiss')">
        <div v-for="l in lines" :key="l">{{ l }}</div>
      </Message>
    </div>
  </Transition>
</template>
