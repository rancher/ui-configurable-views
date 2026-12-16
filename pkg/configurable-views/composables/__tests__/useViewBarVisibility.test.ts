import { effectScope, nextTick, ref } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import {
  loadViewBar, showViewBarForLinks, toggleViewBar, viewBarLocked, viewBarVisible
} from '@pkg/configurable-views/composables/useViewBarVisibility';

describe('the view bar shown for a link', () => {
  // A person who chose to hide the bar, and whose preference writes are kept to read back
  function hidden() {
    const store = {
      getters:  { 'prefs/get': () => false },
      dispatch: jest.fn().mockResolvedValue(undefined),
      commit:   jest.fn(),
    } as unknown as VuexStore & { dispatch: jest.Mock };

    viewBarLocked.value = false;
    loadViewBar(store);

    return store;
  }

  // Each test's watch, stopped after it
  let scope = effectScope();

  beforeEach(() => {
    scope = effectScope();
  });

  afterEach(() => scope.stop());

  it('shows the bar for each view a link opens, hidden again or not, and never saves that', async() => {
    const store = hidden();
    const opens = ref(0);

    scope.run(() => showViewBarForLinks(opens));
    expect(viewBarVisible.value).toBe(false);

    opens.value++;
    await nextTick();
    expect(viewBarVisible.value).toBe(true);

    // Hidden from the header, which is saved; the next link shows it again, which is not
    toggleViewBar(store);
    opens.value++;
    await nextTick();

    expect(viewBarVisible.value).toBe(true);
    expect(store.dispatch.mock.calls).toStrictEqual([['prefs/set', { key: 'configurable-views-bar-visible', value: false }]]);
  });

  it('shows it at once for a link that opened the view before the page read the saved choice', () => {
    const store = hidden();

    scope.run(() => showViewBarForLinks(ref(1)));

    expect(viewBarVisible.value).toBe(true);
    expect(store.dispatch).not.toHaveBeenCalled();
  });
});
