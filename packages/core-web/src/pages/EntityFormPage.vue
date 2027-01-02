<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import { useToast } from 'primevue/usetoast';
import { ApiError, apiFetch } from '@cde/sdk/web';
import { entityInputSchema, flattenIssues, getFieldValue, recordTitle, sameValue, setFieldValue, type EntityRecord, type FieldConflicts } from '@cde/sdk';
import EditingNow from '../components/EditingNow.vue';
import EditNotice from '../components/EditNotice.vue';
import FieldDisplay from '../components/FieldDisplay.vue';
import FieldEditor from '../components/FieldEditor.vue';
import { useCde } from '../lib/context.ts';
import { withValue } from '../lib/fields.ts';
import { useLiveRecord } from '../lib/live.ts';

const route = useRoute();
const router = useRouter();
const toast = useToast();
const { entityByPath } = useCde();
const entity = computed(() => entityByPath(String(route.params.entity))!);
const id = computed(() => route.params.id as string | undefined);

// the same zod schema the server uses, built from the registry: instant client-side validation
const schema = computed(() => entityInputSchema(entity.value));
const form = ref<Partial<EntityRecord>>({ ext: {} });
const errors = ref<Record<string, string>>({});
const saving = ref(false);
const title = ref('');
const live = id.value ? useLiveRecord(entity.value, id.value, { editing: true }) : undefined;
const others = computed(() => live?.others.value ?? []);
/** each field's value when this edit started: what we send as `base`, so the server can spot clashes */
const base = ref<Record<string, unknown>>({});
const conflicts = ref<FieldConflicts>({});

const editable = computed(() => entity.value.fields.filter((f) => !f.readOnly));
const sections = computed(() =>
  entity.value.sections
    .map((s) => ({ ...s, fields: editable.value.filter((f) => f.section === s.key) }))
    .filter((s) => s.fields.length),
);

onMounted(async () => {
  if (!id.value) return;
  const rec = await apiFetch<EntityRecord>(`/api/${entity.value.path}/${id.value}`);
  base.value = Object.fromEntries(editable.value.map((field) => [field.key, getFieldValue(rec, field) ?? null]));
  title.value = recordTitle(entity.value, rec);
  const f: Partial<EntityRecord> = { ext: {} };
  for (const field of editable.value) setFieldValue(f, field, getFieldValue(rec, field) ?? null);
  form.value = f;
});

function value(key: string) {
  return getFieldValue(form.value, entity.value.fields.find((f) => f.key === key)!);
}
function update(key: string, v: unknown) {
  setFieldValue(form.value, entity.value.fields.find((f) => f.key === key)!, v);
}

/** Put someone else's value in the form, replacing whatever was there. */
function useTheirs(key: string, theirs: unknown) {
  base.value[key] = theirs; // already saved, so it is not a change of ours
  update(key, theirs);
  delete conflicts.value[key];
  delete errors.value[key];
}
function keepMine(key: string) {
  base.value[key] = conflicts.value[key].current; // we have now seen their value, so saving over it is deliberate
  delete conflicts.value[key];
}
/** who last changed this field while the form was open, if we saw it happen */
const changedBy = (key: string) => others.value.findLast((e) => key in e.changes)?.user?.name ?? 'Someone else';
/** Sends only the fields this user changed. */
function saveChanges(data: Partial<EntityRecord>) {
  const changes: Record<string, unknown> = {};
  const from: Record<string, unknown> = {};
  for (const f of editable.value) {
    const v = getFieldValue(data, f) ?? null;
    if (sameValue(v, base.value[f.key])) continue;
    changes[f.key] = v;
    from[f.key] = base.value[f.key];
  }
  return apiFetch<EntityRecord>(`/api/${entity.value.path}/${id.value}`, { method: 'PATCH', body: { changes, base: from } });
}

function cancel() {
  // not back(): a tab opened straight on this form has nowhere to go back to, and would stay here
  if (id.value) router.replace(`/${entity.value.path}/${id.value}`);
  else if (window.history.state?.back) router.back(); // keeps the list's filters
  else router.replace(`/${entity.value.path}`);
}

async function save() {
  errors.value = {};
  const parsed = schema.value.safeParse(form.value);
  if (!parsed.success) {
    errors.value = flattenIssues(parsed.error);
    return;
  }
  saving.value = true;
  try {
    const rec = id.value
      ? await saveChanges(parsed.data as Partial<EntityRecord>)
      : await apiFetch<EntityRecord>(`/api/${entity.value.path}`, { method: 'POST', body: parsed.data });
    toast.add({ severity: 'success', summary: `${entity.value.label} saved`, life: 2500 });
    router.push(`/${entity.value.path}/${rec.id}`);
  } catch (e) {
    if (e instanceof ApiError) {
      errors.value = e.fieldErrors ?? {};
      conflicts.value = e.conflicts ?? {};
      toast.add({ severity: 'error', summary: e.message, life: 4000 });
    } else throw e;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="page">
    <div class="page-header">
      <h1>{{ id ? `Edit ${title || entity.label.toLowerCase()}` : `New ${entity.label.toLowerCase()}` }}</h1>
      <EditingNow :editors="live?.editors.value ?? []" />
    </div>
    <EditNotice :entity="entity" :events="others" :form="form" @use="useTheirs" />
    <form class="stack" data-testid="entity-form" @submit.prevent="save">
      <section v-for="s in sections" :key="s.key" class="card" :data-testid="`section-${s.key}`">
        <h2 class="section-title">
          {{ s.label }} <span v-if="s.module" class="module-badge">module: {{ s.module }}</span>
        </h2>
        <div class="form-grid">
          <div v-for="f in s.fields" :key="f.key">
            <FieldEditor :field="f" :error="errors[f.key]" :model-value="value(f.key)" @update:model-value="(v) => update(f.key, v)" />
            <div v-if="conflicts[f.key]" class="conflict" :data-testid="`conflict-${f.key}`">
              {{ changedBy(f.key) }} changed this to <FieldDisplay :entity="entity" :field="f" :record="withValue(form, f, conflicts[f.key].current)" plain />
              <div>
                <Button label="Keep mine" size="small" text data-testid="keep-mine" @click="keepMine(f.key)" />
                <Button label="Use theirs" size="small" text data-testid="use-theirs" @click="useTheirs(f.key, conflicts[f.key].current)" />
              </div>
            </div>
          </div>
        </div>
      </section>
      <div class="page-header">
        <span style="flex: 1" />
        <Button label="Cancel" severity="secondary" text data-testid="btn-cancel" @click="cancel" />
        <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-testid="btn-save" />
      </div>
    </form>
  </div>
</template>

<style scoped>
.conflict { margin-top: 0.35rem; padding: 0.4rem 0.6rem; border-left: 3px solid var(--p-orange-400); background: var(--p-orange-50); font-size: 0.85rem; }
</style>
