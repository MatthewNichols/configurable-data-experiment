import { onScopeDispose, ref, watch } from 'vue';
import { apiFetch, clientId, subscribeToChanges } from '@cde/sdk/web';
import type { ChangeEvent, EntityRecord, RecordEditor, RegistryEntity } from '@cde/sdk';
import { useCde } from './context.ts';

/**
 * A record that stays up to date while the component is mounted. `others` collects changes made
 * elsewhere (another user, or another tab) since it was opened, for the UI to show as it likes.
 * `editors` lists the other pages that have it open for editing; pass `editing` to be listed yourself.
 */
export function useLiveRecord(entity: RegistryEntity, id: string, { editing = false } = {}) {
  const { user } = useCde();
  const record = ref<EntityRecord>();
  const others = ref<ChangeEvent[]>([]);
  const editors = ref<RecordEditor[]>([]);
  const deleted = ref(false);

  let latest = 0;
  async function load() {
    const mine = ++latest;
    const rec = await apiFetch<EntityRecord>(`/api/${entity.path}/${id}`);
    if (mine === latest) record.value = rec;
  }
  /** a failed background refresh keeps what is on screen; the next event or reconnect tries again */
  const refresh = () => void load().catch(() => {});

  const connect = () =>
    subscribeToChanges(
      { entity: entity.name, id, editing },
      {
        open: refresh, // covers anything missed before connecting, or while disconnected
        editors: (all) => (editors.value = all.filter((e) => e.clientId !== clientId)),
        change: (event) => {
          if (event.clientId === clientId) return;
          others.value.push(event);
          if (event.op === 'delete') deleted.value = true;
          else refresh();
        },
      },
    );
  let disconnect = connect();
  onScopeDispose(() => disconnect());
  // the server reads who we are when the stream opens
  if (editing)
    watch(() => user.value?.id, () => {
      disconnect();
      disconnect = connect();
    });
  return { record, others, editors, deleted, load };
}
