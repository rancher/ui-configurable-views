import { defineComponent, h, nextTick } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { registeredWidget } from '@pkg/configurable-views/components/widgets/registered';

// Stand-ins for two kinds: one takes only its spec, the other also its id on the grid.
jest.mock('@pkg/configurable-views/components/widgets/registry', () => {
  const { defineComponent: define, h: render } = jest.requireActual('vue');
  const probe = (name: string, props: string[]) => define({
    name,
    props,
    render() {
      return render('div', { class: name });
    }
  });

  return {
    WIDGETS: {
      statusCards: { component: probe('StatusProbe', ['widget']) },
      table:       { component: probe('TableProbe', ['widget', 'nodeId']), hostProps: ['nodeId'] },
    },
  };
});

async function render(kind: string, props: Record<string, unknown>) {
  const Widget = registeredWidget(kind);
  const wrapper = mount(defineComponent({ render: () => h(Widget, props) }));

  await flushPromises();
  await nextTick();

  return wrapper;
}

describe('a registered widget', () => {
  it('hands its widget a normalized spec of its own kind, however loosely it was given', async() => {
    const wrapper = await render('statusCards', {
      widget: {
        kind: 'table', title: 'Pods', status: { resources: ['pod'] }
      }
    });
    const spec = wrapper.findComponent({ name: 'StatusProbe' }).props('widget');

    expect(spec).toMatchObject({
      kind: 'statusCards', title: 'Pods', cluster: '', links: []
    });
    expect(spec.status.resources).toStrictEqual(['pod']);
  });

  it('hands over its id on the grid only to a kind that asks for it', async() => {
    const table = await render('table', { widget: { resource: 'pod' }, nodeId: 'w1' });
    const status = await render('statusCards', { widget: {}, nodeId: 'w1' });

    expect(table.findComponent({ name: 'TableProbe' }).props('nodeId')).toBe('w1');
    expect(status.findComponent({ name: 'StatusProbe' }).attributes('nodeid')).toBeUndefined();
  });
});
