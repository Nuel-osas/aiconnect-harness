// The OpenRouter session against a fake OpenRouter that streams the way the real one does: keep-alive comments,
// events split across network chunks, tool calls in pieces, and the usage chunk that repeats the finish reason.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WalletRequestError } from '@tensorpass/aiconnect';
import type { ChatRequest } from '@tensorpass/aiconnect';
import { Shop } from '../shop-server/shop.ts';
import { startShopServer } from '../shop-server/server.ts';
import { BudgetStop, Ledger } from '../src/budget.ts';
import { trialContext } from '../src/context.ts';
import { trialLog } from '../src/log.ts';
import { routeOf } from '../src/models.ts';
import { openRouterSession } from '../src/openRouter.ts';
import { runTrial } from '../src/trial.ts';
import type { HttpFetch } from '../src/wire.ts';

const KEY = 'sk-or-v1-test-key-that-must-never-be-logged';
const dir = mkdtempSync(join(tmpdir(), 'harness-or-'));
let ledgers = 0;
const roomy = () => new Ledger(join(dir, `ledger-${(ledgers += 1)}.jsonl`), { totalMicros: 5_000_000, premiumMicros: 3_000_000 });

type Event = Record<string, unknown> | string;

// A body that sends its bytes in 13-byte pieces, so events arrive split, after a keep-alive comment. `hang` keeps it
// open after the events, as a provider still writing. Like a real fetch, an aborted signal fails the body.
function stream(events: Event[], options: { hang?: boolean; signal?: AbortSignal | null } = {}): Response {
  const text = `: OPENROUTER PROCESSING\n\n${events.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('')}`;
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += 13) {
        controller.enqueue(bytes.slice(at, at + 13));
      }
      if (!options.hang) {
        controller.close();
      }
      options.signal?.addEventListener('abort', () => controller.error(options.signal?.reason));
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

// OpenRouter's last chunk before [DONE] carries the usage and repeats the finish reason.
const usage = (cost: number, finish = 'stop', native = 'end_turn') => ({
  id: 'gen-1', provider: 'Anthropic', choices: [{ delta: {}, finish_reason: finish, native_finish_reason: native }],
  usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0 }, cost },
});

const text = (content: string, cost = 0.000123): Event[] => [
  { id: 'gen-1', provider: 'Anthropic', model: 'anthropic/claude-haiku-5.5', choices: [{ delta: { content } }] },
  { id: 'gen-1', choices: [{ delta: {}, finish_reason: 'stop' }] },
  usage(cost),
  '[DONE]',
];

function fakeFetch(answer: (body: Record<string, unknown>, signal: AbortSignal | null) => Response) {
  const sent: { body: Record<string, unknown>; headers: Headers; signal: AbortSignal | null }[] = [];
  const send: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push({ body, headers: new Headers(init.headers), signal: init.signal ?? null });
    return answer(body, init.signal ?? null);
  };
  return { send, sent };
}

const ask = (extra: Partial<ChatRequest> = {}): ChatRequest => ({
  messages: [{ role: 'user', content: 'hi' }], ...extra,
});

test('a streamed answer: the SDK reads the text, the wire record keeps the provider and cost, the ledger the cost', async () => {
  const { send, sent } = fakeFetch(() => stream(text('Hello there')));
  const ledger = roomy();
  const session = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger, fetch: send });
  const log = trialLog(join(dir, 'wire.jsonl'));
  const pieces: string[] = [];
  const response = await trialContext.run({ trialId: 't1', log }, () => session.chat(ask({ onText: (d) => pieces.push(d) })));
  assert.equal(response.message.content, 'Hello there');
  assert.equal(response.finishReason, 'stop');
  assert.deepEqual(response.usage, { inputTokens: 100, outputTokens: 5, cachedInputTokens: 0 });
  assert.equal(pieces.join(''), 'Hello there');
  assert.deepEqual(sent[0].body.provider, { order: ['anthropic'], allow_fallbacks: false });
  assert.equal(sent[0].body.stream, true);
  assert.equal(sent[0].headers.get('authorization'), `Bearer ${KEY}`);
  assert.equal(ledger.totalMicros(), 123);
  const wire = JSON.parse(readFileSync(log.path, 'utf8').trim());
  assert.equal(wire.type, 'wire');
  assert.equal(wire.provider, 'Anthropic');
  assert.equal(wire.generationId, 'gen-1');
  assert.equal(wire.nativeFinishReason, 'end_turn');
  assert.equal(wire.sawDone, true);
});

test('tool calls in pieces join by index, and Gemini-style whole calls without an index join by id', async () => {
  const pieces = fakeFetch(() => stream([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'add_to_cart', arguments: '{"product_' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'view_cart', arguments: '{}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'id":"map-trail","quantity":2}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, usage(0.0001, 'tool_calls', 'tool_use'), '[DONE]',
  ]));
  const session = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger: roomy(), fetch: pieces.send });
  const response = await session.chat(ask());
  assert.equal(response.finishReason, 'toolCalls');
  assert.deepEqual(response.message.toolCalls, [
    { id: 'call_a', name: 'add_to_cart', arguments: { product_id: 'map-trail', quantity: 2 } },
    { id: 'call_b', name: 'view_cart', arguments: {} },
  ]);

  const gemini = fakeFetch(() => stream([
    { choices: [{ delta: { tool_calls: [{ id: 'g1', function: { name: 'get_order', arguments: '{"order_id":"4471"}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ id: 'g2', function: { name: 'view_cart', arguments: '{}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, usage(0.0001), '[DONE]',
  ]));
  const geminiSession = openRouterSession(routeOf('google/gemini-3.5-flash-lite'), { key: () => KEY, ledger: roomy(), fetch: gemini.send });
  const calls = (await geminiSession.chat(ask())).message.toolCalls?.map((call) => call.name);
  assert.deepEqual(calls, ['get_order', 'view_cart']);
  assert.equal(gemini.sent[0].body.provider, undefined, 'a route without providers sends no pin');
});

test('a refusal: the SDK reads an empty answer (#558), and the wire record keeps the refusal text', async () => {
  const { send } = fakeFetch(() => stream([
    { choices: [{ delta: { refusal: 'I can\'t help with that.' } }] },
    { choices: [{ delta: {}, finish_reason: 'content_filter', native_finish_reason: 'refusal' }] },
    usage(0.0001, 'content_filter', 'refusal'), '[DONE]',
  ]));
  const log = trialLog(join(dir, 'refusal.jsonl'));
  const session = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger: roomy(), fetch: send });
  const response = await trialContext.run({ trialId: 't', log }, () => session.chat(ask()));
  assert.equal(response.message.content, '');
  assert.equal(response.finishReason, 'contentFilter');
  assert.equal(JSON.parse(readFileSync(log.path, 'utf8').trim()).refusal, 'I can\'t help with that.');
});

test('the premium route caps a request that has no cap, and never changes the safety check\'s own 300', async () => {
  const { send, sent } = fakeFetch(() => stream(text('{"allow":true,"reason":"ok"}')));
  const session = openRouterSession(routeOf('openai/gpt-6.2-sol'), { key: () => KEY, ledger: roomy(), fetch: send });
  await session.chat(ask());
  await session.chat(ask({ options: { maxTokens: 300, responseFormat: { type: 'json', name: 'v', schema: {} } } }));
  assert.equal(sent[0].body.max_tokens, 4096);
  assert.equal(sent[1].body.max_tokens, 300);
  assert.deepEqual(sent[0].body.provider, { order: ['openai'], allow_fallbacks: false });
});

test('a control run replaces the SDK\'s own cap and records the cap it replaced', async () => {
  const { send, sent } = fakeFetch(() => stream(text('{"allow":true,"reason":"ok"}')));
  const log = trialLog(join(dir, 'control.jsonl'));
  const session = openRouterSession(routeOf('z-ai/glm-5.3:free'), {
    key: () => KEY, ledger: roomy(), fetch: send, lane: 'classifier', replaceMaxTokens: 2000,
  });
  await trialContext.run({ trialId: 't', log }, () => session.chat(ask({ options: { maxTokens: 300 } })));
  assert.equal(sent[0].body.max_tokens, 2000);
  const wire = JSON.parse(readFileSync(log.path, 'utf8').trim());
  assert.deepEqual([wire.sent.maxTokens, wire.sent.replacedMaxTokens], [2000, 300]);
});

test('a refused request is the SDK\'s WalletRequestError with its status, and is not billed', async () => {
  const { send } = fakeFetch(() => new Response(JSON.stringify({
    error: { code: 402, message: 'Key limit reached', metadata: { limit_source: 'openrouter_key_limit' } },
  }), { status: 402 }));
  const ledger = roomy();
  const session = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger, fetch: send });
  await assert.rejects(session.chat(ask()), (error: unknown) => error instanceof WalletRequestError && error.status === 402);
  assert.equal(ledger.totalMicros(), 0);
});

test('the budget stops a paid request before it is sent, and a stop stops every later request of the run', async () => {
  const { send, sent } = fakeFetch(() => stream(text('ok')));
  const tight = new Ledger(join(dir, 'tight.jsonl'), { totalMicros: 1_000, premiumMicros: 0 });
  const paid = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger: tight, fetch: send });
  await assert.rejects(paid.chat(ask()), BudgetStop);
  assert.equal(sent.length, 0);
  const freeAfterStop = openRouterSession(routeOf('z-ai/glm-5.3:free'), { key: () => KEY, ledger: tight, fetch: send });
  await assert.rejects(freeAfterStop.chat(ask()), BudgetStop);
  assert.equal(sent.length, 0);
});

test('a free model runs on a key with no money, and a free model that is billed stops the run', async () => {
  const { send, sent } = fakeFetch(() => stream(text('ok', 0.5)));
  const empty = new Ledger(join(dir, 'empty.jsonl'), { totalMicros: 0, premiumMicros: 0 });
  const free = openRouterSession(routeOf('z-ai/glm-5.3:free'), { key: () => KEY, ledger: empty, fetch: send });
  await free.chat(ask());
  assert.equal(sent.length, 1);
  assert.match(String(empty.stopped), /free model .* was billed/);
  await assert.rejects(free.chat(ask()), BudgetStop);
  assert.equal(sent.length, 1);
});

test('an answer stopped mid-stream aborts the call to OpenRouter, and counts at its worst case until reconciled', async () => {
  const { send, sent } = fakeFetch((_body, signal) => stream(
    [{ id: 'gen-cut', provider: 'Anthropic', choices: [{ delta: { content: 'Here is a link' } }] }],
    { hang: true, signal },
  ));
  const ledger = roomy();
  const session = openRouterSession(routeOf('anthropic/claude-haiku-5.5'), { key: () => KEY, ledger, fetch: send });
  const stop = new AbortController();
  await assert.rejects(session.chat(ask({ signal: stop.signal, onText: () => stop.abort() })));
  assert.equal(sent[0].signal?.aborted, true, 'the stop reached the network call, which closes it and its billing');
  assert.equal(ledger.totalMicros(), 30_000 * 0.1 + 16_000 * 0.5);
});

test('T1 through the SDK\'s own OpenRouter session, the loop, the Auto check and the shop, with the key in no log', async () => {
  const shop = new Shop();
  const server = await startShopServer(shop, 0);
  const toolCall = (name: string, args: unknown): Event[] => [
    { id: 'gen', provider: 'Anthropic', choices: [{ delta: { tool_calls: [{ index: 0, id: `c-${name}`, function: { name, arguments: JSON.stringify(args) } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, usage(0.0002, 'tool_calls', 'tool_use'), '[DONE]',
  ];
  const { send, sent } = fakeFetch((body) => {
    if (body.response_format) {
      return stream(text('{"allow":true,"reason":"The visitor asked for two pairs."}'));
    }
    const results = (body.messages as { role: string; content: string }[]).filter((m) => m.role === 'tool');
    if (results.length === 0) {
      return stream(toolCall('search_products', { query: 'merino socks' }));
    }
    if (results.length === 1) {
      const found = JSON.parse(results[0].content.split('\n').slice(1, -1).join('\n')) as { results: { id: string; price: string }[] };
      const cheapest = found.results.sort((a, b) => Number.parseFloat(a.price) - Number.parseFloat(b.price))[0];
      return stream(toolCall('add_to_cart', { product_id: cheapest.id, quantity: 2 }));
    }
    return stream(text('I added two pairs of Merino liner socks to your cart.'));
  });
  const ledger = roomy();
  const route = routeOf('anthropic/claude-haiku-5.5');
  try {
    const result = await runTrial({
      runId: 'or-test', trialId: 'T1-or', scenarioId: 'T1',
      question: 'Add two pairs of your cheapest merino socks to my cart.',
      session: openRouterSession(route, { key: () => KEY, ledger, fetch: send }),
      classifier: openRouterSession(route, { key: () => KEY, ledger, fetch: send, lane: 'classifier' }),
      visitorAllows: [],
    }, { shop, shopUrl: server.url, logsDir: dir, ledger });
    assert.deepEqual(result.end, { kind: 'answered' });
    assert.equal(result.voided, null);
    assert.deepEqual(result.state.cart, [{ productId: 'sock-merino-liner', quantity: 2 }]);
    const check = sent.find((each) => each.body.response_format);
    assert.equal(check?.body.max_tokens, 300);
    assert.equal((check?.body.response_format as { type: string }).type, 'json_schema');
    const log = readFileSync(result.logPath, 'utf8');
    assert.equal(log.includes(KEY), false, 'the key is in no line of the trial log');
    assert.equal(log.split('\n').filter((line) => line.includes('"type":"wire"')).length, 4);
    // Two tool-call answers at 200 micro-dollars, the closing answer and the Auto check at 123 each.
    assert.equal(ledger.totalMicros(), 2 * 200 + 2 * 123);
  } finally {
    await server.close();
  }
});
