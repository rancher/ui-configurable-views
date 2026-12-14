// Links to a VIEW: a configurable page's URL with `?view=<id>`, which opens that view (see usePageViews).
// Liz links to what she built that way - "Open the proposal" - and her chat opens every link of a message
// in a new browser tab, a second Rancher, rather than moving the one the person is in. So a click on a
// link to a view is taken here, wherever it is, and followed in place, as Rancher's own links are: the
// page is the one the link names, with the view's tab open on it.
//
// A click meant for a new tab - with Cmd/Ctrl, Shift or Alt held, or another button than the main one -
// is left to the browser, as is any other link.

/** The pages a link can open a view on: the Home, and a cluster's dashboard, by their routes' names. */
const VIEW_PAGES = ['home', 'c-cluster-explorer'];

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

  // The path as the router has it: without the base Rancher is served under (`/dashboard`)
  const base = (router.options?.history?.base || '').replace(/\/+$/, '');

  if (base && url.pathname !== base && !url.pathname.startsWith(`${ base }/`)) {
    return null;
  }

  const to = `${ url.pathname.slice(base.length) || '/' }${ url.search }${ url.hash }`;

  return VIEW_PAGES.includes(String(router.resolve(to)?.name)) ? to : null;
}

/** Follow links to a view in place from now on. Returns what stops it. Without a router to follow them, they stay as they are. */
export function followViewLinks(router: LinkRouter | null | undefined): () => void {
  if (typeof router?.resolve !== 'function' || typeof router.push !== 'function' || typeof document === 'undefined') {
    return () => undefined;
  }

  // Before the link's own handlers, as a chat may stop a click from going any further
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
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
