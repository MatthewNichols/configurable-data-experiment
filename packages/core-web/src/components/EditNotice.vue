<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import Button from 'primevue/button';
import Message from 'primevue/message';
import { getFieldValue, sameValue, type ChangeEvent, type EntityRecord, type RegistryEntity, type RegistryField } from '@cde/sdk';
import FieldDisplay from './FieldDisplay.vue';
import { withValue } from '../lib/fields.ts';
import { editOptions } from '../lib/options.ts';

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

// Auto dismiss. Each change gets the full wait, counted again when the setting changes. Pointing at the
// message holds it, so that a line cannot vanish, and the next one move up, just as it is clicked.
const pointing = ref(false);
const wait = computed(() => (editOptions.autodismiss && !pointing.value ? editOptions.dismissSeconds * 1000 : 0));
const timers = new Map<string, { event: ChangeEvent; timer: ReturnType<typeof setTimeout> }>();
function stop(key: string) {
  clearTimeout(timers.get(key)?.timer);
  timers.delete(key);
}
watch(
  [rows, wait],
  ([now, ms], [, before]) => {
    if (!now.length) pointing.value = false; // the message is gone, so the pointer never "leaves" it
    for (const [key, { event }] of timers) if (ms !== before || !now.some((r) => r.event === event && r.field.key === key)) stop(key);
    if (!ms) return;
    for (const { field, event } of now)
      if (!timers.has(field.key)) timers.set(field.key, { event, timer: setTimeout(() => dismissed.value.set(field.key, event), ms) });
  },
  { immediate: true },
);
onScopeDispose(() => [...timers.keys()].forEach(stop));
</script>

<template>
  <!-- the wrapper fades the whole message when its last line goes -->
  <Transition name="fade">
    <div v-if="deletedBy || rows.length" style="margin-bottom: 1rem">
      <Message severity="info" data-testid="change-notice" @mouseenter="pointing = true" @mouseleave="pointing = false">
        <div v-if="deletedBy">{{ deletedBy }} deleted this {{ entity.label.toLowerCase() }}</div>
        <TransitionGroup v-else name="fade">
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
        </TransitionGroup>
      </Message>
    </div>
  </Transition>
</template>

<style scoped>
.row { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; min-height: 2.25rem; }
/* the message shrinks to its text by default; fill it, so the dismiss buttons sit at the right edge */
:deep(.p-message-text) { flex: 1; }
.dismiss { margin-left: auto; }
.text { max-height: 8rem; overflow: auto; overflow-wrap: anywhere; }
</style>
