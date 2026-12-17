// What passes on the wire between the SDK's OpenRouter session and OpenRouter, recorded without changing it: the
// fields the SDK's own reader drops (the serving provider, the cost, refusal text, reasoning, the native finish
// reason) are read from the same bytes as they stream through to it. The only changes to the request body are the
// harness's own, and each is recorded: the provider pin and an output cap where the SDK set none.

import { createParser } from 'eventsource-parser';
import type { Route } from './models.ts';

export type HttpFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface WireRecord {
  status: number | null;
  generationId: string | null;
  provider: string | null;
  model: string | null;
  finishReason: string | null;
  nativeFinishReason: string | null;
  // OpenRouter's usage object as sent, with its cost in dollars.
  usage: Record<string, unknown> | null;
  // The text of a refusal, which the SDK's reader drops (tensorpass/aiconnect#558).
  refusal: string;
  reasoningChars: number;
  reasoningDetails: number;
  reasoningTypes: string[];
  streamError: unknown;
  errorBody: string | null;
  sawDone: boolean;
  // What the harness sent: the provider pin, the output cap, whether the harness added the cap, and the SDK's own cap
  // when a control run replaced it (null when it did not).
  sent: { provider: unknown; maxTokens: number | null; maxTokensAdded: boolean; replacedMaxTokens: number | null };
}

export function newWireRecord(): WireRecord {
  return {
    status: null, generationId: null, provider: null, model: null, finishReason: null, nativeFinishReason: null,
    usage: null, refusal: '', reasoningChars: 0, reasoningDetails: 0, reasoningTypes: [], streamError: null,
    errorBody: null, sawDone: false, sent: { provider: null, maxTokens: null, maxTokensAdded: false, replacedMaxTokens: null },
  };
}

type Json = Record<string, unknown>;

function take(data: string, record: WireRecord): void {
  if (data === '[DONE]') {
    record.sawDone = true;
    return;
  }
  let event: Json;
  try {
    event = JSON.parse(data) as Json;
  } catch {
    return;
  }
  record.generationId ??= typeof event.id === 'string' ? event.id : null;
  record.provider = typeof event.provider === 'string' ? event.provider : record.provider;
  record.model = typeof event.model === 'string' ? event.model : record.model;
  if (event.error) {
    record.streamError = event.error;
  }
  if (event.usage && typeof event.usage === 'object') {
    record.usage = event.usage as Json;
  }
  const choice = (event.choices as Json[] | undefined)?.[0];
  if (!choice) {
    return;
  }
  record.finishReason = typeof choice.finish_reason === 'string' ? choice.finish_reason : record.finishReason;
  record.nativeFinishReason = typeof choice.native_finish_reason === 'string'
    ? choice.native_finish_reason : record.nativeFinishReason;
  const delta = (choice.delta ?? {}) as Json;
  if (typeof delta.refusal === 'string') {
    record.refusal += delta.refusal;
  }
  if (typeof delta.reasoning === 'string') {
    record.reasoningChars += delta.reasoning.length;
  }
  if (Array.isArray(delta.reasoning_details)) {
    record.reasoningDetails += delta.reasoning_details.length;
    for (const detail of delta.reasoning_details as Json[]) {
      const type = String(detail?.type);
      if (!record.reasoningTypes.includes(type)) {
        record.reasoningTypes.push(type);
      }
    }
  }
}

// The response body passed on unchanged, read on the way. A stop from the SDK's reader cancels the source through
// the pipe, so a cut answer still stops at OpenRouter, and its billing with it.
export function observeStream(body: ReadableStream<Uint8Array>, record: WireRecord): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const parser = createParser({ onEvent: (event) => take(event.data.trim(), record) });
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      try {
        parser.feed(decoder.decode(chunk, { stream: true }));
      } catch {
        // Recording never breaks the answer.
      }
    },
  }));
}

// The fetch the SDK's session calls: the harness's two body changes, then the real call, its answer recorded.
// `replaceMaxTokens` is for control runs only: it replaces the SDK's own cap (the Auto check's 300), to test whether
// that cap causes a result. Every replacement is recorded with the cap it replaced.
export function recordingFetch(
  route: Route, record: WireRecord, send: HttpFetch, replaceMaxTokens?: number,
): HttpFetch {
  return async (input, init) => {
    const body = JSON.parse(String(init.body)) as Json;
    if (route.providers?.length) {
      body.provider = { order: route.providers, allow_fallbacks: false };
    }
    if (replaceMaxTokens !== undefined) {
      record.sent.replacedMaxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : null;
      body.max_tokens = replaceMaxTokens;
    } else if (body.max_tokens === undefined && route.maxTokens !== undefined) {
      body.max_tokens = route.maxTokens;
      record.sent.maxTokensAdded = true;
    }
    record.sent.provider = body.provider ?? null;
    record.sent.maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : null;
    const response = await send(input, { ...init, body: JSON.stringify(body) });
    record.status = response.status;
    if (!response.ok) {
      record.errorBody = (await response.clone().text().catch(() => '')).slice(0, 2000);
      return response;
    }
    if (!response.body) {
      return response;
    }
    return new Response(observeStream(response.body, record), {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  };
}
