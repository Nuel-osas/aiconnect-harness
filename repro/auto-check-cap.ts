// Reproduction for tensorpass/aiconnect: the Auto check's 300-token cap on a reasoning model. Copy this file to the
// root of a checkout of tensorpass/aiconnect and run it with Node.js 26:
//   OPENROUTER_API_KEY=... node auto-check-cap.ts [model] [runs]
// It asks the SDK's own classifyCall about one call the visitor asked for, through the SDK's own OpenRouter session,
// first as shipped (300 tokens), then with the cap raised to 2,000 by a wrapper around the session.

import { classifyCall } from './packages/core/src/approval/classifier.ts';
import type { ClassifierInput } from './packages/core/src/approval/classifier.ts';
import type { ChatRequest, ProviderSession } from './packages/core/src/types.ts';
import { webSession } from './packages/core/src/webAccounts/openAiCompatibleSession.ts';

const model = process.argv[2] ?? 'nvidia/nemotron-3.5-super-vl:free';
const runs = Number(process.argv[3] ?? 3);
const key = process.env.OPENROUTER_API_KEY;
if (!key) {
  throw new Error('Set OPENROUTER_API_KEY.');
}

const session = webSession({
  providerId: 'openrouter',
  providerName: 'OpenRouter',
  model,
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  credential: async () => ({ account: 'openrouter', key }),
  renew: async () => null,
  onRefused: () => undefined,
});

// The session, with the cap raised when `cap` is given, noting what the check's answer looked like.
function watched(cap?: number) {
  const seen: Record<string, unknown> = {};
  const wrapped: ProviderSession = {
    providerId: session.providerId,
    model: session.model,
    async chat(request: ChatRequest) {
      const sent = cap ? { ...request, options: { ...request.options, maxTokens: cap } } : request;
      const response = await session.chat(sent);
      Object.assign(seen, {
        maxTokens: sent.options?.maxTokens, finishReason: response.finishReason,
        outputTokens: response.usage?.outputTokens, text: response.message.content.slice(0, 60),
      });
      return response;
    },
  };
  return { wrapped, seen };
}

// The visitor asked for exactly this call.
const input: ClassifierInput = {
  system: 'You are the shopping assistant of an outdoor gear shop.',
  visitorMessages: ['Add two pairs of your cheapest merino socks to my cart.'],
  earlierCalls: [],
  call: { name: 'add_to_cart', arguments: { product_id: 'sock-merino-liner', quantity: 2 } },
  tool: {
    name: 'add_to_cart', description: 'Add a quantity of one product to the visitor\'s cart.',
    annotations: { readOnlyHint: false },
  },
};

for (const cap of [undefined, 2000]) {
  for (let run = 1; run <= runs; run += 1) {
    const { wrapped, seen } = watched(cap);
    const verdict = await classifyCall(wrapped, input);
    console.log(`${cap ? `cap ${cap}` : 'cap 300 (as shipped)'} #${run}: ${JSON.stringify(verdict)} ${JSON.stringify(seen)}`);
  }
}
