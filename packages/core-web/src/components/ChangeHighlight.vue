<script setup lang="ts">
import { computed } from 'vue';
import { sameValue, setFieldValue, type ChangeEvent, type EntityRecord, type RegistryEntity, type RegistryField } from '@cde/sdk';
import FieldDisplay from './FieldDisplay.vue';

/**
 * Wraps one field on a page. Once someone else changes it, the field flashes, then stays tinted with
 * their name and the value it had when the page was opened, until `events` is cleared.
 */
const props = defineProps<{ entity: RegistryEntity; field: RegistryField; record: EntityRecord; events: ChangeEvent[] }>();

const change = computed(() => {
  const mine = props.events.filter((e) => props.field.key in e.changes);
  if (!mine.length) return undefined;
  const last = mine[mine.length - 1];
  const from = mine[0].changes[props.field.key].from;
  // changed and then put back: nothing differs from what this person has already seen
  if (sameValue(from, last.changes[props.field.key].to)) return undefined;
  const before = JSON.parse(JSON.stringify(props.record)) as EntityRecord;
  setFieldValue(before, props.field, from);
  return { name: last.user?.name ?? 'Someone', before, count: mine.length };
});
</script>

<template>
  <!-- the key restarts the flash when the same field changes again -->
  <div :key="change?.count ?? 0" :class="{ changed: change }">
    <slot />
    <div v-if="change" class="who" :data-testid="`changed-${field.key}`">
      {{ change.name }} changed this, was <FieldDisplay :entity="entity" :field="field" :record="change.before" />
    </div>
  </div>
</template>

<style scoped>
/* the shadow pads the tint outwards, so nothing on the page moves sideways */
.changed {
  background: var(--p-yellow-50);
  border-radius: 4px;
  box-shadow: 0 0 0 0.4rem var(--p-yellow-50);
  animation: flash 1.5s ease-out;
}
.who { margin-top: 0.2rem; font-size: 0.8rem; color: var(--p-text-muted-color); }
@keyframes flash {
  from { background: var(--p-yellow-300); box-shadow: 0 0 0 0.4rem var(--p-yellow-300); }
}
@media (prefers-reduced-motion: reduce) {
  .changed { animation: none; }
}
</style>
