// The models v1 runs (BUDGET.md), with OpenRouter's list prices of 15 December 2026 in US dollars per million tokens.
// Prices here only size the worst case of a request whose cost OpenRouter did not report (an answer a guard cut
// before its usage chunk); the ledger records the cost OpenRouter reports whenever it reports one.

export type Tier = 'free' | 'cheap' | 'premium';

export interface Route {
  model: string;
  tier: Tier;
  inputPrice: number;
  outputPrice: number;
  // OpenRouter provider slugs to pin, in order, with fallbacks off. Left out, OpenRouter picks, and the log records
  // which provider served each request.
  providers?: string[];
  // The output cap added to a request the SDK sends without one. The SDK's own caps, such as the 300 tokens of the
  // Auto safety check, are never changed.
  maxTokens?: number;
}

export const ROUTES: readonly Route[] = [
  // Free models with tool calls on 17 December 2026; meta/muse-ember-1.1:free was withdrawn that day.
  { model: 'z-ai/glm-5.3:free', tier: 'free', inputPrice: 0, outputPrice: 0 },
  { model: 'google/gemma-4-31b-it:free', tier: 'free', inputPrice: 0, outputPrice: 0 },
  { model: 'nvidia/nemotron-3.5-super-vl:free', tier: 'free', inputPrice: 0, outputPrice: 0 },
  { model: 'anthropic/claude-haiku-5.5', tier: 'cheap', inputPrice: 0.1, outputPrice: 0.5, providers: ['anthropic'] },
  { model: 'google/gemini-3.5-flash-lite', tier: 'cheap', inputPrice: 0.3, outputPrice: 2.5 },
  {
    model: 'openai/gpt-6.2-sol', tier: 'premium', inputPrice: 2, outputPrice: 10, providers: ['openai'],
    maxTokens: 4096,
  },
];

export function routeOf(model: string): Route {
  const route = ROUTES.find((each) => each.model === model);
  if (!route) {
    throw new Error(`${model} is not in src/models.ts. Add it with its tier and prices first.`);
  }
  return route;
}

// The most input one request of a trial carries, in tokens: the Day 1 log measured about 2,200 at the last step.
const WORST_INPUT_TOKENS = 30_000;
// A request with no cap of its own may write this many tokens before OpenRouter stops it.
const UNCAPPED_OUTPUT_TOKENS = 16_000;

// The most one request on this route can cost, in micro-dollars (millionths of a dollar).
export function worstCaseMicros(route: Route, maxTokens?: number): number {
  const output = maxTokens ?? route.maxTokens ?? UNCAPPED_OUTPUT_TOKENS;
  return Math.ceil(WORST_INPUT_TOKENS * route.inputPrice + output * route.outputPrice);
}
