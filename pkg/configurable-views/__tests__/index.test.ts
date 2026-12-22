import { NotificationLevel } from '@shell/types/notifications';
import { forgetClusterStores } from '@pkg/configurable-views/composables/useClusterStore';
import { pagedStores } from '@pkg/configurable-views/templating/table-paging';

jest.mock('@rancher/auto-import', () => ({ importTypes: jest.fn() }), { virtual: true });
// The pages are only handed to the router here, so stand-ins do.
jest.mock('@pkg/configurable-views/pages/Home.vue', () => ({ name: 'ConfigurableHome' }));
jest.mock('@pkg/configurable-views/pages/ClusterDashboard.vue', () => ({ name: 'ConfigurableClusterDashboard' }));
jest.mock('@pkg/configurable-views/product', () => ({ product: { name: 'the product' }, pages: ['the pages'] }));
// The switch itself is stored elsewhere; here it only answers
const mockToggle = jest.fn();

jest.mock('@pkg/configurable-views/templating/template-engine', () => ({
  ...jest.requireActual('@pkg/configurable-views/templating/template-engine'),
  toggleTemplating: (...args: unknown[]) => mockToggle(...args),
}));
// The stores of other clusters are closed by their own module; here it only answers.
const mockForget = jest.fn();

jest.mock('@pkg/configurable-views/composables/useClusterStore', () => ({ forgetClusterStores: (...args: unknown[]) => mockForget(...args) }));

describe('extension: configurable-views', () => {
  async function initialize(context?: Parameters<typeof import('@pkg/configurable-views/index').default>[1]) {
    const { default: init } = await import('@pkg/configurable-views/index');
    const plugin = {
      addProduct:                 jest.fn(),
      addRoute:                   jest.fn(),
      addNavHooks:                jest.fn(),
      addUninstallHook:           jest.fn(),
      addAction:                  jest.fn(),
      setHomePage:                jest.fn(),
      enableServerSidePagination: jest.fn(),
      metadata:                   {},
    };

    init(plugin as unknown as Parameters<typeof init>[0], context);

    return plugin;
  }

  it('makes the Home configurable through the extension API', async() => {
    const plugin = await initialize();

    expect(plugin.setHomePage).toHaveBeenCalledWith({ name: 'ConfigurableHome' });
  });

  it("replaces a cluster's dashboard in place, under the layout it already lives in", async() => {
    const plugin = await initialize();

    expect(plugin.addRoute).toHaveBeenCalledWith('default', {
      name:      'c-cluster-explorer',
      path:      '/c/:cluster/explorer',
      component: { name: 'ConfigurableClusterDashboard' },
    });
  });

  it('adds its product, and reads nothing on the way in - its pages do', async() => {
    const plugin = await initialize();

    expect(plugin.addProduct).toHaveBeenCalledTimes(1);
    expect(plugin.addProduct).toHaveBeenCalledWith({ name: 'the product' }, ['the pages']);
    // Only a log out: the stores it reads other clusters through are closed with the shell's own.
    expect(plugin.addNavHooks.mock.calls).toStrictEqual([[{ onLogout: forgetClusterStores }]]);
  });

  it('closes the stores it reads other clusters through when it is unloaded, as an installed extension is at a log out', async() => {
    const plugin = await initialize();
    const store = { the: 'store' };

    plugin.addUninstallHook.mock.calls[0][0](plugin, { store });

    expect(mockForget).toHaveBeenCalledWith(store);
  });

  it("keeps Rancher's own pages before replacing them, and leaves the routes that replace them Rancher's", async() => {
    // The package as Rancher loads it: nothing kept yet
    jest.resetModules();
    const { default: init } = await import('@pkg/configurable-views/index');
    const { stockPage } = await import('@pkg/configurable-views/templating/stock-pages');
    const rancherHome = { name: 'RancherHome', props: {} };
    const records = [{
      name: 'home', meta: {} as Record<string, unknown>, components: { default: rancherHome as unknown }
    }];
    const router = { getRoutes: () => records };
    // The shell's own: every route added is marked as the package's, and kept until it is loaded. Here it
    // also takes the place of Rancher's in the router at once, tagged as an extension's, as the shell's
    // routes do once they are loaded: the 2.16 shell loads them only after the package has started, so
    // keeping Rancher's pages after adding the package's routes would only go wrong in a shell that
    // loaded them sooner. The pages have to be kept first either way.
    const plugin = {
      name:   'configurable-views',
      routes: [] as { parent?: string, route: { name?: string, meta?: Record<string, unknown>, component?: unknown } }[],
      addRoute(parent: string, route: { name?: string, meta?: Record<string, unknown>, component?: unknown }) {
        route.meta = { ...route.meta, pkg: this.name };
        this.routes.push({ parent, route });

        const at = records.findIndex((record) => record.name === route.name);

        if (route.name && at >= 0) {
          records[at] = {
            name: route.name, meta: { ...route.meta, _extensionRoute: true }, components: { default: route.component }
          };
        }
      },
      setHomePage(component: unknown) {
        this.addRoute('home-layout', {
          name: 'home', path: '/home', component
        } as { name: string });
      },
      addProduct:                 jest.fn(),
      addNavHooks:                jest.fn(),
      addUninstallHook:           jest.fn(),
      addAction:                  jest.fn(),
      enableServerSidePagination: jest.fn(),
      metadata:                   {},
    };

    init(plugin as unknown as Parameters<typeof init>[0], { app: { router } } as unknown as Parameters<typeof init>[1]);

    expect(stockPage('home', { name: 'TheCopy' })).toBe(rancherHome);
    expect(plugin.routes.map(({ parent, route }) => [parent, route.name, route.meta])).toStrictEqual([
      ['home-layout', 'home', {}],
      ['default', 'c-cluster-explorer', {}],
    ]);
  });

  it('opens a link to a view on its page in place of a new tab, until it is unloaded', async() => {
    const router = {
      getRoutes: () => [],
      options:   { history: { base: '/dashboard' } },
      resolve:   (to: string) => ({ name: to.startsWith('/home') ? 'home' : 'elsewhere' }),
      push:      jest.fn().mockResolvedValue(undefined),
    };
    const plugin = await initialize({ app: { router } });
    const open = () => {
      document.body.innerHTML = '<a href="/dashboard/home?view=draft:liz-view-new" target="_blank">Open the proposal</a>';
      document.querySelector('a')?.dispatchEvent(new MouseEvent('click', {
        bubbles: true, cancelable: true, button: 0
      }));
    };
    // Kept from following the link in the test's own page, which cannot
    const stay = (event: Event) => event.preventDefault();

    document.addEventListener('click', stay);
    open();
    expect(router.push.mock.calls).toStrictEqual([['/home?view=draft:liz-view-new']]);

    plugin.addUninstallHook.mock.calls.forEach(([hook]) => hook(plugin, { store: {} }));
    open();
    expect(router.push).toHaveBeenCalledTimes(1);
    document.removeEventListener('click', stay);
    document.body.innerHTML = '';
  });

  it("has the server page a widget's table wherever the type's own list is paged", async() => {
    const plugin = await initialize();

    expect(plugin.enableServerSidePagination).toHaveBeenCalledWith(pagedStores);
  });

  it('offers a header button, with a shortcut, on each configurable page that shows and hides the view bar', async() => {
    const plugin = await initialize();
    const { viewBarVisible } = await import('@pkg/configurable-views/composables/useViewBarVisibility');

    expect(plugin.addAction).toHaveBeenCalledTimes(3);
    expect(plugin.addAction.mock.calls.map(([where, when]) => [where, when])).toStrictEqual([
      ['header-action', {}],
      ['header-action', { product: ['home'] }],
      ['header-action', { product: ['explorer'], path: [{ urlPath: '/explorer', endsWith: true }] }],
    ]);

    const action = plugin.addAction.mock.calls[1][2];

    expect(action.shortcut).toStrictEqual({ windows: ['shift', 'v'], mac: ['shift', 'v'] });

    const before = viewBarVisible.value;
    const $store = { getters: { 'prefs/get': () => before }, dispatch: jest.fn().mockResolvedValue(undefined) };

    action.invoke.call({ $store });
    expect($store.dispatch).toHaveBeenCalledWith('prefs/set', { key: 'configurable-views-bar-visible', value: !before });
    expect(viewBarVisible.value).toBe(!before);
    expect(action.ariaExpanded()).toBe(!before);
  });

  describe('the on/off shortcut', () => {
    // What a header action runs with as `this`
    function header() {
      return {
        $store: { getters: { 'i18n/t': (key: string) => key } },
        $shell: { notification: { send: jest.fn() } },
      };
    }

    it('is a header action with no button, on every page, bound to Cmd/Ctrl + Shift + .', async() => {
      const plugin = await initialize();
      const [where, when, action] = plugin.addAction.mock.calls[0];

      expect([where, when]).toStrictEqual(['header-action', {}]);
      expect(action.hidden).toBe(true);
      // A Mac reports the key unshifted while Cmd is held
      expect(action.shortcut).toStrictEqual({ windows: ['ctrl', 'shift', '>'], mac: ['meta', 'shift', '.'] });
    });

    it('flips the switch and says so through the notification API', async() => {
      const plugin = await initialize();
      const action = plugin.addAction.mock.calls[0][2];
      const self = header();

      mockToggle.mockResolvedValueOnce(false);
      action.invoke.call(self);
      await new Promise((resolve) => setTimeout(resolve));

      expect(mockToggle).toHaveBeenCalledWith(self.$store);
      expect(self.$shell.notification.send).toHaveBeenCalledWith(NotificationLevel.Success, 'configurableViews.toggle.title', 'configurableViews.toggle.turnedOff');
    });

    it('says when the switch could not be changed', async() => {
      const plugin = await initialize();
      const action = plugin.addAction.mock.calls[0][2];
      const self = header();

      mockToggle.mockRejectedValueOnce(new Error('forbidden'));
      action.invoke.call(self);
      await new Promise((resolve) => setTimeout(resolve));

      expect(self.$shell.notification.send).toHaveBeenCalledWith(NotificationLevel.Error, 'configurableViews.toggle.failed');
    });
  });
});
