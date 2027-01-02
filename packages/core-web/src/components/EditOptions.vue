<script setup lang="ts">
import { ref } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import ToggleSwitch from 'primevue/toggleswitch';
import { editOptions } from '../lib/options.ts';

const visible = ref(false);
</script>

<template>
  <Button label="Edit options" icon="pi pi-cog" size="small" severity="secondary" data-testid="btn-edit-options" @click="visible = true" />
  <Dialog v-model:visible="visible" modal header="Edit options" :style="{ width: '26rem' }" :breakpoints="{ '480px': '95vw' }">
    <div class="option">
      <ToggleSwitch v-model="editOptions.autosave" input-id="opt-autosave" aria-describedby="opt-autosave-help" data-testid="opt-autosave" />
      <div>
        <label for="opt-autosave">Auto save</label>
        <div id="opt-autosave-help" class="muted">Save each field as you edit it. New records still need Save. Applies to this browser.</div>
      </div>
    </div>
    <div class="option">
      <ToggleSwitch v-model="editOptions.autofill" input-id="opt-autofill" aria-describedby="opt-autofill-help" data-testid="opt-autofill" />
      <div>
        <label for="opt-autofill">Auto fill</label>
        <div id="opt-autofill-help" class="muted">Update fields you have not edited when someone else changes them. When off, you are offered the new value instead.</div>
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.option + .option { margin-top: 1.25rem; }
.option { display: flex; gap: 0.75rem; align-items: flex-start; }
.option > :first-child { flex: none; }
.option label { font-weight: 600; }
.option .muted { font-size: 0.85rem; margin-top: 0.2rem; }
</style>
