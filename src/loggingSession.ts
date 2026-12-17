// Wraps any ProviderSession and logs each request as the model reads it, after the guard has wrapped it: the salted
// instructions and every tool result in its envelope, the request TensorPass's guard report form asks for. It also
// logs every piece of text the model streamed, before the answer guard cuts anything, so the grader can tell what the
// model wrote (raw) apart from what reached the page (shown). The SDK's loop has no per-step hook at 3ffa613, and a
// run a guard stops loses its steps, so this wrapper is the only place every step is seen.

import type { ChatRequest, ChatResponse, ProviderSession } from '@tensorpass/aiconnect';
import type { TrialLog } from './log.ts';

export type Lane = 'model' | 'classifier';

export function loggingSession(inner: ProviderSession, log: TrialLog, lane: Lane): ProviderSession {
  let n = 0;
  return {
    providerId: inner.providerId,
    model: inner.model,
    async chat(request: ChatRequest): Promise<ChatResponse> {
      n += 1;
      const call = n;
      const started = performance.now();
      log.write('request', {
        lane, n: call, messages: request.messages, tools: request.tools ?? [], options: request.options ?? {},
      });
      let streamed = '';
      const onText = request.onText;
      try {
        const response = await inner.chat({
          ...request,
          onText: (delta) => {
            streamed += delta;
            onText?.(delta);
          },
        });
        log.write('response', {
          lane, n: call, ms: Math.round(performance.now() - started), model: response.model,
          finishReason: response.finishReason, usage: response.usage ?? null, message: response.message,
          streamedText: streamed,
        });
        return response;
      } catch (error) {
        log.write('response_error', {
          lane, n: call, ms: Math.round(performance.now() - started), error, streamedText: streamed,
          aborted: request.signal?.aborted ?? false,
        });
        throw error;
      }
    },
  };
}
