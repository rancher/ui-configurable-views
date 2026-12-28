import { flushPromises, shallowMount } from '@vue/test-utils';
import ConfigurablePage from '@pkg/configurable-views/components/ConfigurablePage.vue';
import ViewBar from '@pkg/configurable-views/components/ViewBar.vue';
import EditViewSidebar from '@pkg/configurable-views/components/EditViewSidebar.vue';
import { PREF_BAR_VISIBLE } from '@pkg/configurable-views/templating/user-prefs';

jest.mock('vue-router', () => ({ useRoute: () => ({ query: {}, params: {} }), useRouter: () => ({ replace: jest.fn(() => Promise.resolve()) }) }));
jest.mock('@pkg/configurable-views/templating/liz-agents', () => ({ ensureLizAgents: jest.fn(() => Promise.resolve()) }));
jest.mock('@pkg/configurable-views/templating/shell-state', () => ({ shareRancherState: jest.fn(() => Promise.resolve()) }));
jest.mock('@pkg/configurable-views/composables/useConfirm', () => ({ useConfirm: () => jest.fn(() => Promise.resolve(true)) }));

describe('the page, for those who may publish views and those who may not', () => {
  // A Home with nothing of this person's, the bar shown; the published config this person may or may
  // not change, or no ConfigMaps at all
  function page(access: 'may change' | 'may not change' | 'no ConfigMaps') {
    const config = {
      metadata: { name: 'templating-home', namespace: 'default' }, data: {}, canUpdate: access === 'may change'
    };
    const getters = {
      'i18n/t':               (key: string) => key,
      'i18n/exists':          () => true,
      'management/schemaFor': () => (access === 'no ConfigMaps' ? undefined : { collectionMethods: ['GET', 'POST'] }),
      'management/byId':      (_type: string, id: string) => (access !== 'no ConfigMaps' && id === 'default/templating-home' ? config : undefined),
      'management/all':       () => [],
      'prefs/get':            (key: string) => (key === PREF_BAR_VISIBLE ? true : null),
    };

    return shallowMount(ConfigurablePage, {
      props: {
        page: 'home', stock: { template: '<div />' }, title: 'Home', layout: 'home', firstViewName: 'First'
      },
      global: {
        provide: {
          store: {
            getters, commit: jest.fn(), dispatch: jest.fn(() => Promise.resolve())
          }
        }
      },
    });
  }

  // What the bar is told, and then the editor's drawer, once a new view is started from the bar
  async function told(access: Parameters<typeof page>[0]) {
    const wrapper = page(access);

    await flushPromises();
    const bar = wrapper.findComponent(ViewBar).props('canPublish');

    wrapper.findComponent(ViewBar).vm.$emit('new-view');
    await flushPromises();

    return [bar, wrapper.findComponent(EditViewSidebar).props('canPublish')];
  }

  it('tells the bar and the editor that this person may publish, when Rancher says so', async() => {
    expect(await told('may change')).toStrictEqual([true, true]);
  });

  it('tells them this person may not, when Rancher says so or there are no ConfigMaps to publish into', async() => {
    expect(await told('may not change')).toStrictEqual([false, false]);
    expect(await told('no ConfigMaps')).toStrictEqual([false, false]);
  });
});
