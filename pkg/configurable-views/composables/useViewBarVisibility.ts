import { ref, watch, type Ref } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import { PREF_BAR_VISIBLE, savePref } from '../templating/user-prefs';

/**
 * Whether the view bar shows. Hidden until asked for, through the header button or its shortcut -
 * shared by both, so the button's pressed state follows the shortcut.
 */
export const viewBarVisible = ref(false);

/** A view is being edited. The bar is the way out of the editor then, so it can't be hidden. */
export const viewBarLocked = ref(false);

/** What the person last chose, which the shell has read by the time a page is drawn. */
export function loadViewBar(store: VuexStore): void {
  viewBarVisible.value = store.getters['prefs/get'](PREF_BAR_VISIBLE) === true;
}

/**
 * A link opened a view here - Liz's "Open the proposal" - so the bar shows, for this visit: the view's tab is
 * how to see it is open. Each link that opens one shows it again, though the bar was hidden since. The saved
 * choice stays as it was, so the next visit is as it would have been. Called after loadViewBar, which reads
 * that choice.
 */
export function showViewBarForLinks(linkOpens: Ref<number>): void {
  watch(linkOpens, (opens) => {
    if (opens) {
      viewBarVisible.value = true;
    }
  }, { immediate: true });
}

export function toggleViewBar(store: VuexStore): void {
  if (viewBarLocked.value) {
    return;
  }

  viewBarVisible.value = !viewBarVisible.value;
  // If it can't be saved, the choice holds for this page load only.
  savePref(store, PREF_BAR_VISIBLE, viewBarVisible.value).catch(() => undefined);
}
