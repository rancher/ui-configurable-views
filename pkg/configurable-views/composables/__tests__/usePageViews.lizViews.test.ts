import { flushPromises } from '@vue/test-utils';
import { effectScope, type EffectScope } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import { usePageViews } from '@pkg/configurable-views/composables/usePageViews';
import { useEditSession } from '@pkg/configurable-views/composables/useEditSession';
import { viewBarVisible } from '@pkg/configurable-views/composables/useViewBarVisibility';
import { pendingLizView } from '@pkg/configurable-views/templating/liz-messages';
import { offeredView } from '@pkg/configurable-views/templating/template-engine';
import type { PageViews, View } from '@pkg/configurable-views/templating/types';

// A view Liz made for one person, as the page takes it and the editor offers it (where it comes from: liz-messages).
// In a file of its own: every page left running by another test would take the next one's view first.

jest.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: jest.fn(() => Promise.resolve()) }) }));
jest.mock('@pkg/configurable-views/templating/shell-state', () => ({ shareRancherState: jest.fn(() => Promise.resolve()) }));

describe('a view Liz made for one person, from her answer', () => {
  const widget = (title: string) => ({
    type: 'widget', colSpan: 12, widget: { kind: 'banner', title }
  });
  const mine = {
    name: 'Mine', gap: 20, widgets: [widget('one'), widget('two')]
  };

  // The views bar starts hidden, as it is by default, and nothing is waiting to be opened. Each test's page is
  // stopped after it, as a page that goes is: a page still running would take the next test's view first
  const scopes: EffectScope[] = [];

  beforeEach(() => {
    viewBarVisible.value = false;
    pendingLizView.value = null;
  });
  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
  });

  // The Home, with a view from Liz the person chose to open (see liz-messages) - for this page or another - or with
  // none, for someone who has no ConfigMaps to read; writes kept to read back
  function page(view: unknown | null, { confirmed = true, for: forPage = 'home' }: { confirmed?: boolean; for?: 'home' | 'clusterDashboard' } = {}) {
    const offered = view === null ? null : offeredView(JSON.stringify(view));

    pendingLizView.value = offered ? { page: forPage, view: offered } : null;
    const prefs: Record<string, unknown> = { 'configurable-views-saved': {} };
    const dispatch = jest.fn((_action: string, _payload?: unknown) => Promise.resolve());
    const store = {
      dispatch,
      commit:  jest.fn(),
      getters: {
        'management/schemaFor': () => undefined,
        'management/byId':      () => undefined,
        'management/all':       () => [],
        'prefs/get':            (key: string) => prefs[key] ?? {},
      },
    } as unknown as VuexStore;
    const scope = effectScope();

    scopes.push(scope);
    const { views, edit } = scope.run(() => {
      const views = usePageViews({ page: 'home' }, store, (key: string) => key);

      return {
        views,
        edit: useEditSession(views, {
          page: 'home', title: 'Home', firstViewName: 'First'
        }, store, ((key: string) => key) as never, jest.fn().mockResolvedValue(confirmed)),
      };
    }) as { views: ReturnType<typeof usePageViews>; edit: ReturnType<typeof useEditSession> };
    const sets = (key: string) => dispatch.mock.calls.filter(([action, payload]) => action === 'prefs/set' && (payload as { key: string }).key === key).map(([, payload]) => (payload as { value: unknown }).value);
    const written = (): PageViews | undefined => (sets('configurable-views-saved').pop() as { home?: PageViews } | undefined)?.home;
    // What was saved of the views bar being shown
    const barSaved = () => sets('configurable-views-bar-visible');
    const opened = async() => {
      await views.load();
      await flushPromises();
    };

    return {
      views, edit, written, barSaved, opened
    };
  }

  const titles = (view: View | null) => (view && 'widgets' in view ? view.widgets.map((node) => (node.widget as { title?: string }).title) : []);

  it('opens it in the editor as a new view from Liz once the page is there, and only once', async() => {
    const { views, opened } = page(mine);

    expect(views.editing.value).toBe(false);

    await opened();

    expect([views.editing.value, views.isNewView.value, views.activeView.value?.name, views.startedFrom.value]).toStrictEqual([
      true, true, 'Mine', 'configurableViews.page.fromLiz'
    ]);
    expect(titles(views.activeView.value)).toStrictEqual(['one', 'two']);
    expect(pendingLizView.value).toBeNull();
  });

  it('leaves a view for another page to that page', async() => {
    const { views, opened } = page(mine, { for: 'clusterDashboard' });

    await opened();

    expect([views.editing.value, pendingLizView.value?.page]).toStrictEqual([false, 'clusterDashboard']);
  });

  it('keeps it in the person\'s own views when they save it, under an id of its own', async() => {
    const { edit, written, opened } = page({ ...mine, id: 'cm:liz-view-platform' });

    await opened();
    await edit.save();

    const saved = written()?.views.find((view) => view.name === 'Mine') || null;

    expect(titles(saved)).toStrictEqual(['one', 'two']);
    expect(saved?.id).toMatch(/^view-/);
  });

  it('turns the views bar on for them once they keep it, as the header button would: its tab is the way back to it', async() => {
    const { edit, barSaved, opened } = page(mine);

    // While editing the bar shows because of the editor, not because it was turned on
    await opened();
    expect([viewBarVisible.value, barSaved()]).toStrictEqual([false, []]);

    await edit.save();
    await flushPromises();

    expect([viewBarVisible.value, barSaved()]).toStrictEqual([true, [true]]);
  });

  it('does not touch the views bar for a view they cancel, or a new view of their own making', async() => {
    const cancelled = page(mine);

    await cancelled.opened();
    await cancelled.edit.cancelEdit();

    expect([viewBarVisible.value, cancelled.barSaved()]).toStrictEqual([false, []]);

    const theirs = page(null);

    await theirs.opened();
    theirs.edit.newView();
    await theirs.edit.save();
    await flushPromises();

    expect([viewBarVisible.value, theirs.barSaved(), theirs.written()?.views.length]).toStrictEqual([false, [], 1]);
  });

  it('offers Liz\'s view as a starting point, so trying another one does not lose it', async() => {
    const { views, edit, opened } = page(mine);

    await opened();
    expect(edit.startingPoints.value[0]).toStrictEqual({ id: 'liz-view', label: 'configurableViews.page.lizStart' });

    edit.startFrom('');
    expect(titles(views.activeView.value)).toStrictEqual([]);

    edit.startFrom('liz-view');
    expect([titles(views.activeView.value), views.startedFrom.value]).toStrictEqual([['one', 'two'], 'configurableViews.page.fromLiz']);
  });

  it('leaves nothing behind when they cancel it', async() => {
    const {
      views, edit, written, opened
    } = page(mine);

    await opened();
    await edit.cancelEdit();

    expect([views.editing.value, views.views.value.some((view) => view.name === 'Mine'), written()]).toStrictEqual([false, false, undefined]);
  });
});
