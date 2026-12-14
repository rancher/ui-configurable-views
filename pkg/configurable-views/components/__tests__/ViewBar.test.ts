import { mount } from '@vue/test-utils';
import ViewBar from '@pkg/configurable-views/components/ViewBar.vue';
import type { View } from '@pkg/configurable-views/templating/types';

describe('the bar and what Liz proposed', () => {
  const view = (id: string, extra: Partial<View> = {}) => ({
    id, name: id, gap: 0, pad: 0, widgets: [], ...extra
  } as unknown as View);
  const proposal = view('draft:liz-view-new', { name: 'New', draft: {} });

  // The bar's buttons and menus as plain buttons, each menu always open, so its items can be clicked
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

  const item = (wrapper: ReturnType<typeof bar>, action: string, id: string) => wrapper.find(`[data-testid="configurable-views-${ action }-${ id }"]`);

  it('offers to edit, rename and copy a proposal from its tab, as a view - and not to make it the default, publish or delete it', () => {
    const wrapper = bar({ views: [view('mine')], drafts: [proposal] });

    expect(['edit', 'rename', 'duplicate', 'set-default', 'publish', 'delete'].map((action) => item(wrapper, action, proposal.id).exists())).toStrictEqual([
      true, true, true, false, false, false,
    ]);
  });

  it('opens a proposal in the editor from its menu', async() => {
    const wrapper = bar({ views: [view('mine')], drafts: [proposal] });

    await item(wrapper, 'edit', proposal.id).trigger('click');

    expect(wrapper.emitted('edit')).toStrictEqual([[proposal.id]]);
  });

  it('renames a proposal on its tab', async() => {
    const wrapper = bar({ views: [view('mine')], drafts: [proposal] });

    await item(wrapper, 'rename', proposal.id).trigger('click');

    const input = wrapper.find(`[data-testid="configurable-views-draft-${ proposal.id }"] input`);

    await input.setValue('Renamed');
    await input.trigger('keydown', { key: 'Enter' });

    expect(wrapper.emitted('rename-view')).toStrictEqual([[proposal.id, 'Renamed']]);
  });

  it('says where the changes go while a proposal is edited', () => {
    const wrapper = bar({
      views: [view('mine'), proposal], activeId: proposal.id, editing: true
    });

    expect(wrapper.find('.vbar__hint').text()).toBe('configurableViews.bar.proposalHint');
  });
});
