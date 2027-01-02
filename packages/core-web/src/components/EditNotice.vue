<script setup lang="ts">
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import Message from 'primevue/message';
import { getFieldValue, sameValue, type ChangeEvent, type EntityRecord, type RegistryEntity, type RegistryField } from '@cde/sdk';
import FieldDisplay from './FieldDisplay.vue';
import { withValue } from '../lib/fields.ts';

/**
 * Other people's changes while a record is being edited: one line per field with its new value, and
 * a button to put that value in the form. `form` is the record as it stands in the form.
 */
const props = defineProps<{ entity: RegistryEntity; events: ChangeEvent[]; form: Partial<EntityRecord> }>();
defineEmits<{ use: [key: string, value: unknown] }>();

/** by field, the change that was dismissed: a later change to the same field shows again */
const dismissed = ref(new Map<string, ChangeEvent>());

const nameOf = (e: ChangeEvent) => e.user?.name ?? 'Someone';
const deletedBy = computed(() => props.events.filter((e) => e.op === 'delete').map(nameOf)[0]);
const rows = computed(() => {
  const latest = new Map<string, { field: RegistryField; name: string; value: unknown; event: ChangeEvent }>();
  for (const e of props.events) {
    for (const [key, { to }] of Object.entries(e.changes)) {
      const field = props.entity.fields.find((f) => f.key === key);
      if (field) latest.set(key, { field, name: nameOf(e), value: to, event: e });
    }
  }
  return [...latest.values()].filter((r) => dismissed.value.get(r.field.key) !== r.event).map((r) => ({
    ...r,
    shown: withValue(props.form, r.field, r.value),
    inForm: sameValue(getFieldValue(props.form, r.field), r.value),
  }));
});
</script>

<template>
  <Message v-if="deletedBy || rows.length" severity="info" data-testid="change-notice" style="margin-bottom: 1rem">
    <div v-if="deletedBy">{{ deletedBy }} deleted this {{ entity.label.toLowerCase() }}</div>
    <template v-else>
      <div v-for="r in rows" :key="r.field.key" class="row" :data-testid="`notice-${r.field.key}`">
        <span class="text">
          {{ r.name }} changed {{ r.field.label }} to <strong><FieldDisplay :entity="entity" :field="r.field" :record="r.shown" plain /></strong>
        </span>
        <span v-if="r.inForm" class="muted"><i class="pi pi-check" /> In your form</span>
        <Button
          v-else-if="!r.field.readOnly"
          label="Use this value"
          :aria-label="`Use this value for ${r.field.label}`"
          size="small"
          outlined
          data-testid="use-value"
          @click="$emit('use', r.field.key, r.value)"
        />
        <Button
          icon="pi pi-times"
          :aria-label="`Dismiss change to ${r.field.label}`"
          size="small"
          severity="secondary"
          text
          rounded
          class="dismiss"
          data-testid="dismiss-change"
          @click="dismissed.set(r.field.key, r.event)"
        />
      </div>
    </template>
  </Message>
</template>

<style scoped>
.row { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; min-height: 2.25rem; }
/* the message shrinks to its text by default; fill it, so the dismiss buttons sit at the right edge */
:deep(.p-message-text) { flex: 1; }
.dismiss { margin-left: auto; }
.text { max-height: 8rem; overflow: auto; overflow-wrap: anywhere; }
</style>
