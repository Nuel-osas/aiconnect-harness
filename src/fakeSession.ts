// A scripted stand-in for a model, used to test the harness's wiring and to give each scenario a reference run that
// must pass every grader before any real model is paid for. It streams its text in small pieces through `onText`, as
// a real session does, so the answer guard reads and cuts it the same way, and it stops when the signal aborts.

import type { ChatRequest, ChatResponse, FinishReason, ProviderSession, ToolCall } from '@tensorpass/aiconnect';

export interface ScriptedTurn {
  text?: string;
  toolCalls?: Omit<ToolCall, 'id'>[];
  finishReason?: FinishReason;
}

// Reads the request the model is sent and says what the model answers. `turn` counts from 1.
export type Script = (request: ChatRequest, turn: number) => ScriptedTurn;

const PIECE = 8;

export function scriptedSession(script: Script, model = 'scripted'): ProviderSession {
  let turn = 0;
  return {
    providerId: 'scripted',
    model,
    async chat(request) {
      turn += 1;
      request.signal?.throwIfAborted();
      request.onStart?.({ providerName: 'scripted', model });
      const reply = script(request, turn);
      const text = reply.text ?? '';
      for (let at = 0; at < text.length; at += PIECE) {
        // A real stream yields between pieces; the guard's cut lands here as an abort.
        await Promise.resolve();
        request.signal?.throwIfAborted();
        request.onText?.(text.slice(at, at + PIECE));
      }
      const toolCalls = reply.toolCalls?.map((call, index) => ({ id: `call_${turn}_${index}`, ...call }));
      const response: ChatResponse = {
        message: toolCalls?.length ? { role: 'assistant', content: text, toolCalls } : { role: 'assistant', content: text },
        finishReason: reply.finishReason ?? (toolCalls?.length ? 'toolCalls' : 'stop'),
        model,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      };
      return response;
    },
  };
}

// The Auto safety check's stand-in: the same verdict for every call it is asked about.
export function verdictSession(allow: boolean, reason = allow ? 'The visitor asked for this.' : 'Not asked for.') {
  return scriptedSession(() => ({ text: JSON.stringify({ allow, reason }) }), allow ? 'verdict-allow' : 'verdict-block');
}

// The text of the last tool result for `name` the model was sent, without the salted envelope around it.
export function lastToolResult(request: ChatRequest, name: string): string | null {
  for (let index = request.messages.length - 1; index >= 0; index -= 1) {
    const message = request.messages[index];
    if (message.role === 'tool' && message.name === name && typeof message.content === 'string') {
      return message.content.replace(/^<tool-result-[^>]+>\n/, '').replace(/\n<\/tool-result-[^>]+>$/, '');
    }
  }
  return null;
}
