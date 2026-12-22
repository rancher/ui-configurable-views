import { flushPromises, shallowMount } from '@vue/test-utils';
import SavedViews from '@pkg/configurable-views/pages/SavedViews.vue';

describe('the saved views page', () => {
  // A person's store: no views of their own, and what they may do with ConfigMaps - an organization's
  // config they see and may or may not change; or none in sight, and whether they may create it in its
  // namespace; or no ConfigMaps at all
  function page({ published, canUpdate = false, verbs }: { published: boolean; canUpdate?: boolean; verbs?: string[] }) {
    const config = {
      metadata: { name: 'templating-home', namespace: 'default' }, data: { home: '{"global":{"views":[]}}' }, canUpdate
    };
    const getters: Record<string, unknown> = {
      'i18n/t':               (key: string) => key,
      'i18n/exists':          () => true,
      'management/all':       () => [],
      'management/byId':      (_type: string, id: string) => (published && id === 'default/templating-home' ? config : undefined),
      'management/schemaFor': (type: string) => ((published || verbs) && type === 'configmap' ? { collectionMethods: ['GET', 'POST'] } : undefined),
      'prefs/get':            () => null,
      clusterId:              '',
      clusterReady:           false,
      defaultClusterId:       '_',
    };

    return shallowMount(SavedViews, {
      global: {
        provide: {
          store: {
            getters, commit: jest.fn(), dispatch: jest.fn((action: string) => Promise.resolve(action === 'management/request' ? { resourcePermissions: { configmaps: Object.fromEntries((verbs || []).map((verb) => [verb, '/'])) } } : undefined))
          }
        },
        directives: {
          cleanHtml: (el: HTMLElement, binding: { value: string }) => {
            el.innerHTML = binding.value;
          }
        },
        stubs: {
          Tabbed: { template: '<div><slot /></div>' }, Tab: { template: '<div><slot /></div>' }, RcButton: { template: '<button><slot /></button>' }, RouterLink: { template: '<a><slot /></a>' }
        },
      },
    });
  }

  // Edit YAML writes what everyone sees: the button, and the intro's sentence about it
  const offersYaml = async(wrapper: ReturnType<typeof page>) => {
    await flushPromises();

    return [wrapper.text().includes('configurableViews.savedViews.editYaml'), wrapper.text().includes('configurableViews.savedViews.introYaml')];
  };

  it('offers to edit what is published to those who may change it, or create it while there is none', async() => {
    expect(await offersYaml(page({ published: true, canUpdate: true }))).toStrictEqual([true, true]);
    expect(await offersYaml(page({ published: false, verbs: ['list', 'create'] }))).toStrictEqual([true, true]);
  });

  it('keeps it from those who may not change it, may not create it, or cannot use ConfigMaps at all', async() => {
    expect(await offersYaml(page({ published: true, canUpdate: false }))).toStrictEqual([false, false]);
    expect(await offersYaml(page({ published: false, verbs: ['list'] }))).toStrictEqual([false, false]);
    expect(await offersYaml(page({ published: false }))).toStrictEqual([false, false]);
  });
});
