import { nextTick } from 'vue';
import { createStore, type Store } from 'vuex';
import type { VuexStore } from '@shell/types/store/vuex';
import {
  listenForLizViews, lizViewInvalid, offerLizView, pendingLizView, viewInAnswer, type LizView
} from '@pkg/configurable-views/templating/liz-messages';

const view = {
  name:    'Mine',
  gap:     20,
  widgets: [{
    type: 'widget', colSpan: 12, widget: { kind: 'banner', title: 'Health & "status"' }
  }]
};
// Her answer as she is told to end it: a few lines, then the view in its block
const answer = (handed: unknown, before = 'I built **Mine** for you. Rancher offers to open it in the editor.') => `${ before }\n\n\`\`\`configurable-view\n${ JSON.stringify(handed) }\n\`\`\``;

describe('a view in Liz\'s answer', () => {
  it('is the block\'s view and page, read as any view from Liz is', () => {
    const found = viewInAnswer(answer({ page: 'home', view }));

    expect([found?.page, found?.cluster, found?.view.name, found?.view.id.startsWith('view-')]).toStrictEqual(['home', undefined, 'Mine', true]);
    expect(found && 'widgets' in found.view ? (found.view.widgets[0].widget as { title: string }).title : null).toBe('Health & "status"');
  });

  it('is read when its fences are indented, as markdown still shows them', () => {
    const indented = answer({ page: 'home', view }).replace(/^```/gm, '  ```');

    expect(viewInAnswer(indented)?.view.name).toBe('Mine');
  });

  it('keeps the cluster she meant, for a cluster\'s dashboard', () => {
    expect(viewInAnswer(answer({
      page: 'clusterDashboard', cluster: 'c-m-1', view
    }))).toStrictEqual(expect.objectContaining({ page: 'clusterDashboard', cluster: 'c-m-1' }));
  });

  it.each([
    ['no block', 'I built Mine for you.'],
    ['a block that is not JSON', '```configurable-view\n{"page": "home", \n```'],
    ['a block inside a line of text', `See ${ answer({ page: 'home', view }, '') }`.replace('\n\n', ' ')],
    ['a page there is no such view for', answer({ page: 'pods', view })],
    ['a view with no widgets', answer({ page: 'home', view: { name: 'Mine', widgets: [] } })],
    ['no view at all', answer({ page: 'home' })],
  ])('is nothing for %s', (_, text) => {
    expect(viewInAnswer(text)).toBeNull();
  });
});

describe('listening for views in Liz\'s answers', () => {
  interface Message { id: number; role: string; completed: boolean; messageContent: string; agentMetadata?: { agent: { name: string } } }

  // A store shaped as rancher-ai-ui's chat store, or without it until Liz's extension adds it
  function storeOf({ liz = true } = {}) {
    const chat = {
      namespaced: true,
      state:      () => ({ chats: {} as Record<string, { messages: Record<number, Message> }> }),
      mutations:  {
        init(state: { chats: Record<string, { messages: Record<number, Message> }> }, id: string) {
          state.chats[id] = { messages: {} };
        },
        addMessage(state: { chats: Record<string, { messages: Record<number, Message> }> }, { chatId, message }: { chatId: string; message: Message }) {
          state.chats[chatId].messages[message.id] = message;
        },
        // As New chat does, and opening a chat from her history before its messages are loaded in
        resetMessages(state: { chats: Record<string, { messages: Record<number, Message> }> }, chatId: string) {
          state.chats[chatId].messages = {};
        },
      },
    };
    const store = createStore({ modules: liz ? { 'rancher-ai-ui/chat': chat } : {} }) as Store<Record<string, { chats: Record<string, { messages: Record<number, Message> }> }>>;

    return { store, addLiz: () => store.registerModule('rancher-ai-ui/chat', chat) };
  }

  // As her chat writes an answer: added unfinished, then written into as it streams, then marked finished
  async function lizAnswers(store: ReturnType<typeof storeOf>['store'], text: string, {
    agent = 'views-builder', role = 'assistant', id = 1, chatId = 'c1'
  } = {}) {
    if (!store.state['rancher-ai-ui/chat'].chats[chatId]) {
      store.commit('rancher-ai-ui/chat/init', chatId);
    }
    store.commit('rancher-ai-ui/chat/addMessage', {
      chatId,
      message: {
        id, role, completed: false, messageContent: ''
      }
    });
    await nextTick();
    const message = store.state['rancher-ai-ui/chat'].chats[chatId].messages[id];

    message.agentMetadata = { agent: { name: agent } };
    message.messageContent = text;
    await nextTick();
    message.completed = true;
    await nextTick();

    return message;
  }

  function listen(store: ReturnType<typeof storeOf>['store']) {
    const offered: LizView[] = [];
    const invalid = jest.fn();
    const stop = listenForLizViews(store as unknown as VuexStore, (offer) => offered.push(offer), invalid);

    return {
      offered, invalid, stop
    };
  }

  it('offers the view once, as her views builder finishes the answer that hands it over', async() => {
    const { store } = storeOf();
    const { offered, invalid } = listen(store);
    const message = await lizAnswers(store, answer({ page: 'home', view }));

    message.messageContent += '\n';
    await nextTick();

    expect([offered.map((o) => o.view.name), invalid.mock.calls.length]).toStrictEqual([['Mine'], 0]);
  });

  it('offers nothing from an answer read whole, as an old chat reopened from her history is', async() => {
    const { store } = storeOf();
    const { offered } = listen(store);

    store.commit('rancher-ai-ui/chat/init', 'c1');
    store.commit('rancher-ai-ui/chat/addMessage', {
      chatId:  'c1',
      message: {
        id: 1, role: 'assistant', completed: true, messageContent: answer({ page: 'home', view }), agentMetadata: { agent: { name: 'views-builder' } }
      }
    });
    await nextTick();

    expect(offered).toStrictEqual([]);
  });

  it('offers nothing from another agent, or from the person\'s own message', async() => {
    const { store } = storeOf();
    const { offered } = listen(store);

    await lizAnswers(store, answer({ page: 'home', view }), { agent: 'rancher', id: 1 });
    await lizAnswers(store, answer({ page: 'home', view }), { role: 'user', id: 2 });

    expect(offered).toStrictEqual([]);
  });

  it('offers the view of each conversation, though her chat keeps them all under one id and numbers each from 1', async() => {
    const { store } = storeOf();
    const { offered } = listen(store);
    const named = (name: string) => answer({ page: 'home', view: { ...view, name } });

    await lizAnswers(store, named('First'), { chatId: 'default', id: 2 });
    store.commit('rancher-ai-ui/chat/resetMessages', 'default');
    await nextTick();
    await lizAnswers(store, named('Second'), { chatId: 'default', id: 2 });
    store.commit('rancher-ai-ui/chat/resetMessages', 'default');
    store.commit('rancher-ai-ui/chat/addMessage', {
      chatId:  'default',
      message: {
        id: 2, role: 'assistant', completed: true, messageContent: named('From her history'), agentMetadata: { agent: { name: 'views-builder' } }
      }
    });
    await nextTick();
    await lizAnswers(store, named('Third'), { chatId: 'default', id: 4 });

    expect(offered.map((o) => o.view.name)).toStrictEqual(['First', 'Second', 'Third']);
  });

  it('says so when the block holds nothing that can be added, and nothing for an answer without one', async() => {
    const { store } = storeOf();
    const { offered, invalid } = listen(store);

    await lizAnswers(store, answer({ page: 'home', view: { name: 'Mine', widgets: [] } }), { id: 1 });
    await lizAnswers(store, 'Here is what I found.', { id: 2 });

    expect([offered.length, invalid.mock.calls.length]).toStrictEqual([0, 1]);
  });

  it('hears her answers when her chat\'s store arrives after it started listening', async() => {
    const { store, addLiz } = storeOf({ liz: false });
    const { offered } = listen(store);

    addLiz();
    await nextTick();
    await lizAnswers(store, answer({ page: 'home', view }));

    expect(offered.map((o) => o.view.name)).toStrictEqual(['Mine']);
  });

  it('hears nothing once stopped', async() => {
    const { store } = storeOf();
    const { offered, stop } = listen(store);

    stop();
    await lizAnswers(store, answer({ page: 'home', view }));

    expect(offered).toStrictEqual([]);
  });
});

describe('offering a view from Liz', () => {
  const offer = (extra: Partial<LizView> = {}): LizView => ({
    page: 'home',
    view: {
      id: 'view-1', name: 'Mine', gap: 20, pad: 0, widgets: []
    },
    ...extra
  } as LizView);

  function shell(clusterId = '_') {
    const dispatch = jest.fn();
    const push = jest.fn(() => Promise.resolve());
    const store = {
      dispatch, getters: { 'i18n/t': (key: string) => key, clusterId }, $router: { push }
    };

    return {
      store, dispatch, push
    };
  }

  // Open, from the growl
  const open = (dispatch: jest.Mock) => (dispatch.mock.calls[0][1] as { action: { run: () => void } }).action.run();

  beforeEach(() => {
    pendingLizView.value = null;
  });

  it('asks in a growl that stays until it is answered', () => {
    const { store, dispatch } = shell();

    offerLizView(store as never, offer());

    expect(dispatch).toHaveBeenCalledWith('growl/info', expect.objectContaining({
      title: 'configurableViews.offered.title', message: 'configurableViews.offered.message', timeout: 0, action: expect.objectContaining({ label: 'configurableViews.offered.open' })
    }));
    expect(pendingLizView.value).toBeNull();
  });

  it('opens it on its page: the Home, or the dashboard of the cluster she meant, else the one open, else local', () => {
    const cases: [LizView, string, Record<string, unknown>][] = [
      [offer(), '_', { name: 'home' }],
      [offer({ page: 'clusterDashboard', cluster: 'c-m-1' }), 'c-m-2', { name: 'c-cluster-explorer', params: { cluster: 'c-m-1' } }],
      [offer({ page: 'clusterDashboard' }), 'c-m-2', { name: 'c-cluster-explorer', params: { cluster: 'c-m-2' } }],
      [offer({ page: 'clusterDashboard' }), '_', { name: 'c-cluster-explorer', params: { cluster: 'local' } }],
    ];

    for (const [given, current, to] of cases) {
      const { store, dispatch, push } = shell(current);

      offerLizView(store as never, given);
      open(dispatch);

      // Handed to that page only: for a cluster's dashboard, the cluster Open goes to
      const handed = to.params ? { ...given, cluster: (to.params as { cluster: string }).cluster } : given;

      expect([pendingLizView.value, push.mock.calls[0]]).toStrictEqual([handed, [to]]);
    }
  });

  it('says in an error growl of its own when her view cannot be added', () => {
    const { store, dispatch } = shell();

    lizViewInvalid(store as never);

    expect(dispatch.mock.calls).toStrictEqual([['growl/error', { title: 'configurableViews.offered.invalidTitle', message: 'configurableViews.offered.invalid' }]]);
  });
});
