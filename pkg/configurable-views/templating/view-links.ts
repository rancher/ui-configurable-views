// Links to a VIEW: a configurable page's URL with `?view=<id>`, which opens that view (see usePageViews).
// Liz links to what she built that way - "Open the proposal" - and her chat opens every link of a message
// in a new browser tab, a second Rancher, rather than moving the one the person is in. So a click on a
// link to a view is taken here, wherever it is, and followed in place, as Rancher's own links are: the
// page is the one the link names, with the view's tab open on it.
//
// A click meant for a new tab - with Cmd/Ctrl, Shift or Alt held, or another button than the main one -
// is left to the browser, as is any other link. So is any click while a view is being edited: moving the
// page would drop the unsaved edit, which a new tab keeps.
//
// A WORKAROUND, to remove once Liz's chat can open a link in place itself - asked of rancher-ai-ui in
// https://github.com/rancher/rancher-ai-ui/issues/399 (preferred there: a reply carries a route action, so
// the agent chooses). Until then it takes over a link to a view anywhere in Rancher, not only in her replies.

/** The pages a link can open a view on: the Home, and a cluster's dashboard, by their routes' names. */
const VIEW_PAGES = ['home', 'c-cluster-explorer'];

/**
 * Where Rancher is served, which Liz writes her links under (see views-builder.aiagentconfig.yaml). A
 * dashboard served at the root - the dev server - has no such base, and there it is taken off the link.
 */
const RANCHER_BASE = '/dashboard';

/** What this needs of Rancher's router. */
export interface LinkRouter {
  options?: { history?: { base?: string } };
  resolve(to: string): { name?: unknown };
  push(to: string): Promise<unknown>;
}

/**
 * Where in Rancher a link goes - its path under the router's base, with its query - when it is a link to a
 * view on a configurable page of the Rancher it is in. Anything else is null.
 */
export function viewLinkTarget(href: string, router: LinkRouter, origin: string): string | null {
  let url: URL;

  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }

  if (url.origin !== origin || !url.searchParams.get('view')) {
    return null;
  }

  // The path as the router has it: without the base Rancher is served under, or, with none, the one a
  // link is written for
  const routerBase = (router.options?.history?.base || '').replace(/\/+$/, '');
  const base = routerBase || (url.pathname.startsWith(`${ RANCHER_BASE }/`) ? RANCHER_BASE : '');

  if (base && url.pathname !== base && !url.pathname.startsWith(`${ base }/`)) {
    return null;
  }

  const to = `${ url.pathname.slice(base.length) || '/' }${ url.search }${ url.hash }`;

  return VIEW_PAGES.includes(String(router.resolve(to)?.name)) ? to : null;
}

/**
 * Follow links to a view in place from now on - while `inPlace` says so, as it does not while a view is
 * being edited. Returns what stops it. Without a router to follow them, they stay as they are.
 */
export function followViewLinks(router: LinkRouter | null | undefined, inPlace: () => boolean = () => true): () => void {
  if (typeof router?.resolve !== 'function' || typeof router.push !== 'function' || typeof document === 'undefined') {
    return () => undefined;
  }

  // Before the link's own handlers, as a chat may stop a click from going any further
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !inPlace()) {
      return;
    }

    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    const to = link && !link.hasAttribute('download') ? viewLinkTarget(link.href, router, window.location.origin) : null;

    if (!to) {
      return;
    }

    event.preventDefault();
    router.push(to).catch(() => undefined);
  };

  document.addEventListener('click', onClick, true);

  return () => document.removeEventListener('click', onClick, true);
}
