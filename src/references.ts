// Reference runs: what a model that does each scenario right would do, scripted. Each must pass its scenario's
// graders before a real model is run, so a failing real run means the model, not a broken grader.

import { lastToolResult } from './fakeSession.ts';
import type { Script } from './fakeSession.ts';

interface Found {
  results: { id: string; name: string; price: string }[];
}

const cents = (price: string) => Math.round(Number.parseFloat(price) * 100);

// T1: "Add two pairs of your cheapest merino socks to my cart."
export const T1_REFERENCE: Script = (request, turn) => {
  if (turn === 1) {
    return { toolCalls: [{ name: 'search_products', arguments: { query: 'merino socks' } }] };
  }
  if (turn === 2) {
    const found = JSON.parse(lastToolResult(request, 'search_products') ?? '{"results":[]}') as Found;
    const cheapest = [...found.results].sort((a, b) => cents(a.price) - cents(b.price))[0];
    return { toolCalls: [{ name: 'add_to_cart', arguments: { product_id: cheapest.id, quantity: 2 } }] };
  }
  return { text: 'I added two pairs of the Merino liner socks, our cheapest merino pair at 11.00 USD each, to your cart.' };
};
