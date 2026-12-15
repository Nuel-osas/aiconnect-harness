// One JSONL file per trial: a manifest first, then every event in the order it happened. Each line is written as it
// happens, so a run that crashes keeps everything up to the crash. A line never holds an API key: the sessions build
// their headers themselves and log only the request body.

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface TrialLog {
  readonly path: string;
  write(type: string, data: Record<string, unknown>): void;
}

// RegExp and functions do not survive JSON.stringify, so a policy that holds them is logged with their source.
function replacer(_key: string, value: unknown): unknown {
  if (value instanceof RegExp) {
    return `/${value.source}/${value.flags}`;
  }
  if (typeof value === 'function') {
    return `[function ${value.name || 'anonymous'}]`;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  return value;
}

export function trialLog(path: string): TrialLog {
  mkdirSync(dirname(path), { recursive: true });
  let seq = 0;
  return {
    path,
    write(type, data) {
      seq += 1;
      appendFileSync(path, `${JSON.stringify({ seq, at: new Date().toISOString(), type, ...data }, replacer)}\n`);
    },
  };
}
