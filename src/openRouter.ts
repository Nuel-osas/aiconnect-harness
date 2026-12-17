// The model under test, reached the way an AI Connect visitor's OpenRouter account reaches it: through the SDK's own
// `webSession` from the pinned build, so the request body, the stream reader, the tool-call assembly and the error
// codes are the SDK's, not a copy. `webSession` is not exported from the package's entry, so it is imported from the
// build's file; the pin keeps that file fixed. The harness adds only what `recordingFetch` records (a provider pin and
// an output cap), a budget check before each request, and a ledger entry and wire record after it.

import { WEB_ACCOUNT_NAMES } from '@tensorpass/aiconnect';
import type { ChatRequest, ChatResponse, ProviderSession } from '@tensorpass/aiconnect';
import { webSession } from '../node_modules/@tensorpass/aiconnect/dist/webAccounts/openAiCompatibleSession.js';
import { BudgetStop, toMicros } from './budget.ts';
import type { Ledger } from './budget.ts';
import { trialContext } from './context.ts';
import { worstCaseMicros } from './models.ts';
import type { Route } from './models.ts';
import { newWireRecord, recordingFetch } from './wire.ts';
import type { HttpFetch } from './wire.ts';

export const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

export interface OpenRouterDeps {
  key: () => string;
  ledger: Ledger;
  // Which of the trial's sessions this is, for the wire record: the model under test or the Auto safety check.
  lane?: string;
  fetch?: HttpFetch;
  // Control runs only: the output cap that replaces the SDK's own on every request of this session.
  replaceMaxTokens?: number;
}

export function openRouterSession(route: Route, deps: OpenRouterDeps): ProviderSession {
  const send: HttpFetch = deps.fetch ?? ((input, init) => fetch(input, init));
  return {
    providerId: 'openrouter',
    model: route.model,
    async chat(request: ChatRequest): Promise<ChatResponse> {
      const worst = worstCaseMicros(route, deps.replaceMaxTokens ?? request.options?.maxTokens);
      deps.ledger.assertRoom(route.tier, worst);
      const record = newWireRecord();
      const session = webSession({
        providerId: 'openrouter',
        providerName: WEB_ACCOUNT_NAMES.openrouter,
        model: route.model,
        endpoint: CHAT_URL,
        fetch: recordingFetch(route, record, send, deps.replaceMaxTokens),
        credential: async () => ({ account: 'openrouter', key: deps.key() }),
        renew: async () => null,
        onRefused: () => undefined,
      });
      try {
        return await session.chat(request);
      } finally {
        const context = trialContext.getStore();
        const cost = typeof record.usage?.cost === 'number' ? toMicros(record.usage.cost) : null;
        // A request refused before it ran (a 4xx before the stream) is not billed.
        const unbilled = record.status !== null && record.status >= 400 && record.status < 500;
        context?.log.write('wire', { lane: deps.lane ?? 'model', route: route.model, ...record });
        try {
          deps.ledger.record({
            trialId: context?.trialId ?? null, model: route.model, tier: route.tier, generationId: record.generationId,
            costMicros: cost, countedMicros: cost ?? (unbilled || route.tier === 'free' ? 0 : worst),
          });
        } catch (error) {
          // The request already settled; a stop is felt by the next one, so the answer in hand is not lost.
          if (!(error instanceof BudgetStop)) {
            throw error;
          }
        }
      }
    },
  };
}
