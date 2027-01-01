import { onScopeDispose, ref } from 'vue';
import { apiFetch, clientId, subscribeToChanges } from '@cde/sdk/web';
import type { ChangeEvent, EntityRecord, RegistryEntity } from '@cde/sdk';

/**
 * A record that stays up to date while the component is mounted. `others` collects changes made
 * elsewhere (another user, or another tab) since it was opened, for the UI to show as it likes.
 */
export function useLiveRecord(entity: RegistryEntity, id: string) {
  const record = ref<EntityRecord>();
  const others = ref<ChangeEvent[]>([]);
  const deleted = ref(false);

  let latest = 0;
  async function load() {
    const mine = ++latest;
    const rec = await apiFetch<EntityRecord>(`/api/${entity.path}/${id}`);
    if (mine === latest) record.value = rec;
  }
  /** a failed background refresh keeps what is on screen; the next event or reconnect tries again */
  const refresh = () => void load().catch(() => {});

  onScopeDispose(
    subscribeToChanges(
      { entity: entity.name, id },
      {
        open: refresh, // covers anything missed before connecting, or while disconnected
        change: (event) => {
          if (event.clientId === clientId) return;
          others.value.push(event);
          if (event.op === 'delete') deleted.value = true;
          else refresh();
        },
      },
    ),
  );
  return { record, others, deleted, load };
}
