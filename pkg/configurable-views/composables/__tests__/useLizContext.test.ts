import fs from 'fs';
import path from 'path';
import jsyaml from 'js-yaml';
import {
  computed, effectScope, nextTick, ref, type EffectScope
} from 'vue';
import { createStore } from 'vuex';
import * as uiContext from '@shell/store/ui-context';
import type { VuexStore } from '@shell/types/store/vuex';
import { useLizContext } from '@pkg/configurable-views/composables/useLizContext';
import type { PageViewsState } from '@pkg/configurable-views/composables/usePageViews';
import type { PageKey } from '@pkg/configurable-views/templating/template-engine';
import { isStockView } from '@pkg/configurable-views/templating/view-model';
import type { View } from '@pkg/configurable-views/templating/types';

// The page's text, as the package ships it
const EN = jsyaml.load(fs.readFileSync(path.resolve(__dirname, '../../l10n/en-us.yaml'), 'utf8')) as { configurableViews: Record<string, string> };
const t = ((key: string, args: Record<string, string>) => (key === 'configurableViews.lizContext' ? EN.configurableViews.lizContext.replace(/{(\w+)}/g, (_, name) => args[name]) : key)) as never;

const view = (id: string, name: string, kind?: string) => ({
  id, name, kind, gap: 0, widgets: []
} as unknown as View);

describe('useLizContext', () => {
  let scope: EffectScope;

  afterEach(() => scope?.stop());

  /** A page, with the shell's own page context in its store (or a store without one) */
  function setUp({ page = 'home' as PageKey, title = 'Home', withContext = true } = {}) {
    const views = [
      view('cm:liz-view-platform', 'Platform'), view('built-in-stock', 'Home', 'stock'), view('draft:liz-view-health', 'Health'),
      view('panel-home', 'Stock Dashboard', 'stock'), view('view-mulx6u8jl', 'Rebuilt Home'),
      { ...view('view-mxz0xku81', 'Fleet'), from: 'cm:liz-view-fleet' },
    ];
    const activeViewId = ref(views[0].id);
    const state = {
      loaded:            ref(true),
      templatingEnabled: ref(true),
      editing:           ref(false),
      activeViewId,
      activeView:        computed(() => views.find((v) => v.id === activeViewId.value) || null),
      // The published views' tabs, and which of them are this person's copies with changes of their own
      publishedIds:      ref(['cm:liz-view-platform', 'view-mxz0xku81']),
      changedIds:        ref<string[]>([]),
      activeIsStock:     computed(() => isStockView(views.find((v) => v.id === activeViewId.value))),
    };
    const store = createStore({ modules: withContext ? { 'ui-context': { namespaced: true, ...uiContext } } : {} });
    const dispatch = jest.spyOn(store, 'dispatch');

    scope = effectScope();
    scope.run(() => useLizContext(state as unknown as PageViewsState, { page, title }, store as unknown as VuexStore, t));

    return {
      state, views, dispatch, all: () => store.getters['ui-context/all'] as unknown[]
    };
  }

  // The store's actions answer through promises, and each change waits for the one before it
  const settled = async() => {
    await nextTick();
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  };

  it('tells Liz the Home and the view open on it, with its name for the tooltip', async() => {
    const { all } = setUp();

    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'cm:liz-view-platform', description: 'Home view: Platform', icon: 'icon-home'
    }]);
  });

  it('names a cluster\'s dashboard with a tag of its own', async() => {
    const { all } = setUp({ page: 'clusterDashboard', title: 'Cluster Dashboard' });

    await settled();

    expect(all()).toStrictEqual([{
      tag: 'cluster-dashboard-view', value: 'cm:liz-view-platform', description: 'Cluster Dashboard view: Platform', icon: 'icon-dashboard'
    }]);
  });

  it('follows the open view in the same item, Rancher\'s own page and a proposal included', async() => {
    const { state, all, dispatch } = setUp();

    await settled();
    state.activeViewId.value = 'built-in-stock';
    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'built-in-stock', description: 'Home view: Home', icon: 'icon-home'
    }]);

    state.activeViewId.value = 'draft:liz-view-health';
    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'draft:liz-view-health', description: 'Home view: Health', icon: 'icon-home'
    }]);
    expect(dispatch.mock.calls.map(([action]) => action)).toStrictEqual(['ui-context/add', 'ui-context/update', 'ui-context/update']);
  });

  it('names Rancher\'s own page the same whatever id its tab has, and any other view by its own id', async() => {
    const { state, all } = setUp();

    state.activeViewId.value = 'panel-home';
    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'built-in-stock', description: 'Home view: Stock Dashboard', icon: 'icon-home'
    }]);

    state.activeViewId.value = 'view-mulx6u8jl';
    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'view-mulx6u8jl', description: 'Home view: Rebuilt Home', icon: 'icon-home'
    }]);
  });

  it('names your copy of a published view as the published one, which is all she can read, until you change it', async() => {
    const { state, all } = setUp();
    const sent = async() => {
      await settled();

      return (all() as { value: string }[]).map(({ value }) => value);
    };

    state.activeViewId.value = 'view-mxz0xku81';
    expect(await sent()).toStrictEqual(['cm:liz-view-fleet']);

    state.changedIds.value = ['view-mxz0xku81'];
    expect(await sent()).toStrictEqual(['view-mxz0xku81']);

    // Unpublished since: the copy is a view of your own
    state.changedIds.value = [];
    state.publishedIds.value = [];
    expect(await sent()).toStrictEqual(['view-mxz0xku81']);
  });

  it('keeps one item when the view changes before the shell has answered the first add', async() => {
    const { state, all } = setUp();

    state.activeViewId.value = 'built-in-stock';
    await settled();

    expect(all()).toStrictEqual([{
      tag: 'home-view', value: 'built-in-stock', description: 'Home view: Home', icon: 'icon-home'
    }]);
  });

  it.each([
    ['while the page loads', 'loaded'],
    ['when the views are switched off', 'templatingEnabled'],
  ] as const)('says nothing %s, and speaks once it can', async(_, flag) => {
    const { state, all } = setUp();

    await settled();
    state[flag].value = false;
    await settled();

    expect(all()).toStrictEqual([]);

    state[flag].value = true;
    await settled();

    expect(all()).toHaveLength(1);
  });

  it('says nothing while the editor is open, whose copy of a published view has an id of its own', async() => {
    const { state, all } = setUp();

    await settled();
    state.editing.value = true;
    state.activeViewId.value = 'view-mulx6u8jl';
    await settled();

    expect(all()).toStrictEqual([]);

    state.editing.value = false;
    state.activeViewId.value = 'cm:liz-view-platform';
    await settled();

    expect(all()).toStrictEqual([expect.objectContaining({ value: 'cm:liz-view-platform' })]);
  });

  it('takes its item away when the page goes, even before the shell answered', async() => {
    const { all } = setUp();

    scope.stop();
    await settled();

    expect(all()).toStrictEqual([]);
  });

  it('does nothing on a Rancher without the page context', async() => {
    const { dispatch } = setUp({ withContext: false });

    await settled();

    expect(dispatch).not.toHaveBeenCalled();
  });
});
