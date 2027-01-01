<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import Select from 'primevue/select';
import { useToast } from 'primevue/usetoast';
import { apiFetch } from '@cde/sdk/web';
import { recordTitle, type EntityRecord } from '@cde/sdk';
import { useCde } from '../lib/context.ts';

/** Picks who this browser acts as. Nothing is authenticated, hence "Acting as", not "Signed in". */
const NOBODY = { label: 'No user', value: '' };

const { registry, user } = useCde();
const route = useRoute();
const toast = useToast();
const entity = registry.entities.User;
const option = (u: EntityRecord) => ({ label: recordTitle(entity, u), value: u.id });

const users = ref<EntityRecord[]>([]);
const options = computed(() => [NOBODY, ...users.value.map(option)]);
const current = computed(() => (user.value ? option(user.value) : NOBODY));

async function loadUsers() {
  users.value = (await apiFetch<{ items: EntityRecord[] }>(`/api/${entity.path}?pageSize=200&sort=name&order=asc`)).items;
}

// A refresh that started before a newer pick must not overwrite it.
let latest = 0;

async function pick(userId: string) {
  const mine = ++latest;
  try {
    const picked = userId ? (await apiFetch('/api/session', { method: 'POST', body: { userId } })).user : null;
    if (!userId) await apiFetch('/api/session', { method: 'DELETE' });
    if (mine === latest) user.value = picked;
  } catch (e) {
    toast.add({ severity: 'error', summary: 'Could not switch user', detail: (e as Error).message, life: 5000 });
  }
}

/** Tabs share the session cookie, and users can be renamed or deleted, so re-check who we are. */
async function refresh() {
  const mine = ++latest;
  const session = await apiFetch<{ user: EntityRecord | null }>('/api/session').catch(() => undefined);
  if (session && mine === latest) user.value = session.user;
}

onMounted(() => window.addEventListener('focus', refresh));
onBeforeUnmount(() => window.removeEventListener('focus', refresh));
watch(() => route.path, refresh);
</script>

<template>
  <div class="user-picker" data-testid="user-picker">
    <label id="user-picker-label">Acting as</label>
    <Select
      :model-value="current.value"
      :options="options"
      option-label="label"
      option-value="value"
      aria-labelledby="user-picker-label"
      size="small"
      @before-show="loadUsers"
      @update:model-value="pick"
    >
      <template #value>{{ current.label }}</template>
    </Select>
  </div>
</template>

<style scoped>
.user-picker { display: flex; align-items: center; gap: 0.5rem; margin-left: auto; font-size: 0.85rem; }
</style>
