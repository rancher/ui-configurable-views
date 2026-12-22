import { computed, onScopeDispose, watch } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import type { I18n } from '@shell/composables/useI18n';
import { PAGE_HOME, type PageKey } from '../templating/template-engine';
import { BUILT_IN_STOCK_ID } from '../templating/view-model';
import type { View } from '../templating/types';
import type { PageViewsState } from './usePageViews';

// Tells Liz which page is open, and which of its views: one item in the shell's page context, which
// her chat shows as a chip under its input and sends with every prompt, as `<tag>:<view id>`. The
// views builder's instructions read it (see "THE PAGE YOU ARE ON" in views-builder.aiagentconfig.yaml),
// so "change this view" or "add the failing pods here" need no name.
//
// The tag names the page; the value is the open view's id, which also says what kind of view it is:
//   cm:<ConfigMap>       a view Liz built, published
//   draft:<ConfigMap>    a view Liz proposed, not approved yet
//   built-in-stock       Rancher's own page - whatever id its tab has: a stock view that was saved,
//                        published or copied has an id of its own, which would not tell her
//   anything else        a view published from the editor, or this person's own
// This person's copy of a published view goes out as the published one until they change it: it shows the
// same, and Liz can read only what is published. A view they published themselves has one id for both, so
// after a change she reads the published version, and her instructions have her say so.
// Her chat drops a value with whitespace in it, so the view's name only goes in the description - the
// chip's tooltip.
//
// Through the store's own actions rather than the v-ui-context directive: the directive registers its
// value once, when its element mounts, and the open view changes under a page that stays. Rancher's
// own page is also rendered with nothing around it (see showsStockPage), so there is no element of
// ours to carry it.

/** The context tag for each page */
export const LIZ_CONTEXT_TAGS: Record<PageKey, string> = {
  home:             'home-view',
  clusterDashboard: 'cluster-dashboard-view',
};

/** One item of the shell's page context */
export interface LizContextItem {
  tag: string;
  value: string;
  description: string;
  icon: string;
}

const MODULE = 'ui-context';

export function useLizContext(pageViews: PageViewsState, props: { page: PageKey; title: string }, store: VuexStore, t: I18n['t']): void {
  // A Rancher without the page context has nothing to send it to
  if (!store.hasModule?.(MODULE)) {
    return;
  }

  const readableId = (view: View): string => {
    const unchangedCopy = view.from && pageViews.publishedIds.value.includes(view.id) && !pageViews.changedIds.value.includes(view.id);

    return unchangedCopy ? view.from as string : view.id;
  };

  // Nothing while the page is loading or the views are switched off, and nothing while the editor is
  // open: what it shows is not saved - a new view, or the editor's own copy of a published one, under
  // an id of its own - so there is nothing of it for Liz to read
  const item = computed<LizContextItem | null>(() => {
    const view = pageViews.activeView.value;

    if (!pageViews.loaded.value || !pageViews.templatingEnabled.value || !view || pageViews.editing.value) {
      return null;
    }

    return {
      tag:         LIZ_CONTEXT_TAGS[props.page],
      value:       pageViews.activeIsStock.value ? BUILT_IN_STOCK_ID : readableId(view),
      description: t('configurableViews.lizContext', { page: props.title, name: view.name }, true),
      icon:        props.page === PAGE_HOME ? 'icon-home' : 'icon-dashboard',
    };
  });

  // The shell's id for our item, while it has one. The store's actions answer asynchronously, so each
  // change waits for the one before it: an update never runs before the add it updates.
  let id: string | null = null;
  let queue: Promise<void> = Promise.resolve();

  const run = (step: () => Promise<void>) => {
    // The context is an extra: a failure here never reaches the page
    queue = queue.then(step).catch(() => undefined);
  };

  const remove = async() => {
    if (id) {
      const old = id;

      id = null;
      await store.dispatch(`${ MODULE }/remove`, old);
    }
  };

  watch(item, (next) => run(async() => {
    if (!next) {
      await remove();
    } else if (id) {
      await store.dispatch(`${ MODULE }/update`, { id, context: { ...next } });
    } else {
      id = await store.dispatch<string>(`${ MODULE }/add`, { ...next });
    }
  }), { immediate: true });

  onScopeDispose(() => run(remove));
}
