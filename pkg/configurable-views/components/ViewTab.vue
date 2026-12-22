<script setup lang="ts">
import { computed, nextTick, ref, type ComponentPublicInstance } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from '@shell/composables/useI18n';
import { isMac, shortcutLabel } from '@shell/utils/platform';
import { RcButton } from '@components/RcButton';
import { RcDropdown, RcDropdownItem, RcDropdownTrigger } from '@components/RcDropdown';
import type { View } from '../templating/types';

// ONE TAB of the view bar (see ViewBar): a view, or a view Liz proposed. Its button opens the view, its
// chevron opens its menu, and while it is renamed a name box stands in for both. The menu has what every
// tab has - Edit, Rename and Duplicate; the bar adds what only a view has (`menu`), and a mark before the
// name (`marker`): published, or proposed.
//
// The root is the tab's box, which the bar sizes, colours and drags. What is inside it is styled here.

const props = withDefaults(defineProps<{
  view: View;
  /** The view that is open. */
  active?: boolean;
  /** Its name box is open. */
  renaming?: boolean;
  /** What is typed in the name box. */
  renameValue?: string;
  /** Edit and Rename are offered - not for Rancher's own page, which has nothing to change. */
  editable?: boolean;
  /**
   * Whether Tab lands on this one: the views keep ONE of their tabs in the tab order and move between
   * them with the arrow keys. Unset for a tab that is not in such a set: it is a button like any other.
   */
  tabStop?: boolean | null;
}>(), {
  active:      false,
  renaming:    false,
  renameValue: '',
  editable:    true,
  tabStop:     null,
});

const emit = defineEmits<{
  select: [];
  edit: [];
  rename: [];
  duplicate: [];
  'update:renameValue': [value: string];
  'commit-rename': [];
  'cancel-rename': [];
  /** An arrow key: the tab before or after this one. */
  step: [delta: number];
  /** Home or End: the first tab, or the last. */
  edge: [which: 'first' | 'last'];
}>();

const store = useStore();
const { t } = useI18n(store);

const shortcut = computed(() => shortcutLabel([isMac ? '⌘' : 'Ctrl', 'D']));

const button = ref<ComponentPublicInstance | null>(null);
const nameInput = ref<HTMLInputElement | null>(null);

/** Only for a tab in a set that is moved through with the keys (see tabStop) */
function onKey(event: KeyboardEvent): void {
  if (props.tabStop === null) {
    return;
  }

  const step = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[event.key];
  const edge = ({ Home: 'first', End: 'last' } as Record<string, 'first' | 'last'>)[event.key];

  if (step) {
    event.preventDefault();
    emit('step', step);
  } else if (edge) {
    event.preventDefault();
    emit('edge', edge);
  }
}

defineExpose({
  /** The button itself: what is focused, and scrolled into sight. */
  buttonEl:  (): HTMLElement | null => (button.value?.$el as HTMLElement | undefined) || null,
  /** Once the name box is drawn: focused, with the name selected to type over. */
  focusName: (): void => {
    nextTick(() => {
      nameInput.value?.focus();
      nameInput.value?.select();
    });
  },
});
</script>

<template>
  <div
    class="vbar__slot"
    :class="{ 'vbar__slot--active': active, 'vbar__slot--field': renaming }"
  >
    <!-- The name box and the tab are branches of ONE root, the tab's box, so Vue never reuses the
       <button> as the <input> (or the other way round) when the open view changes. Nothing goes beside
       that root, not even a comment: a dev build counts it as a second one, and drops what the bar puts
       on the tab (its drag, its look while held, its id) -->
    <input
      v-if="renaming"
      ref="nameInput"
      :value="renameValue"
      type="text"
      class="vbar__name"
      :aria-label="t('configurableViews.bar.viewName')"
      data-testid="configurable-views-rename-input"
      @input="emit('update:renameValue', ($event.target as HTMLInputElement).value)"
      @keydown.enter.prevent="emit('commit-rename')"
      @keydown.esc.prevent="emit('cancel-rename')"
      @blur="emit('commit-rename')"
      @click.stop
    >
    <!-- The button and its chevron are what the menu is placed against, so it opens under the tab,
       lined up with its start, as the table views' menus do -->
    <rc-dropdown
      v-else
      placement="bottom-start"
      :distance="4"
      :aria-label="t('configurableViews.bar.moreActions')"
    >
      <!-- One of a set, the open one pressed: a segmented control, as the shell's ButtonGroup is -->
      <rc-button
        ref="button"
        variant="ghost"
        size="small"
        class="vbar__view"
        :aria-pressed="active ? 'true' : 'false'"
        :tabindex="tabStop === null ? undefined : (tabStop ? 0 : -1)"
        @click="emit('select')"
        @keydown="onKey"
      >
        <slot name="marker" />
        {{ view.name }}
      </rc-button>

      <rc-dropdown-trigger
        variant="ghost"
        size="small"
        class="vbar__caret"
        :aria-label="t('configurableViews.bar.menuFor', { name: view.name })"
        :data-testid="`configurable-views-tab-menu-${ view.id }`"
      >
        <i class="icon icon-chevron-down" />
      </rc-dropdown-trigger>

      <template #dropdownCollection>
        <div class="menu-panel">
          <rc-dropdown-item
            v-if="editable"
            :data-testid="`configurable-views-edit-${ view.id }`"
            @click="emit('edit')"
          >
            <template #before>
              <i class="icon icon-edit" />
            </template>
            {{ t('configurableViews.bar.edit') }}
          </rc-dropdown-item>
          <rc-dropdown-item
            v-if="editable"
            :data-testid="`configurable-views-rename-${ view.id }`"
            @click="emit('rename')"
          >
            <template #before>
              <i class="menu-gutter" />
            </template>
            {{ t('configurableViews.bar.rename') }}
          </rc-dropdown-item>
          <rc-dropdown-item
            :data-testid="`configurable-views-duplicate-${ view.id }`"
            @click="emit('duplicate')"
          >
            <template #before>
              <i class="icon icon-copy" />
            </template>
            {{ t('configurableViews.bar.duplicate') }}
            <span class="menu-shortcut">{{ shortcut }}</span>
          </rc-dropdown-item>
          <slot name="menu" />
        </div>
      </template>
    </rc-dropdown>
  </div>
</template>

<style lang="scss" scoped>
// A view's button in the bar, and its chevron beside it
$tab-height: 30px;

// The parts of a view's button: its name, then its chevron, on one line inside the box its menu is
// placed against.
.vbar__view,
.vbar__caret {
  background:     transparent;
  border:         0;
  border-radius:  0;
  color:          inherit;
  cursor:         pointer;
  height:         $tab-height;
  min-height:     $tab-height;
  vertical-align: top;
}

// Three classes deep, to win over RcButton's own sizes and looks in every state - at rest as well as
// hovered or focused, so its size never changes under the pointer.
.vbar__list .vbar__slot .vbar__view {
  --rc-button-padding: 0 12px;

  font-size:   14px;
  gap:         6px;
  line-height: $tab-height;

  // Its chevron finishes the button
  &:not(:last-child) {
    --rc-button-padding: 0 4px 0 12px;
  }

  &:hover,
  &:focus {
    background: transparent;
    color:      inherit;
  }

  &:focus {
    outline: none;
  }

  &:focus-visible {
    outline:        2px solid var(--primary-keyboard-focus);
    outline-offset: -2px;
  }

  &:disabled {
    background: transparent;
    color:      var(--muted);
    cursor:     default;
  }
}

// The same, for the dropdown trigger.
.vbar__list .vbar__slot .vbar__caret {
  background: transparent;
  color:      inherit;
  min-width:  0;
  padding:    0 10px 0 2px;

  &:hover,
  &:focus {
    background: transparent;
    color:      inherit;
  }

  // The trigger's own ring shows on ANY focus, a click included, and outside the button, where the
  // strip clips it to a stray line: only the keyboard's ring, drawn inside, as the name's is.
  &:focus {
    outline: none;
  }

  &:focus-visible {
    outline:        2px solid var(--primary-keyboard-focus);
    outline-offset: -2px;
  }

  i {
    font-size: 12px;
  }
}

// The name, edited where the tab was.
.vbar__name {
  background:    var(--body-bg);
  border:        1px solid var(--primary);
  border-radius: var(--border-radius);
  box-sizing:    border-box;
  color:         var(--body-text);
  font-size:     14px;
  height:        30px;
  min-height:    30px;
  // 1px more below than above: the font sits a little low in the box, in every browser.
  padding:       0 10px 1px;
  width:         180px;
}

.vbar__list.is-reordering .vbar__view {
  cursor: grabbing;
}

// The menu mounts INSIDE the tab, so it would inherit the tab's type and colour: no size at all (see the
// bar's .vbar__slot) and, on the open tab, white. It takes back what a menu has anywhere else. The bar's
// own items (`menu`) are styled by the bar, where they are written.
.menu-panel {
  color: var(--dropdown-text, var(--body-text));
  cursor: default;
  display: flex;
  flex-direction: column;
  font-size: 14px;
  min-width: 240px;
  text-align: left;
  white-space: normal;

  // Not named `icon-*`: the icon font claims `[class*=" icon-"]` with !important
  .menu-gutter {
    display: inline-block;
    flex: none;
    width: 14px;
  }

  .menu-shortcut {
    color: var(--dropdown-secondary-text);
    font-size: 12px;
    margin-left: auto;
    padding-left: 24px;
    white-space: nowrap;
  }
}
</style>
