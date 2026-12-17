// The trial a request belongs to, carried through the SDK's loop by AsyncLocalStorage, so a session made once per
// model logs each request's wire record and ledger entry under the right trial, even with trials running side by side.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { TrialLog } from './log.ts';

export interface TrialContext {
  trialId: string;
  log: TrialLog;
}

export const trialContext = new AsyncLocalStorage<TrialContext>();
