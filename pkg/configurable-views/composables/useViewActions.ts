import type { Ref } from 'vue';
import type { VuexStore } from '@shell/types/store/vuex';
import type { I18n } from '@shell/composables/useI18n';
import {
  saveView, deleteGeneratedView, isGeneratedView, approveDraft, discardDraft, saveDraft, DraftError, type PageKey
} from '../templating/template-engine';
import {
  newId, newLayoutView, isStockView, BUILT_IN_STOCK_ID, orderKeyOf
} from '../templating/view-model';
import { stockWidgets, stockView } from '../templating/stock-layouts';
import { clone, contentHash, copyOf, type PageViewsState } from './usePageViews';
import type { ConfirmOptions } from './useConfirm';
import type { View, PageViews } from '../templating/types';

/** What the actions ask of the bar: to bring a tab into sight, and to open one's name for typing. */
interface BarControls {
  focusTab(id: string, toEnd?: boolean): void;
  openRename(id: string): void;
}

/** Longer than a growl's usual 5s: it is the only way back */
const UNDO_TIMEOUT = 10000;

/**
 * The bar's actions on a view, from its menu: rename, duplicate, make it your default, reorder,
 * publish, unpublish and delete - each written straight through (there is no draft outside the
 * editor). A delete is done at once and offered back for a while.
 */
export function useViewActions(
  pageViews: PageViewsState,
  props: { page: PageKey; title: string },
  store: VuexStore,
  t: I18n['t'],
  confirm: (options: ConfirmOptions) => Promise<boolean>,
  bar: Ref<BarControls | null>,
  leaveEdit: () => Promise<void>,
) {
  const {
    editing, working, savedBaseline, activeViewId, pinnedView, saving, error, scopes, orgIds, orgViews, outdatedIds, views,
  } = pageViews;

  /** What Liz proposed, renamed: in the proposal itself, which stays one. */
  async function renameProposal(view: View, name: string): Promise<void> {
    saving.value = true;
    error.value = '';

    try {
      await saveDraft(store, view.id, { ...clone(view), name });
    } catch (e) {
      error.value = e instanceof DraftError ? t(`configurableViews.drafts.error.${ e.reason === 'changed' ? 'renameChanged' : 'gone' }`) : (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  /** Renamed in place on its tab. What Liz proposed is renamed in the proposal itself. */
  async function renameStoredView(id: string, name: string): Promise<void> {
    const view = pageViews.viewById(id);

    if (!view || isStockView(view)) {
      return;
    }

    if (view.draft) {
      await renameProposal(view, name);

      return;
    }

    const draft = pageViews.userDraft();
    const ownId = pageViews.ownCopy(draft, view);
    const mine = draft.views.find((p) => p.id === ownId);

    if (mine) {
      mine.name = name;
    }

    await pageViews.persist(draft, activeViewId.value === id ? ownId : activeViewId.value);
  }

  /** The copy lands in front of you with its name open for typing, as a copied table view does. */
  async function duplicateView(id: string): Promise<void> {
    const source = pageViews.viewById(id);

    if (!source) {
      return;
    }

    const draft = pageViews.userDraft();
    const name = t('configurableViews.page.copyName', { name: source.name }, true);
    // A copy of Rancher's own page is the page rebuilt from widgets, so there is something to change
    const copy: View = isStockView(source) ? {
      ...newLayoutView(name), ...stockView(props.page), widgets: stockWidgets(props.page, t)
    } : {
      ...clone(source), id: newId('view'), name
    };

    delete copy.org;
    delete copy.from;
    delete copy.fromHash;
    // A copy of what Liz proposed is a view of your own, not a second proposal
    delete copy.draft;
    draft.views.push(copy);

    await pageViews.persist(draft, copy.id);
    bar.value?.focusTab(copy.id, true);
    bar.value?.openRename(copy.id);
  }

  /**
   * Your default is the view the page opens on. Picking Rancher's own page is how to go back to none.
   * A published view is not copied for it: your default names the published view, so it keeps following
   * it - and your copy of it, while you have one, stands in for it.
   */
  async function setDefaultView(id: string): Promise<void> {
    const view = pageViews.viewById(id);

    if (!view) {
      return;
    }

    const draft = pageViews.userDraft();
    const named = view.id === BUILT_IN_STOCK_ID ? undefined : (view.from && orgIds.value.has(view.from) ? view.from : view.id);
    const setDefault = (set: PageViews | null): void => {
      if (!set) {
        return;
      }
      if (named) {
        set.defaultViewId = named;
      } else {
        delete set.defaultViewId;
      }
    };

    // While editing, the draft being edited is what Save writes: it takes the default too. So does what
    // the editor counts as saved, as the default is saved now - it is not a change for Cancel to discard.
    setDefault(draft);
    if (editing.value) {
      setDefault(working.value);
      if (savedBaseline.value !== null) {
        const baseline = JSON.parse(savedBaseline.value) as PageViews;

        setDefault(baseline);
        savedBaseline.value = JSON.stringify(baseline);
      }
    }
    await pageViews.persist(draft, activeViewId.value);
  }

  /** The order the tabs were dragged into, by the key each view keeps its place by. */
  async function reorderViews(ids: string[]): Promise<void> {
    const draft = pageViews.userDraft();

    draft.order = ids.map(pageViews.viewById).filter((view): view is View => !!view).map((view) => orderKeyOf(view, orgIds.value));
    await pageViews.persist(draft, activeViewId.value);
  }

  /**
   * After publishing, YOUR copy becomes a fork of the view you just published, and remembers what it
   * showed - your copy's own content, now everyone's - so it follows that view from now on.
   *
   * Without this the bar would show the same view twice — once as yours, once as the organization's —
   * which is not two views, it is one view and its shadow. And a copy whose changes were just published
   * would still remember the view as it was before, and take the publish for someone else's change.
   */
  async function linkToPublished(source: View, publishedId: string): Promise<void> {
    if (source.org || (source.from === publishedId && source.fromHash === contentHash(source))) {
      return;
    }

    if (editing.value) {
      const view = pageViews.workingView();

      if (view) {
        view.from = publishedId;
        view.fromHash = contentHash(view);
      }

      return;
    }

    const draft = scopes.value.user ? clone(scopes.value.user) : null;
    const mine = draft?.views.find((p) => p.id === source.id);

    if (draft && mine) {
      mine.from = publishedId;
      mine.fromHash = contentHash(mine);
      await saveView(store, 'user', draft, props.page);
    }
  }

  /**
   * Publish the view to everyone. It joins the organization's scope, which is the only thing on this
   * page that is not personal — so it asks first.
   */
  async function publishView(id: string): Promise<void> {
    const source = editing.value && id === activeViewId.value ? pageViews.workingView() : pageViews.viewById(id);

    // A copy whose published view changed since it was made would put those changes back as they were.
    // One made before copies remembered their source cannot tell: it may have.
    const outdatedCopy = !!source && outdatedIds.value.includes(source.id);
    const body = outdatedCopy ? (source?.fromHash ? 'bodyOutdated' : 'bodyDiffers') : 'body';

    if (!source || isStockView(source) || !await confirm({
      title:  t('configurableViews.page.publish.title'),
      body:   t(`configurableViews.page.publish.${ body }`, { name: source.name, page: props.title }, true),
      action: t('configurableViews.page.publish.action'),
    })) {
      return;
    }

    const org: PageViews = scopes.value.global ? clone(scopes.value.global) : { views: [] };
    const published: View = { ...clone(source), id: source.from || source.id };

    delete published.org;
    delete published.from;
    delete published.fromHash;

    const at = org.views.findIndex((p) => p.id === published.id || p.name === published.name);

    if (at >= 0) {
      org.views.splice(at, 1, published);
    } else {
      org.views.push(published);
    }

    saving.value = true;
    error.value = '';

    try {
      await saveView(store, 'global', org, props.page);
      await linkToPublished(source, published.id);
    } catch (e) {
      error.value = (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  /**
   * Take a view back out of the organization scope. It is everyone's, so it asks first. Any personal
   * fork of it stays, and simply stops being a fork: its `from` now points at nothing, which reads as
   * a plain personal view.
   *
   * Whether this is ALLOWED is not decided here: publishing writes the same ConfigMap with no check of
   * its own, so a check here would only be a suggestion. The write goes to the API and its RBAC
   * answers — a user who may not remove it gets that back as the error below.
   */
  async function unpublishView(id: string): Promise<void> {
    const view = pageViews.viewById(id);
    const orgId = view?.org ? view.id : view?.from;

    if (!view || isStockView(view) || !orgId || !orgIds.value.has(orgId) || !await confirm({
      title:  t('configurableViews.page.unpublish.title'),
      body:   t('configurableViews.page.unpublish.body', { name: view.name }, true),
      action: t('configurableViews.page.unpublish.action'),
      danger: true,
    })) {
      return;
    }

    saving.value = true;
    error.value = '';

    try {
      // The organization's own copy goes - and, for a view Liz built, its ConfigMap too: a published copy of
      // it stands in for it under the same id, so removing only the copy would bring Liz's original back.
      const global = scopes.value.global;

      if (global?.views.some((p) => p.id === orgId)) {
        const org: PageViews = clone(global);

        org.views = org.views.filter((p) => p.id !== orgId);
        await saveView(store, 'global', org.views.length ? org : null, props.page);
      }
      if (isGeneratedView(orgId)) {
        await deleteGeneratedView(store, orgId);
      }

      if (view.org) {
        activeViewId.value = null;
        pinnedView.value = false;
      }
      pageViews.syncActiveView();
    } catch (e) {
      error.value = (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  // ---- delete, and undo ----

  /**
   * Deleted at once and offered back, rather than confirmed first. Undo restores its place and whether
   * it was your default. A published view is not deleted but unpublished (see unpublishView).
   */
  async function deleteView(id: string): Promise<void> {
    const target = pageViews.viewById(id);

    if (!target || isStockView(target)) {
      return;
    }

    if (target.org) {
      await unpublishView(id);

      return;
    }

    // Deleting the view being edited: its edits go with it, and one never saved is simply dropped
    if (editing.value) {
      await leaveEdit();
    }

    const before = pageViews.userDraft();
    const at = before.views.findIndex((p) => p.id === id);

    if (at < 0) {
      return;
    }

    const removed = before.views[at];
    const wasDefault = before.defaultViewId === id;
    const wasActive = activeViewId.value === id;
    // Taken before the view goes: the tab to its left, or to its right when it was the first
    const list = views.value;
    const index = list.findIndex((p) => p.id === id);
    const neighbour = list[index > 0 ? index - 1 : index + 1];
    const draft = clone(before);

    draft.views.splice(at, 1);
    if (wasDefault) {
      delete draft.defaultViewId;
    }

    await pageViews.persist(draft, wasActive ? neighbour?.id || null : activeViewId.value);

    if (neighbour) {
      bar.value?.focusTab(neighbour.id);
    }

    store.dispatch('growl/success', {
      title:   t('configurableViews.bar.deleted'),
      message: t('configurableViews.bar.deletedMessage', { name: removed.name }, true),
      timeout: UNDO_TIMEOUT,
      action:  {
        label: t('configurableViews.bar.undo'),
        run:   async() => {
          const now = pageViews.userDraft();

          now.views.splice(Math.min(at, now.views.length), 0, removed);

          if (wasDefault) {
            now.defaultViewId = removed.id;
          }

          await pageViews.persist(now, wasActive ? removed.id : activeViewId.value);
        },
      },
    });
  }

  // ---- what Liz proposed ----

  /**
   * Publish what Liz proposed: a new view for everyone, or her change to one of her views. Everyone's
   * from then on, so it asks first, as publishing does. The published view opens.
   */
  async function approveDraftView(id: string): Promise<void> {
    const view = pageViews.viewById(id);

    if (!view?.draft) {
      return;
    }

    // The title names the view too ("Replace “Platform”?"), so both get the same values
    const kind = view.draft.replaces ? 'approveChange' : 'approve';
    const values = {
      name: view.name, target: view.draft.replacesName || view.name, page: props.title
    };

    if (!await confirm({
      title:  t(`configurableViews.drafts.${ kind }.title`, values),
      body:   t(`configurableViews.drafts.${ kind }.body`, values, true),
      action: t('configurableViews.drafts.approve.action'),
    })) {
      return;
    }

    saving.value = true;
    error.value = '';

    try {
      const published = await approveDraft(store, id);

      pageViews.settleDraft(view);
      pageViews.setActiveView(published);
    } catch (e) {
      error.value = e instanceof DraftError ? t(`configurableViews.drafts.error.${ e.reason }`) : (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  /** Throw away what Liz proposed. Nothing else changes, so it only asks because it cannot be undone. */
  async function discardDraftView(id: string): Promise<void> {
    const view = pageViews.viewById(id);

    if (!view?.draft || !await confirm({
      title:  t('configurableViews.drafts.discard.title'),
      body:   t('configurableViews.drafts.discard.body', { name: view.name }, true),
      action: t('configurableViews.drafts.discard.action'),
      danger: true,
    })) {
      return;
    }

    saving.value = true;
    error.value = '';

    try {
      await discardDraft(store, id);
      pageViews.settleDraft(view);
      activeViewId.value = null;
      pinnedView.value = false;
      pageViews.syncActiveView();
    } catch (e) {
      error.value = (e as Error)?.message || String(e);
    } finally {
      saving.value = false;
    }
  }

  // ---- your copy, when the published view changed under it ----

  /** Your copy and the published view it came from, when it is one of yours that is out of date. */
  function outdated(id: string): { draft: PageViews, mine: View, source: View } | null {
    const draft = pageViews.userDraft();
    const mine = draft.views.find((p) => p.id === id);
    const source = mine?.from ? orgViews.value.find((p) => p.id === mine.from) : undefined;

    return mine && source && outdatedIds.value.includes(id) ? {
      draft, mine, source
    } : null;
  }

  /**
   * Take the published view: your copy shows it again, and follows it from now on. Same tab, same place.
   * Your changes to the copy go at once and are offered back for a while, as a deleted view is.
   */
  async function takePublishedView(id: string): Promise<void> {
    const found = outdated(id);

    if (!found) {
      return;
    }

    const { draft, mine, source } = found;
    const yours = clone(mine);

    draft.views.splice(draft.views.indexOf(mine), 1, copyOf(source, mine.id));
    await pageViews.persist(draft, activeViewId.value);

    store.dispatch('growl/success', {
      title:   t('configurableViews.outdated.taken'),
      message: t('configurableViews.outdated.takenMessage', { name: yours.name }, true),
      timeout: UNDO_TIMEOUT,
      action:  {
        label: t('configurableViews.bar.undo'),
        run:   async() => {
          const now = pageViews.userDraft();
          const at = now.views.findIndex((p) => p.id === yours.id);

          if (at >= 0) {
            now.views.splice(at, 1, yours);
            await pageViews.persist(now, activeViewId.value);
          }
        },
      },
    });
  }

  /** Keep your copy: it is yours, as it is, and publishing it is publishing your changes. */
  async function keepOwnCopy(id: string): Promise<void> {
    const found = outdated(id);

    if (!found) {
      return;
    }

    found.mine.fromHash = contentHash(found.source);
    await pageViews.persist(found.draft, activeViewId.value);
  }

  return {
    takePublishedView,
    keepOwnCopy,
    renameStoredView,
    duplicateView,
    setDefaultView,
    reorderViews,
    publishView,
    unpublishView,
    deleteView,
    approveDraftView,
    discardDraftView,
  };
}
