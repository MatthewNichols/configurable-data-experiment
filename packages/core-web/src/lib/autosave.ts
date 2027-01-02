import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { ApiError, apiFetch } from '@cde/sdk/web';
import { fieldSchema, getFieldValue, sameValue, setFieldValue, type ChangeEvent, type EntityRecord, type FieldConflicts, type RegistryEntity, type RegistryField } from '@cde/sdk';

const PAUSE_MS = 1000;
/** complete as soon as they change */
const CHOICES = ['bool', 'enum', 'reference'];
/** half-typed, these are valid but wrong values ("1" of "1500"), so they wait until the field is left */
const ON_LEAVE = ['int', 'decimal', 'date'];

/**
 * Saves an edit form field by field. A field that is invalid, or that someone else changed too, is held
 * back while the others keep saving. `base` holds each field's last known saved value.
 */
export function useAutosave(o: {
  enabled: Ref<boolean>;
  entity: RegistryEntity;
  id: string;
  form: Ref<Partial<EntityRecord>>;
  base: Ref<Record<string, unknown>>;
  errors: Ref<Record<string, string>>;
  conflicts: Ref<FieldConflicts>;
  others: Ref<ChangeEvent[]>;
  saved: (rec: EntityRecord) => void;
}) {
  const fields = o.entity.fields.filter((f) => !f.readOnly && f.source !== 'computed').map((f) => ({ f, schema: fieldSchema(f) }));
  const saving = ref(false);
  const savedOnce = ref(false);
  /** why the last save failed, when no single field is to blame */
  const failure = ref('');

  /** Fields whose value differs from the saved one, as the server would store them. */
  const unsaved = computed(() =>
    fields.flatMap(({ f, schema }) => {
      const raw = getFieldValue(o.form.value, f) ?? null;
      const parsed = schema.safeParse(raw);
      const value = parsed.success ? (parsed.data ?? null) : raw;
      if (sameValue(value, o.base.value[f.key])) return [];
      return [{ f, raw, value, error: parsed.error?.issues[0].message }];
    }),
  );
  const blocked = computed(() => !saving.value && (!!failure.value || unsaved.value.some(({ f }) => o.errors.value[f.key] || o.conflicts.value[f.key])));
  const status = computed(() => {
    if (saving.value) return 'Saving…';
    if (blocked.value) return failure.value ? `Not saved: ${failure.value}` : 'Some changes are not saved yet';
    if (unsaved.value.length) return 'Editing…';
    return savedOnce.value ? 'All changes saved' : 'Changes save automatically';
  });

  let typing: string | undefined; // the ON_LEAVE field being edited
  let timer: ReturnType<typeof setTimeout> | undefined;
  let again = false;
  let running: Promise<void> | undefined;

  function applySaved(rec: EntityRecord, sent: Map<string, { raw: unknown; value: unknown }>, superseded: ChangeEvent[]) {
    for (const { f } of fields) {
      const now = getFieldValue(rec, f) ?? null;
      const inForm = getFieldValue(o.form.value, f) ?? null;
      const mine = sent.get(f.key);
      // a save hook may have adjusted what we sent, or set other fields; leave anything edited meanwhile alone
      const adjusted = mine ? inForm === mine.raw && !sameValue(now, mine.value) : sameValue(inForm, o.base.value[f.key]) && !sameValue(now, inForm);
      if (adjusted) setFieldValue(o.form.value, f, now);
      if (mine || adjusted) o.base.value[f.key] = now;
    }
    // what others did to these fields before this save is history: offering it again would be wrong
    for (const e of superseded) e.changes = Object.fromEntries(Object.entries(e.changes).filter(([k]) => !sent.has(k)));
  }

  async function pass() {
    const rejected = new Set<string>();
    failure.value = '';
    for (const { f } of fields) if (f.key !== typing) delete o.errors.value[f.key];
    for (;;) {
      const sent = new Map<string, { raw: unknown; value: unknown }>();
      for (const { f, raw, value, error } of unsaved.value) {
        if (f.key === typing || rejected.has(f.key) || o.conflicts.value[f.key]) continue;
        if (error) o.errors.value[f.key] = error;
        else sent.set(f.key, { raw, value });
      }
      if (!sent.size) return;
      const earlier = [...o.others.value];
      const body = {
        changes: Object.fromEntries([...sent].map(([k, v]) => [k, v.value])),
        base: Object.fromEntries([...sent.keys()].map((k) => [k, o.base.value[k] ?? null])),
      };
      try {
        const rec = await apiFetch<EntityRecord>(`/api/${o.entity.path}/${o.id}`, { method: 'PATCH', body });
        applySaved(rec, sent, earlier);
        savedOnce.value = true;
        o.saved(rec);
        return;
      } catch (e) {
        // the server saves all or nothing, so set aside the fields it objects to and try the rest
        const clashes = e instanceof ApiError ? (e.conflicts ?? {}) : {};
        const invalid = e instanceof ApiError ? (e.fieldErrors ?? {}) : {};
        Object.assign(o.conflicts.value, clashes);
        Object.assign(o.errors.value, invalid);
        const toBlame = [...sent.keys()].filter((k) => k in clashes || k in invalid);
        if (!toBlame.length) {
          failure.value = e instanceof ApiError ? e.message : 'the server could not be reached';
          return;
        }
        toBlame.forEach((k) => rejected.add(k));
      }
    }
  }

  async function run() {
    saving.value = true;
    try {
      do {
        again = false;
        await pass();
      } while (again);
    } finally {
      saving.value = false;
      running = undefined;
    }
  }
  /** Saves what can be saved now, one request at a time. */
  function flush(): Promise<void> {
    clearTimeout(timer);
    if (!o.enabled.value) return Promise.resolve();
    again = true;
    return (running ??= run());
  }

  /** The user changed a field. */
  function changed(field: RegistryField) {
    if (!o.enabled.value) return;
    clearTimeout(timer);
    if (ON_LEAVE.includes(field.type)) typing = field.key;
    else timer = setTimeout(flush, CHOICES.includes(field.type) ? 0 : PAUSE_MS);
  }
  /** The user left a field, or is finishing. */
  function leave() {
    typing = undefined;
    return flush(); // also clears the error of a field that was put back
  }

  watch(o.enabled, (on) => (on ? leave() : clearTimeout(timer)));
  let discarding = false;
  onBeforeRouteLeave(async () => {
    if (!discarding) await leave();
  });
  // closing the tab: start saving, and let the browser ask if something is not saved
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (!o.enabled.value || (!unsaved.value.length && !saving.value)) return;
    void leave();
    e.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);
  onScopeDispose(() => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', beforeUnload);
  });

  return { status, blocked, unsaved, changed, leave, discard: () => (discarding = true) };
}
