import {
  defineAsyncComponent, defineComponent, h, type Component, type PropType
} from 'vue';
import {
  WIDGET_TABLE, WIDGET_LINKS, WIDGET_BANNER, WIDGET_CLUSTER_TABLE, WIDGET_OVERVIEW,
  WIDGET_CLUSTER_HEADER, WIDGET_RESOURCE_CARDS, WIDGET_CAPACITY, WIDGET_EVENTS, WIDGET_CERTIFICATES,
  WIDGET_COMPONENT_STATUS, WIDGET_TABS, WIDGET_ALERTS, WIDGET_METRICS, WIDGET_EXTENSION_CARDS, WIDGET_STATUS_CARDS,
  WIDGET_GENERATED
} from '../../templating/widget-catalog';

// The widgets other extensions may draw - the AI assistant, for a view it builds at runtime - each
// registered as a dynamic component of its own:
//
//   $extension.getDynamic('component', `${ REGISTERED_WIDGET_PREFIX }table`)
//   <component :is="it" :widget="{ kind: 'table', resource: 'pod', fromCluster: true }" />
//
// A registered widget takes `widget` as loosely as a stored view does, and normalizes it, so its
// caller needs none of this package's model. The page around it - the grid, the editing - is the
// caller's own.

/** What every registered widget's name starts with; the rest is its kind. */
export const REGISTERED_WIDGET_PREFIX = 'configurable-views-widget-';

/** The kinds another extension may draw. */
export const REGISTERED_WIDGET_KINDS = [
  WIDGET_TABLE, WIDGET_STATUS_CARDS, WIDGET_OVERVIEW, WIDGET_CLUSTER_HEADER, WIDGET_RESOURCE_CARDS, WIDGET_CAPACITY,
  WIDGET_EVENTS, WIDGET_CERTIFICATES, WIDGET_COMPONENT_STATUS, WIDGET_ALERTS, WIDGET_METRICS, WIDGET_EXTENSION_CARDS,
  WIDGET_CLUSTER_TABLE, WIDGET_LINKS, WIDGET_BANNER, WIDGET_TABS, WIDGET_GENERATED,
];

/**
 * The component registered for `kind`. Loaded at its first use, so registering every kind costs the
 * package's start nothing.
 */
export function registeredWidget(kind: string): Component {
  return defineAsyncComponent(async() => {
    const [{ WIDGETS }, { normalizeWidget }] = await Promise.all([import('./registry'), import('../../templating/view-model')]);
    const { component: widget, hostProps = [] } = WIDGETS[kind];

    return defineComponent({
      name:  `RegisteredWidget-${ kind }`,
      props: {
        widget: { type: Object as PropType<Record<string, unknown>>, default: () => ({}) },
        nodeId: { type: String, default: '' },
        gap:    { type: Number, default: undefined },
      },
      setup(props) {
        // As WidgetHost does: the spec, and only the rest this kind asks for.
        return () => h(widget, {
          widget: normalizeWidget({ ...props.widget, kind }),
          ...(hostProps.includes('nodeId') ? { nodeId: props.nodeId } : {}),
          ...(hostProps.includes('gap') && props.gap !== undefined ? { gap: props.gap } : {}),
        });
      },
    });
  });
}
