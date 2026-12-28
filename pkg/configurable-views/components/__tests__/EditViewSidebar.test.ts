import { defineComponent } from 'vue';
import { flushPromises, shallowMount } from '@vue/test-utils';
import EditViewSidebar from '@pkg/configurable-views/components/EditViewSidebar.vue';
import CatalogTile from '@pkg/configurable-views/components/CatalogTile.vue';
import type { View } from '@pkg/configurable-views/templating/types';

// Two other widgets, both approved; one has changed since its approval
jest.mock('@pkg/configurable-views/templating/template-engine', () => ({
  ...jest.requireActual('@pkg/configurable-views/templating/template-engine'),
  generatedWidgets: () => [
    {
      name: 'liz-widget-same', displayName: 'Same', description: '', source: 'same', created: ''
    },
    {
      name: 'liz-widget-changed', displayName: 'Changed', description: '', source: 'changed since', created: ''
    },
  ],
  widgetApprovals: () => ({
    'liz-widget-same': {
      hash: 'hash-of:same', by: 'admin', at: ''
    },
    'liz-widget-changed': {
      hash: 'hash-of:changed', by: 'admin', at: ''
    },
  }),
}));
jest.mock('@pkg/configurable-views/templating/widget-hash', () => ({ widgetHash: (source: string) => Promise.resolve(`hash-of:${ source }`) }));

describe('the Add tab', () => {
  it('offers the other widgets only while their code is the code approved', async() => {
    const view = {
      id: 'v', name: 'V', gap: 0, pad: 0, widgets: []
    } as unknown as View;
    const wrapper = shallowMount(EditViewSidebar, {
      props:  { view },
      global: {
        provide: { store: { getters: { 'i18n/t': (key: string) => key } } },
        stubs:   { Tabbed: { template: '<div><slot /></div>' }, Tab: { template: '<div><slot /></div>' } },
      },
    });

    await flushPromises();

    const generated = wrapper.findAllComponents(CatalogTile).map((tile) => tile.props('entry')).filter((entry) => entry.spec.kind === 'generated');

    expect(generated.map((entry) => entry.spec.component)).toStrictEqual(['liz-widget-same']);
  });
});

describe('the View tab', () => {
  const Tabbed = defineComponent({ name: 'Tabbed', template: '<div><slot /></div>' });
  const view = {
    id: 'v', name: 'V', gap: 0, pad: 0, widgets: []
  } as unknown as View;

  async function viewTab(props: Record<string, unknown>) {
    const wrapper = shallowMount(EditViewSidebar, {
      props:  { view, ...props },
      global: {
        provide: { store: { getters: { 'i18n/t': (key: string) => key } } },
        stubs:   {
          Tabbed, Tab: { template: '<div><slot /></div>' }, RcButton: { template: '<button><slot /></button>' }
        },
      },
    });

    wrapper.findComponent(Tabbed).vm.$emit('changed', { selectedName: 'view' });
    await flushPromises();

    return wrapper;
  }

  // What the View tab offers to do with the view, by label
  const ACTIONS = ['configurableViews.sidebar.setDefault', 'configurableViews.sidebar.publish', 'configurableViews.sidebar.delete'];
  const offered = (wrapper: Awaited<ReturnType<typeof viewTab>>) => ACTIONS.map((label) => wrapper.text().includes(label));

  it('makes a view the default or deletes it, and publishes it only for those who may publish views', async() => {
    const wrapper = await viewTab({ canPublish: true });

    expect(wrapper.find('[data-testid="configurable-views-sidebar-proposal"]').exists()).toBe(false);
    expect(offered(wrapper)).toStrictEqual([true, true, true]);
    expect(offered(await viewTab({}))).toStrictEqual([true, false, true]);
  });

  it('leaves what Liz proposed to be approved or discarded on the page', async() => {
    const wrapper = await viewTab({
      canPublish: true,
      view:       {
        ...view, id: 'draft:liz-view-new', draft: {}
      }
    });

    expect(wrapper.find('[data-testid="configurable-views-sidebar-proposal"]').text()).toContain('configurableViews.sidebar.proposalHint');
    expect(offered(wrapper)).toStrictEqual([false, false, false]);
  });
});
