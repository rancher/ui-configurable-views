import { ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { VuexStore } from '@shell/types/store/vuex';
import { offeredView, PAGE_CLUSTER_DASHBOARD, PAGE_HOME, type PageKey } from './template-engine';
import type { View } from './types';

// A view Liz made for the person chatting with her, handed over in her own answer. Their own views are in their
// preferences, which neither she nor her tools can write, and a view only its owner sees needs nobody's approval:
// she ends her answer with the view in a block of its own (see "A VIEW OF THEIR OWN" in
// views-builder.aiagentconfig.yaml), her chat shows it as it shows any answer, and this package reads it from what
// her chat received, offers it, and opens it in the editor, where the person's own Save keeps it.
//
// What her chat received is in its store, which every extension shares: the module rancher-ai-ui registers for its
// chat. That is hers, not a public contract, so it is only read here, and when it is not there - no Liz, or another
// shape - nothing happens.

/** Liz's chat store: her chats by id, each with its messages by id. */
const CHAT_STORE = 'rancher-ai-ui/chat';
/** The agent whose answers can hand a view over: this package's own views builder. */
const VIEWS_BUILDER = 'views-builder';
/** The block a view comes in, at the end of her answer. */
const VIEW_BLOCK = /```configurable-view[^\S\n]*\n([\s\S]*?)\n```/;

/** A view from Liz's answer, and the page it is for. */
export interface LizView {
  page: PageKey;
  /** For a cluster's dashboard: the cluster she meant, if she said. */
  cluster?: string;
  view: View;
}

/**
 * The view in one of Liz's answers - `{ "page": ..., "cluster": ..., "view": { name, gap, widgets } }` in its block -
 * read as any view from Liz is (see offeredView); null when there is none, or none that can be added.
 */
export function viewInAnswer(text: string): LizView | null {
  const block = text.match(VIEW_BLOCK);

  if (!block) {
    return null;
  }
  let raw: Record<string, unknown>;

  try {
    raw = JSON.parse(block[1]);
  } catch {
    return null;
  }
  const page = raw?.page === PAGE_HOME || raw?.page === PAGE_CLUSTER_DASHBOARD ? raw.page as PageKey : null;
  const view = page && raw.view && typeof raw.view === 'object' ? offeredView(JSON.stringify(raw.view)) : null;

  return page && view ? {
    page, view, cluster: typeof raw.cluster === 'string' && raw.cluster ? raw.cluster : undefined
  } : null;
}

/** The text a block-shaped answer would carry, to tell "no view" from "a view that cannot be added". */
const hasViewBlock = (text: string): boolean => text.includes('```configurable-view');

interface ChatMessage {
  id?: string | number;
  role?: string;
  completed?: boolean;
  messageContent?: string;
  agentMetadata?: { agent?: { name?: string } | null };
}

/**
 * Listen for answers of Liz's views builder that hand a view over, and call onView once for each as it finishes -
 * or onInvalid, when its block holds nothing that can be added. Only for an answer seen while it was still being
 * written: an old chat reopened, read whole from her history, offers nothing again. Returns what stops it.
 */
export function listenForLizViews(store: VuexStore, onView: (offer: LizView) => void, onInvalid: () => void = () => undefined): () => void {
  if (typeof store?.watch !== 'function') {
    return () => undefined;
  }
  // Her answers being written, and those already handled
  const writing = new Set<string>();
  const handled = new Set<string>();

  return store.watch(
    // The text is read only once an answer is finished, so a long one being written does not run this per word
    (state: Record<string, { chats?: Record<string, { messages?: Record<string, ChatMessage> }> } | undefined>) => Object.entries(state[CHAT_STORE]?.chats || {})
      .flatMap(([chatId, chat]) => Object.values(chat?.messages || {})
        .filter((message) => message?.role === 'assistant')
        .map((message) => ({
          key:       `${ chatId }/${ message.id }`,
          completed: !!message.completed,
          agent:     message.completed ? message.agentMetadata?.agent?.name : undefined,
          text:      message.completed ? message.messageContent || '' : '',
        }))),
    (answers: { key: string; completed: boolean; agent?: string; text: string }[]) => {
      for (const answer of answers) {
        if (!answer.completed) {
          writing.add(answer.key);
          continue;
        }
        if (!writing.has(answer.key) || handled.has(answer.key)) {
          continue;
        }
        handled.add(answer.key);
        if (answer.agent !== VIEWS_BUILDER || !hasViewBlock(answer.text)) {
          continue;
        }
        const offer = viewInAnswer(answer.text);

        if (offer) {
          onView(offer);
        } else {
          onInvalid();
        }
      }
    }
  );
}

/** A view from Liz the person chose to open, until its page has opened it in the editor (see usePageViews). */
export const pendingLizView = ref<LizView | null>(null);

/** What offering needs of the shell: its store, with the router and translations on it. */
interface Shell {
  dispatch: VuexStore['dispatch'];
  getters: VuexStore['getters'];
  /** The router the shell puts on its store: only its push is used. */
  $router?: unknown;
}

/**
 * Offer a view from Liz in a growl that stays until it is answered: Open goes to its page - for a cluster's
 * dashboard the cluster she meant, else the one open, else local - which opens it in the editor.
 */
export function offerLizView(store: Shell, offer: LizView): void {
  const t = store.getters['i18n/t'];

  store.dispatch('growl/info', {
    title:   t('configurableViews.offered.title'),
    message: t('configurableViews.offered.message', { name: offer.view.name }, true),
    timeout: 0,
    action:  {
      label: t('configurableViews.offered.open'),
      run:   () => {
        const current = store.getters['clusterId'];
        const cluster = offer.cluster || (current && current !== '_' ? current : 'local');

        pendingLizView.value = offer;
        const router = store.$router as { push?: (to: RouteLocationRaw) => Promise<unknown> } | undefined;

        router?.push?.(offer.page === PAGE_HOME ? { name: 'home' } : { name: 'c-cluster-explorer', params: { cluster } })?.catch?.(() => undefined);
      },
    },
  });
}

/** Say that Liz's answer held a view that cannot be added. */
export function lizViewInvalid(store: Shell): void {
  const t = store.getters['i18n/t'];

  store.dispatch('growl/error', { title: t('configurableViews.offered.title'), message: t('configurableViews.offered.invalid') });
}
