import { followViewLinks, viewLinkTarget, type LinkRouter } from '@pkg/configurable-views/templating/view-links';

// Rancher's router as served under /dashboard - or at the root, as the dev server serves it: the Home, a
// cluster's dashboard, and any other page
function router(base = '/dashboard'): LinkRouter & { push: jest.Mock } {
  return {
    options: { history: { base } },
    resolve: (to: string) => {
      const path = to.replace(/[?#].*$/, '');

      if (path === '/home') {
        return { name: 'home' };
      }

      return { name: /^\/c\/[^/]+\/explorer\/?$/.test(path) ? 'c-cluster-explorer' : 'c-cluster-product-resource' };
    },
    push: jest.fn().mockResolvedValue(undefined),
  };
}

const ORIGIN = 'https://rancher.example';

describe('a link to a view', () => {
  it('goes to the Home or a cluster\'s dashboard, under the router\'s base, with the view it names', () => {
    expect([
      viewLinkTarget('/dashboard/home?view=draft:liz-view-new', router(), ORIGIN),
      viewLinkTarget('/dashboard/c/c-m-abc/explorer?view=draft:liz-view-new', router(), ORIGIN),
      viewLinkTarget(`${ ORIGIN }/dashboard/home?view=cm:liz-view-platform#top`, router(), ORIGIN),
    ]).toStrictEqual([
      '/home?view=draft:liz-view-new',
      '/c/c-m-abc/explorer?view=draft:liz-view-new',
      '/home?view=cm:liz-view-platform#top',
    ]);
  });

  it('goes to the same place from a dashboard served at the root, as the dev server serves it, though Liz writes /dashboard', () => {
    expect([
      viewLinkTarget('/dashboard/home?view=draft:liz-view-new', router(''), ORIGIN),
      viewLinkTarget('/home?view=draft:liz-view-new', router(''), ORIGIN),
      viewLinkTarget('/dashboard/c/local/explorer/pod?view=draft:liz-view-new', router(''), ORIGIN),
    ]).toStrictEqual(['/home?view=draft:liz-view-new', '/home?view=draft:liz-view-new', null]);
  });

  it('is no link to a view without a view, on another page, outside the router\'s base or on another site', () => {
    expect([
      viewLinkTarget('/dashboard/home', router(), ORIGIN),
      viewLinkTarget('/dashboard/c/local/explorer/pod?view=draft:liz-view-new', router(), ORIGIN),
      viewLinkTarget('/other/home?view=draft:liz-view-new', router(), ORIGIN),
      viewLinkTarget('https://elsewhere.example/dashboard/home?view=draft:liz-view-new', router(), ORIGIN),
    ]).toStrictEqual([null, null, null, null]);
  });
});

describe('following links to a view in place', () => {
  let stop: () => void;
  let links: ReturnType<typeof router>;

  beforeEach(() => {
    links = router();
    stop = followViewLinks(links);
  });

  afterEach(() => {
    stop();
    document.body.innerHTML = '';
  });

  // A link as Liz's chat renders one - to open in a new tab - clicked as given. Whether the browser would
  // still follow it is read after this package has had the click, which comes first.
  function click(href: string, init: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}, inner = false): boolean {
    document.body.innerHTML = `<a href="${ href }" target="_blank" rel="noopener noreferrer"><strong>Open the proposal</strong></a>`;

    let followedByBrowser = false;
    const after = (event: Event) => {
      followedByBrowser = !event.defaultPrevented;
      event.preventDefault();
    };

    document.addEventListener('click', after);
    document.querySelector(inner ? 'strong' : 'a')?.dispatchEvent(new MouseEvent('click', {
      bubbles: true, cancelable: true, button: 0, ...init
    }));
    document.removeEventListener('click', after);

    return followedByBrowser;
  }

  it('opens the view on its page here, not in a new tab, wherever on the link it is clicked', () => {
    expect([click('/dashboard/home?view=draft:liz-view-new'), click('/dashboard/c/local/explorer?view=draft:liz-view-new', {}, true)]).toStrictEqual([false, false]);
    expect(links.push.mock.calls).toStrictEqual([['/home?view=draft:liz-view-new'], ['/c/local/explorer?view=draft:liz-view-new']]);
  });

  it('leaves a click meant for a new tab, and any other link, to the browser', () => {
    expect([
      click('/dashboard/home?view=draft:liz-view-new', { metaKey: true }),
      click('/dashboard/home?view=draft:liz-view-new', { ctrlKey: true }),
      click('/dashboard/home?view=draft:liz-view-new', { shiftKey: true }),
      click('/dashboard/c/local/explorer/pod'),
      click('https://docs.example/views'),
    ]).toStrictEqual([true, true, true, true, true]);
    expect(links.push).not.toHaveBeenCalled();
  });

  it('leaves it to the browser while a view is being edited, which moving the page would throw away', () => {
    let editing = true;

    stop();
    stop = followViewLinks(links, () => !editing);

    expect(click('/dashboard/home?view=draft:liz-view-new')).toBe(true);
    editing = false;
    expect(click('/dashboard/home?view=draft:liz-view-new')).toBe(false);
    expect(links.push).toHaveBeenCalledTimes(1);
  });

  it('follows nothing without a router to follow it with', () => {
    stop();
    stop = followViewLinks({ options: {} } as LinkRouter);

    expect(click('/dashboard/home?view=draft:liz-view-new')).toBe(true);
  });

  it('stops when told to', () => {
    stop();

    expect(click('/dashboard/home?view=draft:liz-view-new')).toBe(true);
    expect(links.push).not.toHaveBeenCalled();
  });
});
