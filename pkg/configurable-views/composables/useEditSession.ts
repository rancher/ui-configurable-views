import { computed, ref, watch } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import type { I18n } from '@shell/composables/useI18n';
import { saveView, type PageKey } from '../templating/template-engine';
import { DEFAULT_GAP, newId, newLayoutView, isStockView } from '../templating/view-model';
import { stockWidgets, stockView } from '../templating/stock-layouts';
import { clone, copyOf, viewContent, type PageViewsState } from './usePageViews';
import type { ConfirmOptions } from './useConfirm';
import { showViewBar } from './useViewBarVisibility';
import type { View, PageViews } from '../templating/types';

// A starting point that is no saved view: Rancher's own page, rebuilt from widgets.
const STOCK_START = 'stock-page';
/** The starting point a view from Liz has: hers, as she made it. */
const LIZ_START = 'liz-view';

/**
 * Editing a page's views: the DRAFT, and the way in and out of it.
 *
 * Edits are a draft - nothing is written until Save. The draft is always YOUR views: editing a
 * published view forks it into your account first, so an edit can never change what the organization
 * sees by accident.
 */
export function useEditSession(
  pageViews: PageViewsState,
  props: { page: PageKey; title: string; firstViewName: string },
  store: VuexStore,
  t: I18n['t'],
  confirm: (options: ConfirmOptions) => Promise<boolean>,
) {
  const {
    editing, working, savedBaseline, activeViewId, pinnedView, selectedNodeId, newViewId, startedFrom,
    settingsNodeId, saving, drawerOpen, error, orgViews, activeView, views, dirty,
  } = pageViews;

  /** The new view in the editor that Liz made, as she made it, until it is saved or dropped. */
  const lizView = ref<View | null>(null);

  /**
   * With nothing of yours to edit - no views on this page, and the one showing is Rancher's own or
   * the organization's - a first view is started for you. Not when a new view is about to be made
   * anyway: that is the view you are starting, and seeding one as well left an empty extra behind.
   */
  function enterEdit({ seedFirst = true } = {}): void {
    error.value = '';

    const draft = pageViews.userDraft();
    const active = activeView.value;

    working.value = draft;

    if (active?.org) {
      const fork = copyOf(active);

      draft.views.push(fork);
      pageViews.setActiveView(fork.id);
    } else if (seedFirst && !draft.views.length) {
      const first = newLayoutView(props.firstViewName);

      draft.views.push(first);
      pageViews.setActiveView(first.id);
    }

    savedBaseline.value = JSON.stringify(draft);
    editing.value = true;
    drawerOpen.value = true;
    selectedNodeId.value = null;
  }

  async function leaveEdit(): Promise<void> {
    lizView.value = null;
    editing.value = false;
    working.value = null;
    savedBaseline.value = null;
    newViewId.value = null;
    startedFrom.value = '';
    selectedNodeId.value = null;
    settingsNodeId.value = null;
    pageViews.syncActiveView();
  }

  async function cancelEdit(): Promise<void> {
    if (dirty.value && !await confirm({
      title:  t('configurableViews.page.discard.title'),
      body:   t('configurableViews.page.discard.body'),
      action: t('configurableViews.page.discard.action'),
      danger: true,
    })) {
      return;
    }

    await leaveEdit();
  }

  /**
   * A fork that still matches the published view it came from is not a decision you made — it is just
   * where the editor had to put the draft. Saving it would leave a duplicate in the bar forever, so
   * those are dropped on the way out.
   */
  function pruneUntouchedForks(draft: PageViews): void {
    const sources = new Map(orgViews.value.map((p) => [p.id, viewContent(p)]));
    // Each dropped copy, and the published view it mirrored
    const dropped = new Map<string, string>();

    draft.views = draft.views.filter((view) => {
      const untouched = !!view.from && sources.get(view.from) === viewContent(view);

      if (untouched) {
        dropped.set(view.id, view.from as string);
      }

      return !untouched;
    });

    // Looking at one that just went? Fall back to the published view it mirrored.
    if (activeViewId.value && dropped.has(activeViewId.value)) {
      activeViewId.value = null;
      pinnedView.value = false;
    }
    // A default that named one names the published view instead, which it stood in for
    if (draft.defaultViewId && dropped.has(draft.defaultViewId)) {
      draft.defaultViewId = dropped.get(draft.defaultViewId);
    }
  }

  /** Write the draft to your account. */
  async function save({ keepEditing = false } = {}): Promise<void> {
    const draft = working.value;

    if (!draft) {
      return;
    }

    saving.value = true;
    error.value = '';

    // Liz's view, kept: the bar is how its owner gets back to it
    const keptFromLiz = !!lizView.value && draft.views.some((view) => view.id === lizView.value?.id);

    try {
      pruneUntouchedForks(draft);
      await saveView(store, 'user', draft, props.page);
      savedBaseline.value = JSON.stringify(draft);
      newViewId.value = null;
      startedFrom.value = '';
      lizView.value = null;

      if (keptFromLiz) {
        showViewBar(store);
      }

      if (!keepEditing) {
        await leaveEdit();
      }
    } catch (e) {
      error.value = (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  /** Keep the view you started from as it was, and save your changes as a view of their own. */
  async function saveAsNewView(): Promise<void> {
    const draft = working.value;
    const view = pageViews.workingView();

    if (!draft || !view || savedBaseline.value === null) {
      return;
    }

    const copy: View = {
      ...clone(view), id: newId('view'), name: t('configurableViews.page.copyName', { name: view.name }, true)
    };

    delete copy.from;
    delete copy.fromHash;

    // The original goes back to how it was saved; the copy carries the edits.
    const original = (JSON.parse(savedBaseline.value) as PageViews).views.find((p) => p.id === view.id);

    if (original) {
      Object.assign(view, clone(original));
    } else {
      draft.views = draft.views.filter((p) => p.id !== view.id);
    }

    draft.views.push(copy);
    pageViews.setActiveView(copy.id);

    await save();
  }

  /** The name typed into the bar while editing. */
  function renameView(name: string): void {
    const view = pageViews.workingView();

    if (view) {
      view.name = name;
    }
  }

  /**
   * A new view starts empty. The starting points on it (see startFrom) put Rancher's own page or a copy
   * of another view on it instead.
   */
  function newView(view: View = newLayoutView(t('configurableViews.page.untitled'))): void {
    if (!editing.value) {
      enterEdit({ seedFirst: false });
    }

    const draft = working.value;

    if (!draft) {
      return;
    }

    draft.views.push(view);
    pageViews.setActiveView(view.id);
    newViewId.value = view.id;
    startedFrom.value = '';
  }

  // A view Liz made for this person, from her answer (see liz-messages): a new view in the editor, as if they had
  // started it, so their own Save keeps it in their views and Cancel leaves nothing behind. Kept, it turns the
  // views bar on (see save).
  watch(pageViews.offered, (view) => {
    if (!view) {
      return;
    }

    pageViews.offered.value = null;
    newView(clone(view));
    startedFrom.value = t('configurableViews.page.fromLiz');
    lizView.value = clone(view);
  }, { immediate: true });

  const stockStartLabel = computed(() => t('configurableViews.sidebar.startStock', { page: props.title }));

  // The starting points a brand-new view offers: empty, Rancher's own page as widgets, or a copy of
  // any view you already have.
  const startingPoints = computed(() => [
    ...(lizView.value ? [{ id: LIZ_START, label: t('configurableViews.page.lizStart') }] : []),
    { id: STOCK_START, label: stockStartLabel.value },
    ...views.value
      .filter((p) => p.id !== newViewId.value && !isStockView(p))
      .map((p) => ({ id: p.id, label: t('configurableViews.page.copyOf', { name: p.name }) })),
  ]);

  /** The starting-point chips on a brand-new view: swap what it was seeded with. */
  function startFrom(sourceId: string): void {
    const view = pageViews.workingLayout();

    if (!view) {
      return;
    }

    // Back to Liz's view as she made it, after trying another starting point
    if (sourceId === LIZ_START && lizView.value && !isStockView(lizView.value)) {
      view.widgets = clone(lizView.value.widgets);
      view.gap = lizView.value.gap;
      startedFrom.value = t('configurableViews.page.fromLiz');
      selectedNodeId.value = null;

      return;
    }

    if (sourceId === STOCK_START) {
      view.widgets = stockWidgets(props.page, t);
      Object.assign(view, stockView(props.page));
      startedFrom.value = stockStartLabel.value;

      return;
    }

    const source = sourceId ? views.value.find((p) => p.id === sourceId) : null;
    const layout = source && !isStockView(source) ? source : null;

    view.widgets = layout ? clone(layout.widgets) : [];
    view.gap = layout?.gap ?? DEFAULT_GAP;
    startedFrom.value = source ? source.name : '';
    selectedNodeId.value = null;
  }

  return {
    enterEdit,
    leaveEdit,
    cancelEdit,
    save,
    saveAsNewView,
    renameView,
    newView,
    startingPoints,
    startFrom,
  };
}
