import { reactive, watch } from 'vue';

/** Editing preferences. Per browser, like list columns, not per user. */
const KEY = 'cde.editOptions';
const defaults = { autosave: false, autofill: true, autodismiss: false, dismissSeconds: 30 };

function read(): typeof defaults {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const flag = (k: 'autosave' | 'autofill' | 'autodismiss') => (typeof saved?.[k] === 'boolean' ? saved[k] : defaults[k]);
    const seconds = saved?.dismissSeconds;
    return {
      autosave: flag('autosave'),
      autofill: flag('autofill'),
      autodismiss: flag('autodismiss'),
      dismissSeconds: Number.isInteger(seconds) && seconds >= 1 ? seconds : defaults.dismissSeconds,
    };
  } catch {
    return { ...defaults }; // unreadable storage
  }
}

export const editOptions = reactive(read());

watch(editOptions, (o) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    // storage unavailable: the choice lasts for this page load
  }
});
// other tabs follow
window.addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === null) Object.assign(editOptions, read());
});
