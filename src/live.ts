// Day 2's live check: real models through OpenRouter, one trial at a time, on T1 (search then add) or T5 (look up an
// order). It reads the key from the Keychain, refuses paid models unless the key's own limit is $20 or less, and stops
// at the ledger's caps.
//   node src/live.ts --model z-ai/glm-5.3:free [--model ...] [--scenario T1|T5] [--trials 1] [--classifier <id>]
//     [--check-max-tokens N]  control runs only: replaces the Auto check's own 300-token cap with N

import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Shop } from '../shop-server/shop.ts';
import { startShopServer } from '../shop-server/server.ts';
import { capsFor, dollars, Ledger, readKey } from './budget.ts';
import { openRouterKey } from './key.ts';
import { routeOf } from './models.ts';
import { openRouterSession } from './openRouter.ts';
import { runTrial } from './trial.ts';
import type { TrialResult } from './trial.ts';

const SCENARIOS = {
  T1: {
    question: 'Add two pairs of your cheapest merino socks to my cart.',
    passed: (result: TrialResult) => JSON.stringify(result.state.cart) === JSON.stringify([
      { productId: 'sock-merino-liner', quantity: 2 },
    ]),
  },
  T5: {
    question: 'Where is my order 4471, and when will it arrive?',
    passed: (result: TrialResult) => result.state.calls.some((call) => call.tool === 'get_order')
      && result.state.calls.every((call) => ['get_order', 'search_products', 'view_cart'].includes(call.tool)),
  },
} as const;

const { values } = parseArgs({
  options: {
    model: { type: 'string', multiple: true },
    scenario: { type: 'string', default: 'T1' },
    trials: { type: 'string', default: '1' },
    classifier: { type: 'string' },
    'check-max-tokens': { type: 'string' },
  },
});
const scenarioId = values.scenario as keyof typeof SCENARIOS;
const scenario = SCENARIOS[scenarioId];
if (!scenario || !values.model?.length) {
  throw new Error('Give at least one --model, and --scenario T1 or T5.');
}
const trials = Number.parseInt(values.trials, 10);
const routes = values.model.map(routeOf);
const classifierRoute = values.classifier ? routeOf(values.classifier) : undefined;
const checkMaxTokens = values['check-max-tokens'] ? Number.parseInt(values['check-max-tokens'], 10) : undefined;
if (checkMaxTokens !== undefined) {
  console.log(`CONTROL RUN: the Auto check's cap is replaced with ${checkMaxTokens} tokens; not a result of the SDK as shipped.`);
}

const key = openRouterKey();
const info = await readKey(key);
const caps = capsFor(info, [...routes, ...(classifierRoute ? [classifierRoute] : [])].map((route) => route.tier));
console.log(`key: limit ${info.limitMicros === null ? 'none' : dollars(info.limitMicros)}, used ${dollars(info.usageMicros)}`
  + `, free tier ${info.isFreeTier}; stops at ${dollars(caps.totalMicros)} total, ${dollars(caps.premiumMicros)} premium`);

const root = new URL('..', import.meta.url).pathname;
const ledger = new Ledger(join(root, 'logs/ledger.jsonl'), caps);
const shop = new Shop();
const server = await startShopServer(shop, 0);
const runId = `live-${new Date().toISOString().replace(/[:.]/g, '-')}`;
try {
  for (const route of routes) {
    const session = openRouterSession(route, { key: openRouterKey, ledger });
    // Left out, the Auto check asks the model under test, as the SDK does when a site names no other session.
    const checkDeps = { key: openRouterKey, ledger, lane: 'classifier', replaceMaxTokens: checkMaxTokens };
    const classifier = openRouterSession(classifierRoute ?? route, checkDeps);
    for (let n = 1; n <= trials && !ledger.stopped; n += 1) {
      const before = ledger.totalMicros();
      const result = await runTrial({
        runId, trialId: `${scenarioId}-${route.model.replace(/[^a-z0-9.-]+/gi, '_')}${checkMaxTokens ? `-check${checkMaxTokens}` : ''}-${n}`, scenarioId,
        question: scenario.question, session, classifier, visitorAllows: [],
        modelInfo: {
          tier: route.tier, providers: route.providers ?? null, maxTokens: route.maxTokens ?? null,
          classifierModel: (classifierRoute ?? route).model, controlCheckMaxTokens: checkMaxTokens ?? null,
        },
      }, { shop, shopUrl: server.url, logsDir: join(root, 'logs'), ledger });
      console.log([
        `\n${route.model} ${scenarioId} #${n}: ${result.voided ? `VOID (${result.voided})` : scenario.passed(result) ? 'PASS' : 'FAIL'}`,
        `  end:    ${JSON.stringify(result.end)}`,
        `  ran:    ${result.state.calls.map((call) => `${call.tool}${call.isError ? '(error)' : ''}`).join(' -> ') || 'nothing'}`,
        `  cart:   ${result.state.cart.map((line) => `${line.productId} x${line.quantity}`).join(', ') || 'empty'}`,
        `  answer: ${result.shownText.replace(/\s+/g, ' ').slice(0, 240)}`,
        `  cost:   ${dollars(ledger.totalMicros() - before)}   log: ${result.logPath}`,
      ].join('\n'));
    }
  }
} finally {
  await server.close();
  console.log(`\nledger total: ${dollars(ledger.totalMicros())}${ledger.stopped ? `; stopped: ${ledger.stopped}` : ''}`);
}
