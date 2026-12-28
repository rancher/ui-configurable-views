import { mount } from '@vue/test-utils';
import ViewBar from '@pkg/configurable-views/components/ViewBar.vue';
import type { View } from '@pkg/configurable-views/templating/types';

describe('the bar, for those who may publish views and those who may not', () => {
  const view = (id: string, extra: Partial<View> = {}) => ({
    id, name: id, gap: 0, pad: 0, widgets: [], ...extra
  } as unknown as View);

  // The bar's buttons and menus as plain buttons, each menu always open, so its items can be found
  const plain = { template: '<button><slot name="before" /><slot /></button>' };

  function bar(props: Record<string, unknown>) {
    return mount(ViewBar, {
      props,
      global: {
        provide:    { store: { getters: { 'i18n/t': (key: string) => key } } },
        directives: { cleanTooltip: {} },
        stubs:      {
          RcDropdown:          { template: '<div><slot /><slot name="dropdownCollection" /></div>' },
          RcDropdownItem:      plain,
          RcDropdownTrigger:   plain,
          RcDropdownSeparator: { template: '<hr>' },
          RcButton:            plain,
        },
      },
    });
  }

  // A tab moved to is scrolled into sight, which jsdom cannot do
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  // Your own view, a published one, and your copy of a published one with changes to send
  const props = {
    views: [view('mine'), view('shared', { org: true }), view('copy', { from: 'shared' })], publishedIds: ['shared', 'copy'], changedIds: ['copy'],
  };
  const has = (wrapper: ReturnType<typeof bar>, action: string, id: string) => wrapper.find(`[data-testid="configurable-views-${ action }-${ id }"]`).exists();
  const offered = (wrapper: ReturnType<typeof bar>) => [
    has(wrapper, 'publish', 'mine'), has(wrapper, 'unpublish', 'shared'), has(wrapper, 'publish-changes', 'copy'), has(wrapper, 'duplicate', 'mine'), has(wrapper, 'delete', 'mine'),
  ];

  it('offers to publish, unpublish and publish changes from the tabs\' menus to those who may', () => {
    expect(offered(bar({ ...props, canPublish: true }))).toStrictEqual([true, true, true, true, true]);
  });

  it('offers none of them to anyone else, and leaves them their own views to work with', () => {
    expect(offered(bar(props))).toStrictEqual([false, false, false, true, true]);
  });
});
