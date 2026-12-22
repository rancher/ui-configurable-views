import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import ViewBar from '@pkg/configurable-views/components/ViewBar.vue';
import ViewTab from '@pkg/configurable-views/components/ViewTab.vue';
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

  // A tab moved to is scrolled into sight, which jsdom cannot do
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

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

  it('draws the views and the proposals with one tab', () => {
    const wrapper = bar({ views: [view('mine'), view('other')], drafts: [proposal] });

    expect(wrapper.findAllComponents(ViewTab).map((tab) => tab.props('view').id)).toStrictEqual(['mine', 'other', proposal.id]);
  });

  it('is a toolbar of views and a group of proposals, the open one pressed, with no tab list to hold their menu buttons', () => {
    const wrapper = bar({
      views: [view('mine'), view('other')], drafts: [proposal], activeId: 'other'
    });
    const pressed = (id: string) => wrapper.find(`[data-testid$="-${ id }"] .vbar__view`).attributes('aria-pressed');

    expect(wrapper.find('[role="toolbar"]').attributes('aria-label')).toContain('configurableViews.bar.tabsLabel');
    expect(wrapper.find('[role="group"]').attributes('aria-label')).toContain('configurableViews.drafts.label');
    expect(wrapper.findAll('[role="tablist"], [role="tab"]')).toHaveLength(0);
    expect(['mine', 'other', proposal.id].map(pressed)).toStrictEqual(['false', 'true', 'false']);
  });

  it('moves between the views with the arrow keys, one of them in the tab order', async() => {
    const wrapper = bar({
      views: [view('mine'), view('other')], drafts: [proposal], activeId: 'mine'
    });
    const button = (id: string) => wrapper.find(`[data-testid$="-${ id }"] .vbar__view`);

    expect(['mine', 'other', proposal.id].map((id) => button(id).attributes('tabindex'))).toStrictEqual(['0', '-1', undefined]);

    await button('mine').trigger('keydown', { key: 'ArrowRight' });
    await button(proposal.id).trigger('keydown', { key: 'ArrowRight' });

    expect(wrapper.emitted('select')).toStrictEqual([['other']]);
  });

  // What the bar puts on a tab from outside has to reach the tab's box: its id, its look while held, and the drag
  it('drags a view by its tab', async() => {
    const wrapper = bar({ views: [view('stock'), view('mine'), view('other')] });
    const tab = wrapper.find('[data-testid="configurable-views-tab-mine"]');

    await tab.trigger('mousedown', { button: 0, clientX: 0 });
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    await nextTick();

    expect([wrapper.find('.vbar__list').classes('is-reordering'), tab.classes('held')]).toStrictEqual([true, true]);

    wrapper.unmount();
  });

  it('says where the changes go while a proposal is edited', () => {
    const wrapper = bar({
      views: [view('mine'), proposal], activeId: proposal.id, editing: true
    });

    expect(wrapper.find('.vbar__hint').text()).toBe('configurableViews.bar.proposalHint');
  });
});
