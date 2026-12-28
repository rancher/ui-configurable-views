import { flushPromises } from '@vue/test-utils';
import type { VuexStore } from '@shell/types/store/vuex';
import { nextTick, reactive, ref } from 'vue';
import { contentHash, copyOf, followPublished, usePageViews } from '@pkg/configurable-views/composables/usePageViews';
import { useViewActions } from '@pkg/configurable-views/composables/useViewActions';
import { useEditSession } from '@pkg/configurable-views/composables/useEditSession';
import { resizeWidget } from '@pkg/configurable-views/templating/grid-layout';
import type { LayoutView, PageViews, View } from '@pkg/configurable-views/templating/types';

// The page's URL, which a test can give a query, and where the query is replaced
const mockRoute: { query: Record<string, string> } = { query: {} };
const mockReplace = jest.fn(() => Promise.resolve());

jest.mock('vue-router', () => ({ useRoute: () => mockRoute, useRouter: () => ({ replace: mockReplace }) }));
// What the shell's copy is told of Rancher is its own module's; here it only answers, when the test says
const mockShareRancherState = jest.fn();

jest.mock('@pkg/configurable-views/templating/shell-state', () => ({ shareRancherState: (...args: unknown[]) => mockShareRancherState(...args) }));

beforeEach(() => {
  mockRoute.query = {};
  mockReplace.mockClear();
  mockShareRancherState.mockReset().mockResolvedValue(undefined);
});

const READ = 'management/findLabelSelector';
// What this person may do with the ConfigMaps in `default`, asked when no published config is in sight:
// only to know whether publishing may create it
const MAY_CREATE = 'management/request /v1/namespaces/default?checkPermissions=configmaps';

describe('usePageViews load', () => {
  // A store that can read ConfigMaps, or not (`schema`), and finds nothing in them - or the published
  // config (`config`); and what they may do with the ConfigMaps in `default` (`verbs`: none when they may
  // not read the namespace)
  function storeWith({
    schema = true, read = () => Promise.resolve([]), config, verbs
  }: { schema?: boolean; read?: () => Promise<unknown>; config?: { canUpdate: boolean }; verbs?: string[] } = {}) {
    const dispatch = jest.fn((action: string) => {
      if (action === READ) {
        return read();
      }

      if (action === 'management/request') {
        return verbs ? Promise.resolve({ resourcePermissions: { configmaps: Object.fromEntries(verbs.map((verb) => [verb, '/'])) } }) : Promise.reject(Object.assign(new Error('403'), { _status: 403 }));
      }

      return Promise.resolve();
    });
    const store = {
      dispatch,
      commit:  jest.fn(),
      getters: {
        'management/schemaFor': () => (schema ? { collectionMethods: ['GET', 'POST'] } : undefined),
        'management/byId':      (_type: string, id: string) => (config && id === 'default/templating-home' ? { metadata: { name: 'templating-home' }, ...config } : undefined),
        'management/all':       () => [],
        'prefs/get':            () => ({}),
      },
    } as unknown as VuexStore;

    return { store, dispatch };
  }
  const load = async(store: VuexStore) => {
    const views = usePageViews({ page: 'home' }, store, (key: string) => key);

    await views.load();

    return views;
  };
  const actions = (dispatch: jest.Mock) => dispatch.mock.calls.map(([action, spec]) => (action === 'management/request' ? `${ action } ${ spec.url }` : action));

  it('reads once when nothing is stored, and asks once whether this person may publish', async() => {
    const { store, dispatch } = storeWith();
    const views = await load(store);

    expect(actions(dispatch)).toStrictEqual([READ, MAY_CREATE]);
    expect(views.loaded.value).toBe(true);
  });

  it('does not read again when the read fails, as it does for someone who may not read the ConfigMaps', async() => {
    const { store, dispatch } = storeWith({ read: () => Promise.reject(new Error('403')) });
    const views = await load(store);

    expect(actions(dispatch)).toStrictEqual([READ, MAY_CREATE]);
    expect(views.loaded.value).toBe(true);
    expect(views.views.value.map((view) => 'kind' in view && view.kind)).toStrictEqual(['stock']);
  });

  describe('who may publish', () => {
    const mayPublish = async(store: VuexStore) => {
      const views = await load(store);

      await flushPromises();

      return views.canPublish.value;
    };

    it('is whoever may change the published config, without asking anything more', async() => {
      const allowed = storeWith({ config: { canUpdate: true } });
      const refused = storeWith({ config: { canUpdate: false }, verbs: ['list', 'create'] });

      expect([await mayPublish(allowed.store), await mayPublish(refused.store)]).toStrictEqual([true, false]);
      expect([...actions(allowed.dispatch), ...actions(refused.dispatch)]).toStrictEqual([READ, READ]);
    });

    it('is whoever may create it in its namespace while none is in sight, and nobody else', async() => {
      expect(await mayPublish(storeWith({ verbs: ['list', 'create'] }).store)).toBe(true);
      expect(await mayPublish(storeWith({ verbs: ['list'] }).store)).toBe(false);
      expect(await mayPublish(storeWith().store)).toBe(false);
      expect(await mayPublish(storeWith({ schema: false }).store)).toBe(false);
    });
  });

  it('does not read at all, or wait, when the user has no ConfigMaps to read', async() => {
    const { store, dispatch } = storeWith({ schema: false });
    const views = await load(store);

    expect(actions(dispatch)).toStrictEqual([]);
    expect(views.loaded.value).toBe(true);
  });

  it("draws nothing until the shell's copy knows the Rancher it runs in, as its banner and links read that only as they are drawn", async() => {
    let told = () => {};

    mockShareRancherState.mockReturnValue(new Promise<void>((resolve) => {
      told = resolve;
    }));
    const { store, dispatch } = storeWith();
    const views = usePageViews({ page: 'home' }, store, (key: string) => key);
    const loading = views.load();

    // The ConfigMaps are read by now; only the shell's copy is still being told
    await new Promise((resolve) => setTimeout(resolve));
    expect(actions(dispatch)).toStrictEqual([READ]);
    expect(mockShareRancherState).toHaveBeenCalledWith(store);
    expect(views.loaded.value).toBe(false);

    told();
    await loading;

    expect(views.loaded.value).toBe(true);
  });
});

describe('usePageViews and what Liz proposed', () => {
  const MARKER = 'templates.rancher.io/ai-templating';
  const cm = (name: string, type: string, view: unknown, extra: Record<string, string> = {}) => ({
    metadata: {
      name, namespace: 'default', labels: { [MARKER]: 'true', 'templates.rancher.io/type': type }
    },
    data: {
      page: 'home', view: JSON.stringify(view), ...extra
    },
  });
  const proposal = cm('liz-view-new', 'view-draft', { name: 'New', widgets: [] });

  // A store holding the given ConfigMaps of this package, and nothing of this person's own
  function viewsWith(maps: ReturnType<typeof cm>[]) {
    const store = {
      dispatch: jest.fn().mockResolvedValue([]),
      commit:   jest.fn(),
      getters:  {
        'management/schemaFor': () => ({}),
        'management/byId':      (_type: string, id: string) => maps.find((m) => `default/${ m.metadata.name }` === id),
        'management/all':       () => maps,
        'prefs/get':            () => ({}),
      },
    } as unknown as VuexStore;

    return usePageViews({ page: 'home' }, store, (key: string) => key);
  }

  it('keeps proposals out of the views, ordered or made the default, and out of the way while editing', () => {
    const page = viewsWith([proposal, cm('liz-view-platform', 'view', { name: 'Platform', widgets: [] })]);

    expect(page.views.value.map((v) => v.id)).not.toContain('draft:liz-view-new');
    expect(page.drafts.value.map((v) => v.id)).toStrictEqual(['draft:liz-view-new']);
    expect(page.activeDraft.value).toBeNull();

    page.editing.value = true;
    expect(page.drafts.value).toStrictEqual([]);
  });

  it('opens the view a link names, then takes the link out of the URL', async() => {
    mockRoute.query = { view: 'draft:liz-view-new', keep: 'this' };
    const page = viewsWith([proposal]);

    await page.load();

    expect(page.activeViewId.value).toBe('draft:liz-view-new');
    expect(page.activeDraft.value?.name).toBe('New');
    expect(mockReplace).toHaveBeenCalledWith({ query: { keep: 'this' } });
  });

  it('counts each view a link opens, which the page shows with its tab - a second link on the same page too', async() => {
    const page = viewsWith([proposal]);

    await page.load();
    expect(page.linkOpens.value).toBe(0);

    // The URL, as a link changes it while the page is open
    const query = reactive<Record<string, string>>({ view: 'draft:liz-view-new' });

    mockRoute.query = query;
    const linked = viewsWith([proposal]);

    await linked.load();
    expect(linked.linkOpens.value).toBe(1);

    // The page took the link out of the URL; the next link puts one back
    delete query.view;
    await nextTick();
    query.view = 'draft:liz-view-new';
    await nextTick();
    expect(linked.linkOpens.value).toBe(2);
  });

  it('opens the published view for a link to a proposal approved since', async() => {
    mockRoute.query = { view: 'draft:liz-view-new' };
    const page = viewsWith([cm('liz-view-new', 'view', { name: 'New', widgets: [] })]);

    await page.load();

    expect(page.activeViewId.value).toBe('cm:liz-view-new');
    expect(page.activeDraft.value).toBeNull();
  });

  it('takes a proposal off the page once it is approved or discarded, and shows a new one by the same name', async() => {
    const maps = reactive([{ ...proposal, metadata: { ...proposal.metadata, resourceVersion: '1' } }]);
    const page = viewsWith(maps as unknown as ReturnType<typeof cm>[]);
    const [shown] = page.drafts.value;

    page.settleDraft(shown);
    // The store still has it, as when a read it started before the change lands after it
    expect(page.drafts.value).toStrictEqual([]);

    maps[0].metadata.resourceVersion = '2';
    expect(page.drafts.value.map((v) => v.id)).toStrictEqual(['draft:liz-view-new']);
  });

  it('leaves the URL alone while the view it names is not there', async() => {
    mockRoute.query = { view: 'draft:liz-view-nothing' };
    const page = viewsWith([proposal]);

    await page.load();

    expect(page.activeViewId.value).not.toBe('draft:liz-view-nothing');
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe('editing what Liz proposed', () => {
  const MARKER = 'templates.rancher.io/ai-templating';
  const PROPOSAL = 'draft:liz-view-new';

  // The page with one proposal of Liz's and none of this person's own views. What is written is kept to
  // read back: into a proposal through the copy the store hands back to change and save, and into this
  // person's account through their preferences.
  function page() {
    const maps = [{
      metadata: {
        name: 'liz-view-new', namespace: 'default', labels: { [MARKER]: 'true', 'templates.rancher.io/type': 'view-draft' }, resourceVersion: '1'
      },
      data: {
        page: 'home',
        view: JSON.stringify({
          name:    'New',
          widgets: [{
            type: 'widget', colSpan: 12, widget: { kind: 'banner', title: 'one' }
          }]
        })
      },
    }];
    const proposed: { name: string; view: Record<string, unknown> }[] = [];
    const dispatch = jest.fn((action: string, payload?: { resource?: unknown }) => {
      if (action !== 'management/clone') {
        return Promise.resolve(undefined);
      }

      const copy = JSON.parse(JSON.stringify(payload?.resource));

      // Written as the API writes it: the store then holds the next version
      copy.save = () => {
        proposed.push({ name: copy.metadata.name, view: JSON.parse(copy.data.view) });
        maps[0].metadata.resourceVersion = `${ Number(copy.metadata.resourceVersion) + 1 }`;

        return Promise.resolve();
      };

      return Promise.resolve(copy);
    });
    const store = {
      dispatch,
      commit:  jest.fn(),
      getters: {
        'management/schemaFor': () => ({}),
        'management/byId':      (_type: string, id: string) => maps.find((m) => `default/${ m.metadata.name }` === id),
        'management/all':       () => maps,
        'prefs/get':            () => ({}),
      },
    } as unknown as VuexStore;
    const t = ((key: string) => key) as never;
    const views = usePageViews({ page: 'home' }, store, (key: string) => key);
    const actions = useViewActions(views, { page: 'home', title: 'Home' }, store, t, jest.fn().mockResolvedValue(true), ref(null), jest.fn());
    const edit = useEditSession(views, {
      page: 'home', title: 'Home', firstViewName: 'First'
    }, store, t, jest.fn().mockResolvedValue(true));
    const written = (): PageViews | undefined => (dispatch.mock.calls.filter(([action]) => action === 'prefs/set').pop()?.[1] as { value: { home?: PageViews } } | undefined)?.value.home;

    return {
      views, actions, edit, written, proposed, maps
    };
  }

  it('edits a proposal as it is, under its own id, and saves it back into the proposal - not into your account', async() => {
    const {
      views, edit, written, proposed
    } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    expect(views.activeViewId.value).toBe(PROPOSAL);

    edit.renameView('By hand');
    await edit.save();

    expect(proposed.map((p) => [p.name, p.view.name, p.view.id, p.view.draft])).toStrictEqual([['liz-view-new', 'By hand', undefined, undefined]]);
    expect(written()).toBeUndefined();
    expect([views.editing.value, views.activeViewId.value]).toStrictEqual([false, PROPOSAL]);
  });

  it('writes a view of your own started beside it into your account, and the proposal only into the proposal', async() => {
    const {
      views, edit, written, proposed
    } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    edit.renameView('By hand');
    edit.newView();
    await edit.save();

    expect(proposed.map((p) => p.view.name)).toStrictEqual(['By hand']);
    expect(written()?.views.map((v) => [v.name, 'draft' in v])).toStrictEqual([['configurableViews.page.untitled', false]]);
  });

  it('keeps the proposal as it was when the edits are saved as a view of your own, which is no proposal', async() => {
    const {
      views, edit, written, proposed
    } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    edit.renameView('Mine now');
    await edit.saveAsNewView();

    expect(proposed).toStrictEqual([]);
    expect(written()?.views.map((v) => [v.id.startsWith('draft:'), 'draft' in v])).toStrictEqual([[false, false]]);
  });

  it('says so, and keeps the edits, when the proposal was approved or discarded meanwhile', async() => {
    const {
      views, edit, written, maps
    } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    edit.renameView('By hand');
    maps.splice(0);
    await edit.save();

    expect(views.error.value).toBe('configurableViews.drafts.error.gone');
    expect([views.editing.value, views.workingView()?.name]).toStrictEqual([true, 'By hand']);
    expect(written()).toBeUndefined();
  });

  it('does not save over a proposal Liz changed since the edit started, and keeps the edits', async() => {
    const {
      views, edit, written, proposed, maps
    } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    edit.renameView('By hand');
    // Liz writes it again, and the store hears of it
    maps[0].metadata.resourceVersion = '2';
    await edit.save();

    expect(views.error.value).toBe('configurableViews.drafts.error.changed');
    expect([views.editing.value, views.workingView()?.name]).toStrictEqual([true, 'By hand']);
    expect([proposed, written()]).toStrictEqual([[], undefined]);
  });

  it('saves again over its own edit, while still editing, from the version it just wrote', async() => {
    const { views, edit, proposed } = page();

    views.setActiveView(PROPOSAL);
    edit.enterEdit();
    edit.renameView('Once');
    await edit.save({ keepEditing: true });
    edit.renameView('Twice');
    await edit.save({ keepEditing: true });

    expect(views.error.value).toBe('');
    expect(proposed.map((p) => p.view.name)).toStrictEqual(['Once', 'Twice']);
  });

  it('says so when Liz changed a proposal since its tab was shown, and does not rename it', async() => {
    const {
      views, actions, proposed, maps
    } = page();

    // The tab, as shown: the version it was read at
    expect(views.drafts.value[0].draft?.version).toBe('1');
    maps[0].metadata.resourceVersion = '2';
    await actions.renameStoredView(PROPOSAL, 'Renamed');

    expect(views.error.value).toBe('configurableViews.drafts.error.renameChanged');
    expect(proposed).toStrictEqual([]);
  });

  it('renames a proposal from its tab in the proposal itself', async() => {
    const { actions, written, proposed } = page();

    await actions.renameStoredView(PROPOSAL, 'Renamed');

    expect(proposed.map((p) => [p.name, p.view.name])).toStrictEqual([['liz-view-new', 'Renamed']]);
    expect(written()).toBeUndefined();
  });

  it('copies a proposal as a view of your own, no longer a proposal', async() => {
    const { actions, written, proposed } = page();

    await actions.duplicateView(PROPOSAL);

    expect(proposed).toStrictEqual([]);
    expect(written()?.views.map((v) => [v.id.startsWith('draft:'), 'draft' in v])).toStrictEqual([[false, false]]);
  });
});

describe('your copy of a published view', () => {
  const MARKER = 'templates.rancher.io/ai-templating';
  const PUBLISHED = 'cm:liz-view-platform';
  const widget = (title: string) => ({
    type: 'widget', colSpan: 12, widget: { kind: 'banner', title }
  });
  // Liz's view as published: one banner, or two once she changed it
  const before = { name: 'Platform', widgets: [widget('one')] };
  const after = { name: 'Platform', widgets: [widget('one'), widget('two')] };

  // The page with Liz's view as given, and this person's own views for the Home; writes kept to read back
  function page(published: unknown, mine: PageViews | null = null) {
    // No published view: Liz's ConfigMap is gone, as after it is unpublished
    const maps = published === null ? [] : [{
      metadata: {
        name: 'liz-view-platform', namespace: 'default', labels: { [MARKER]: 'true', 'templates.rancher.io/type': 'view' }
      },
      data: { page: 'home', view: JSON.stringify(published) },
    }];
    const prefs: Record<string, unknown> = { 'configurable-views-saved': mine ? { home: JSON.parse(JSON.stringify(mine)) } : {} };
    // A ConfigMap the page creates, as publishing creates the organization's: saved as it is
    const dispatch = jest.fn((action: string, _payload?: unknown) => Promise.resolve(action === 'management/create' ? {
      metadata: {}, data: {}, save: () => Promise.resolve()
    } : undefined));
    const store = {
      dispatch,
      commit:  jest.fn(),
      getters: {
        'management/schemaFor': () => ({}),
        'management/byId':      (_type: string, id: string) => maps.find((m) => `default/${ m.metadata.name }` === id),
        'management/all':       () => maps,
        'prefs/get':            (key: string) => prefs[key] ?? {},
      },
    } as unknown as VuexStore;
    const views = usePageViews({ page: 'home' }, store, (key: string) => key);
    const confirm = jest.fn().mockResolvedValue(false);
    const actions = useViewActions(views, { page: 'home', title: 'Home' }, store, ((key: string) => key) as never, confirm, ref(null), jest.fn());
    const edit = useEditSession(views, {
      page: 'home', title: 'Home', firstViewName: 'First'
    }, store, ((key: string) => key) as never, confirm);
    const written = (): PageViews | undefined => (dispatch.mock.calls.filter(([action]) => action === 'prefs/set').pop()?.[1] as { value: { home?: PageViews } } | undefined)?.value.home;
    // What publishing wrote for everyone: the organization's views in the page's config
    const publishedNow = (): View[] => {
      const made = dispatch.mock.calls.filter(([action]) => action === 'management/create').pop()?.[1] as { data: { home: string } } | undefined;

      return made ? JSON.parse(made.data.home).global.views : [];
    };

    return {
      views, actions, edit, confirm, written, publishedNow, dispatch
    };
  }

  // A copy made of the published view as the page holds it
  const copyMadeOf = (published: unknown, change: Partial<View> = {}): View => ({
    ...copyOf(page(published).views.orgViews.value[0]), id: 'mine', ...change
  } as View);
  const shown = (views: ReturnType<typeof page>['views']) => views.views.value.find((v) => v.id === 'mine') as View & { widgets: unknown[] };

  it('compares what views show, not which view they are', () => {
    const view = page(before).views.orgViews.value[0];

    expect(contentHash({
      ...view, id: 'other', from: 'x', fromHash: 'y'
    } as View)).toBe(contentHash(view));
    expect(contentHash({ ...view, name: 'Renamed' })).not.toBe(contentHash(view));
  });

  it('follows the published view while you have not changed it, under its own id', () => {
    const { views } = page(after, { views: [copyMadeOf(before)], defaultViewId: 'mine' });

    expect(shown(views).widgets).toHaveLength(2);
    expect(shown(views).fromHash).toBe(contentHash(views.orgViews.value[0]));
    expect(views.changedIds.value).toStrictEqual([]);
    expect(views.outdatedIds.value).toStrictEqual([]);
    expect(views.defaultViewId.value).toBe('mine');
  });

  it('stays yours once you changed it, and says the published view changed under it', () => {
    const { views } = page(after, { views: [copyMadeOf(before, { name: 'My platform' })] });

    expect(shown(views).widgets).toHaveLength(1);
    expect(views.outdatedIds.value).toStrictEqual(['mine']);
  });

  it('is only changed, not outdated, when the published view is as it was when you copied it', () => {
    const { views } = page(before, { views: [copyMadeOf(before, { name: 'My platform' })] });

    expect(views.changedIds.value).toStrictEqual(['mine']);
    expect(views.outdatedIds.value).toStrictEqual([]);
  });

  it('asks about a copy made before copies remembered their source, when it differs', () => {
    const legacy = copyMadeOf(before);

    delete legacy.fromHash;
    const { views } = page(after, { views: [legacy] });

    expect(views.outdatedIds.value).toStrictEqual(['mine']);
  });

  it('leaves the stored views as they are when nothing follows', () => {
    const set = { views: [copyMadeOf(before)] };

    expect(followPublished(set, page(before).views.orgViews.value)).toBe(set);
  });

  it('takes the published view on request: same tab, what is published now, following it from then on', async() => {
    const { actions, written } = page(after, { views: [copyMadeOf(before, { name: 'My platform' })] });

    await actions.takePublishedView('mine');

    const mine = written()?.views.find((v) => v.id === 'mine') as View & { widgets: unknown[] };

    expect([mine.name, mine.widgets.length, mine.from]).toStrictEqual(['Platform', 2, PUBLISHED]);
  });

  it('does not count a default set while editing as a change for Cancel to discard: it is saved already', async() => {
    const { views, actions, edit } = page(before, { views: [copyMadeOf(before)] });

    views.setActiveView('mine');
    edit.enterEdit();
    await actions.setDefaultView('mine');

    expect([views.defaultViewId.value, views.dirty.value]).toStrictEqual(['mine', false]);
  });

  it('makes the copy being edited your default, in the draft that Save writes too', async() => {
    const {
      views, actions, edit, written
    } = page(before, { views: [copyMadeOf(before)] });

    views.setActiveView('mine');
    edit.enterEdit();
    (views.workingView() as View).name = 'Changed';
    await actions.setDefaultView('mine');

    expect(views.defaultViewId.value).toBe('mine');
    await edit.save();
    expect(written()?.defaultViewId).toBe(PUBLISHED);
  });

  it('keeps your copy on request: it is then your changes to what is published now', async() => {
    const { actions, written, views } = page(after, { views: [copyMadeOf(before, { name: 'My platform' })] });

    await actions.keepOwnCopy('mine');

    const mine = written()?.views.find((v) => v.id === 'mine');

    expect([mine?.name, mine?.fromHash]).toStrictEqual(['My platform', contentHash(views.orgViews.value[0])]);
  });

  it('remembers what was published after publishing your changes, so the copy follows that view from then on', async() => {
    const { actions, confirm, written } = page(before, { views: [copyMadeOf(before, { name: 'My platform' })] });

    confirm.mockResolvedValueOnce(true);
    await actions.publishView('mine');

    const mine = written()?.views.find((v) => v.id === 'mine') as View;

    expect(mine.fromHash).toBe(contentHash(mine));
  });

  it('publishes the view without your record of what it showed, and remembers it on your copy while editing too', async() => {
    const {
      views, actions, edit, confirm, publishedNow
    } = page(before, { views: [copyMadeOf(before, { name: 'My platform' })] });

    views.setActiveView('mine');
    edit.enterEdit();
    confirm.mockResolvedValueOnce(true);
    await actions.publishView('mine');

    const working = views.working.value?.views.find((v) => v.id === 'mine') as View;

    expect(publishedNow().map((v) => [v.id, v.name, 'fromHash' in v])).toStrictEqual([[PUBLISHED, 'My platform', false]]);
    expect(working.fromHash).toBe(contentHash(working));
  });

  it('drops a copy left as it was when an edit is saved, and keeps the default on the published view', async() => {
    const { views, edit, written } = page(before, { views: [copyMadeOf(before)], defaultViewId: 'mine' });

    views.setActiveView('mine');
    edit.enterEdit();
    await edit.save();

    expect(written()).toStrictEqual({ views: [], defaultViewId: PUBLISHED });
  });

  it('saves the changes to a copy as a view of your own, with no record of the published view', async() => {
    const { views, edit, written } = page(before, { views: [copyMadeOf(before)] });

    views.setActiveView('mine');
    edit.enterEdit();
    (views.workingView() as View).name = 'Changed';
    await edit.saveAsNewView();

    const added = written()?.views.find((v) => v.id !== 'mine') as View;

    expect([added.from, added.fromHash]).toStrictEqual([undefined, undefined]);
  });

  it('keeps a copy you made your default as the default once its view is unpublished', () => {
    const { views } = page(null, { views: [copyMadeOf(before, { name: 'My platform' })], defaultViewId: PUBLISHED });

    expect(views.defaultViewId.value).toBe('mine');
  });

  it('says only that the published view may have changed, before publishing a copy that cannot tell', async() => {
    const legacy = copyMadeOf(before, { name: 'My platform' });

    delete legacy.fromHash;
    const { actions, confirm } = page(after, { views: [legacy] });

    await actions.publishView('mine');

    expect(confirm.mock.calls[0][0].body).toBe('configurableViews.page.publish.bodyDiffers');
  });

  it('warns before publishing a copy whose published view changed since', async() => {
    const { actions, confirm } = page(after, { views: [copyMadeOf(before, { name: 'My platform' })] });

    await actions.publishView('mine');

    expect(confirm.mock.calls[0][0].body).toBe('configurableViews.page.publish.bodyOutdated');
  });

  it('makes a published view your default without copying it, and opens your copy for it when you have one', async() => {
    const { actions, written } = page(before);

    await actions.setDefaultView(PUBLISHED);
    expect(written()).toStrictEqual({ views: [], defaultViewId: PUBLISHED });

    const { views } = page(before, { views: [copyMadeOf(before)], defaultViewId: PUBLISHED });

    expect(views.defaultViewId.value).toBe('mine');
    views.setActiveView(PUBLISHED);
    expect(views.activeViewId.value).toBe('mine');
  });
});

describe('publishing your copy from the editor', () => {
  const MARKER = 'templates.rancher.io/ai-templating';
  const PUBLISHED = 'cm:liz-view-platform';
  const widget = (title: string) => ({
    type: 'widget', colSpan: 12, widget: { kind: 'banner', title }
  });
  const before = { name: 'Platform', widgets: [widget('one'), widget('two')] };

  type Stored = { metadata: { name: string, namespace: string, labels: Record<string, string> }, data: Record<string, string> };
  const lizMap = (view: unknown): Stored => ({
    metadata: {
      name: 'liz-view-platform', namespace: 'default', labels: { [MARKER]: 'true', 'templates.rancher.io/type': 'view' }
    },
    data: { page: 'home', view: JSON.stringify(view) },
  });
  const homeMap = (global: unknown): Stored => ({
    metadata: {
      name: 'templating-home', namespace: 'default', labels: { [MARKER]: 'true', 'templates.rancher.io/type': 'config' }
    },
    data: { home: JSON.stringify({ global }) },
  });

  // The page over what is stored, kept as Rancher keeps it: what is created or saved is there to read back
  function page(stored: Stored[], mine: PageViews | null) {
    const maps = reactive(stored) as Stored[];
    const prefs = reactive<Record<string, unknown>>({ 'configurable-views-saved': mine ? { home: JSON.parse(JSON.stringify(mine)) } : {} });
    const dispatch = jest.fn((action: string, payload?: { key?: string, value?: unknown, metadata?: Stored['metadata'], data?: Stored['data'] }) => {
      if (action === 'management/create') {
        const made = { metadata: payload?.metadata, data: payload?.data } as Stored;

        return Promise.resolve({ ...made, save: () => Promise.resolve(maps.push(made)) });
      }
      if (action === 'prefs/set' && payload?.key) {
        prefs[payload.key] = JSON.parse(JSON.stringify(payload.value));
      }

      return Promise.resolve(undefined);
    });
    const store = {
      dispatch,
      commit:  jest.fn(),
      getters: {
        'management/schemaFor': () => ({}),
        'management/byId':      (_type: string, id: string) => maps.find((m) => `default/${ m.metadata.name }` === id),
        'management/all':       () => maps,
        'prefs/get':            (key: string) => prefs[key] ?? {},
      },
    } as unknown as VuexStore;
    const views = usePageViews({ page: 'home' }, store, (key: string) => key);
    const confirm = jest.fn().mockResolvedValue(true);
    const actions = useViewActions(views, { page: 'home', title: 'Home' }, store, ((key: string) => key) as never, confirm, ref(null), jest.fn());
    const edit = useEditSession(views, {
      page: 'home', title: 'Home', firstViewName: 'First'
    }, store, ((key: string) => key) as never, confirm);
    const saved = (): PageViews => (prefs['configurable-views-saved'] as { home: PageViews }).home;

    return {
      views, actions, edit, saved, maps, dispatch
    };
  }

  it('offers your copy back after taking the published view, and Undo brings it back', async() => {
    const source = page([lizMap(before)], null).views.orgViews.value[0];
    const later = { name: 'Platform', widgets: [widget('one'), widget('two'), widget('three')] };
    const p = page([lizMap(later)], {
      views: [{
        ...copyOf(source), id: 'mine', name: 'My platform'
      } as View]
    });
    const mine = () => p.saved().views.find((v) => v.id === 'mine') as LayoutView;

    expect(p.views.outdatedIds.value).toStrictEqual(['mine']);
    await p.actions.takePublishedView('mine');
    expect([mine().name, mine().widgets.length]).toStrictEqual(['Platform', 3]);

    const offered = p.dispatch.mock.calls.find(([action]) => action === 'growl/success')?.[1] as unknown as { title: string, action: { label: string, run: () => Promise<void> } };

    expect([offered.title, offered.action.label]).toStrictEqual(['configurableViews.outdated.taken', 'configurableViews.bar.undo']);
    await offered.action.run();
    expect([mine().name, mine().widgets.length]).toStrictEqual(['My platform', 2]);
  });

  it('leaves the copy following what was published, after a change to the layout', async() => {
    const source = page([lizMap(before)], null).views.orgViews.value[0];
    const editor = page([lizMap(before)], {
      views: [{
        ...copyOf(source), id: 'mine', name: 'My platform'
      } as View]
    });

    editor.views.setActiveView('mine');
    editor.edit.enterEdit();
    const working = editor.views.workingView() as LayoutView;

    // The first banner made half as wide: the editor rebuilds the widgets, keys in an order of its own
    working.widgets = resizeWidget(working.widgets, working.widgets[0].id, 6, 'wrap');
    await editor.actions.publishView('mine');
    await editor.edit.save();

    // Read back, then someone else adds a widget to the published view
    const global = JSON.parse((editor.maps.find((m) => m.metadata.name === 'templating-home') as Stored).data.home).global as PageViews;
    const readBack = page([lizMap(before), homeMap(global)], editor.saved());

    expect(readBack.views.changedIds.value).toStrictEqual([]);

    const later = { ...global, views: global.views.map((v) => (v.id === PUBLISHED ? { ...v, widgets: [...(v as LayoutView).widgets, widget('three')] } : v)) };
    const after = page([lizMap(before), homeMap(later)], editor.saved());
    // Your copy, or the published view itself when Save dropped a copy that matched it
    const shown = after.views.views.value.find((v) => v.id === 'mine' || v.id === PUBLISHED) as LayoutView;

    expect([after.views.outdatedIds.value, shown.widgets.length]).toStrictEqual([[], 3]);
  });

  it('leaves the copy following what was published, after an edit storage reads back otherwise', async() => {
    const source = page([lizMap(before)], null).views.orgViews.value[0];
    const editor = page([lizMap(before)], {
      views: [{
        ...copyOf(source), id: 'mine', name: 'My platform'
      } as View]
    });

    editor.views.setActiveView('mine');
    editor.edit.enterEdit();
    // A value the editor keeps that storage does not: a subtitle typed, then cleared
    (editor.views.workingView() as LayoutView).widgets[0].widget.subtitle = '';
    await editor.actions.publishView('mine');
    await editor.edit.save();

    const global = JSON.parse((editor.maps.find((m) => m.metadata.name === 'templating-home') as Stored).data.home).global as PageViews;
    const later = { ...global, views: global.views.map((v) => (v.id === PUBLISHED ? { ...v, widgets: [...(v as LayoutView).widgets, widget('three')] } : v)) };
    const after = page([lizMap(before), homeMap(later)], editor.saved());
    const shown = after.views.views.value.find((v) => v.id === 'mine' || v.id === PUBLISHED) as LayoutView;

    expect([after.views.outdatedIds.value, shown.widgets.length]).toStrictEqual([[], 3]);
  });
});
