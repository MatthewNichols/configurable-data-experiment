<script setup lang="ts">
import { ref } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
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
    <div class="option">
      <ToggleSwitch v-model="editOptions.autodismiss" input-id="opt-autodismiss" aria-describedby="opt-autodismiss-help" data-testid="opt-autodismiss" />
      <div>
        <label for="opt-autodismiss">Auto dismiss change messages</label>
        <div id="opt-autodismiss-help" class="muted">Remove each message on the edit form after a while. Your form is not affected.</div>
        <div class="seconds">
          <label for="opt-dismiss-seconds">Seconds to wait</label>
          <InputNumber
            v-model="editOptions.dismissSeconds"
            input-id="opt-dismiss-seconds"
            :min="1"
            :max="3600"
            :allow-empty="false"
            :use-grouping="false"
            :disabled="!editOptions.autodismiss"
            show-buttons
            size="small"
            :input-style="{ width: '5rem' }"
            data-testid="opt-dismiss-seconds"
          />
        </div>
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
.seconds { display: flex; align-items: center; gap: 0.6rem; margin-top: 0.6rem; font-size: 0.9rem; }
.option .seconds label { font-weight: 400; }
</style>
