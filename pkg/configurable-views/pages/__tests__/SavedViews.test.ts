import { flushPromises, shallowMount } from '@vue/test-utils';
import SavedViews from '@pkg/configurable-views/pages/SavedViews.vue';

describe('the saved views page', () => {
  // A person's store: no views of their own, and what they may do with ConfigMaps - an organization's
  // config they see and may or may not change; or none in sight, and what Rancher says when it is read
  // by its name (missing, or not theirs to read); or no ConfigMaps at all
  function page({ published, canUpdate = false, unseen }: { published: boolean; canUpdate?: boolean; unseen?: 404 | 403 }) {
    const config = {
      metadata: { name: 'templating-home', namespace: 'default' }, data: { home: '{"global":{"views":[]}}' }, canUpdate
    };
    const getters: Record<string, unknown> = {
      'i18n/t':               (key: string) => key,
      'i18n/exists':          () => true,
      'management/all':       () => [],
      'management/byId':      (_type: string, id: string) => (published && id === 'default/templating-home' ? config : undefined),
      'management/schemaFor': (type: string) => ((published || unseen) && type === 'configmap' ? { collectionMethods: ['GET', 'POST'] } : undefined),
      'prefs/get':            () => null,
      clusterId:              '',
      clusterReady:           false,
      defaultClusterId:       '_',
    };

    return shallowMount(SavedViews, {
      global: {
        provide: {
          store: {
            getters, commit: jest.fn(), dispatch: jest.fn((action: string) => (action === 'management/find' && unseen ? Promise.reject(Object.assign(new Error(String(unseen)), { _status: unseen })) : Promise.resolve()))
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
    expect(await offersYaml(page({ published: false, unseen: 404 }))).toStrictEqual([true, true]);
  });

  it('keeps it from those who may not change it, may not read it, or cannot use ConfigMaps at all', async() => {
    expect(await offersYaml(page({ published: true, canUpdate: false }))).toStrictEqual([false, false]);
    expect(await offersYaml(page({ published: false, unseen: 403 }))).toStrictEqual([false, false]);
    expect(await offersYaml(page({ published: false }))).toStrictEqual([false, false]);
  });
});
