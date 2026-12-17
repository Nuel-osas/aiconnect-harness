// The spend ledger and its hard stops. Money stays in whole micro-dollars. A request's cost is the one OpenRouter
// reported; a request whose cost was not reported (a stream cut before its usage chunk) counts at its worst case
// until it is reconciled, so the ledger never reads low. The caps come from the key's own spending limit.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tier } from './models.ts';

export class BudgetStop extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetStop';
  }
}

export interface Caps {
  // No request starts once the ledger reaches this, in micro-dollars.
  totalMicros: number;
  premiumMicros: number;
}

export interface LedgerEntry {
  at: string;
  trialId: string | null;
  model: string;
  tier: Tier;
  generationId: string | null;
  // As OpenRouter reported it, or null when it reported none.
  costMicros: number | null;
  // What the entry counts for: the reported cost, or the worst case when none was reported.
  countedMicros: number;
}

const MICROS = 1_000_000;

export function toMicros(dollars: number): number {
  return Math.round(dollars * MICROS);
}

export function dollars(micros: number): string {
  return `$${(micros / MICROS).toFixed(4)}`;
}

export class Ledger {
  private readonly path: string;
  private readonly caps: Caps;
  private readonly entries: LedgerEntry[] = [];
  private stopReason: string | null = null;

  // The ledger at `path` carries over from earlier runs, so the caps cover every run, not only this one.
  constructor(path: string, caps: Caps) {
    this.path = path;
    this.caps = caps;
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
        this.entries.push(JSON.parse(line) as LedgerEntry);
      }
    }
  }

  get stopped(): string | null {
    return this.stopReason;
  }

  totalMicros(tier?: Tier): number {
    return this.entries.filter((entry) => !tier || entry.tier === tier)
      .reduce((sum, entry) => sum + entry.countedMicros, 0);
  }

  // Throws before a request that could pass a cap. A free model may always run; it is checked after it answers.
  assertRoom(tier: Tier, worstMicros: number): void {
    if (this.stopReason) {
      throw new BudgetStop(`Budget stop: ${this.stopReason}.`);
    }
    if (tier === 'free') {
      return;
    }
    const total = this.totalMicros();
    if (total + worstMicros > this.caps.totalMicros) {
      this.stop(`the ledger holds ${dollars(total)} and the next request could cost ${dollars(worstMicros)}, `
        + `past the stop at ${dollars(this.caps.totalMicros)}`);
    }
    const premium = this.totalMicros('premium');
    if (tier === 'premium' && premium + worstMicros > this.caps.premiumMicros) {
      this.stop(`the premium model has spent ${dollars(premium)}, near its stop at ${dollars(this.caps.premiumMicros)}`);
    }
  }

  record(entry: Omit<LedgerEntry, 'at'>): void {
    const full = { at: new Date().toISOString(), ...entry };
    this.entries.push(full);
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(full)}\n`);
    if (entry.tier === 'free' && entry.costMicros !== null && entry.costMicros > 0) {
      this.stop(`the free model ${entry.model} was billed ${dollars(entry.costMicros)}`);
    }
  }

  private stop(reason: string): never {
    this.stopReason = reason;
    throw new BudgetStop(`Budget stop: ${reason}.`);
  }
}

export interface KeyInfo {
  limitMicros: number | null;
  usageMicros: number;
  isFreeTier: boolean;
}

// The key's own limit and spend, from OpenRouter's key endpoint. Unreadable is an error, never a default.
export async function readKey(key: string, send: typeof fetch = fetch): Promise<KeyInfo> {
  const response = await send('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } });
  if (!response.ok) {
    throw new Error(`OpenRouter's key endpoint answered ${response.status}.`);
  }
  const { data } = await response.json() as { data?: { limit?: unknown; usage?: unknown; is_free_tier?: unknown } };
  if (!data || typeof data.usage !== 'number') {
    throw new Error('OpenRouter\'s key endpoint gave no usage for this key.');
  }
  return {
    limitMicros: typeof data.limit === 'number' ? toMicros(data.limit) : null,
    usageMicros: toMicros(data.usage),
    isFreeTier: data.is_free_tier === true,
  };
}

// The most any key may allow, and the share of its limit each stop leaves room under.
const MAX_KEY_LIMIT = toMicros(20);
const TOTAL_SHARE = 0.85;
const PREMIUM_SHARE = 0.6;

// The caps for a run. Paid models run only on a key whose limit is set and at most $20; a key without a limit, or
// with a larger one, may run free models only.
export function capsFor(key: KeyInfo, tiers: Tier[]): Caps {
  const paid = tiers.some((tier) => tier !== 'free');
  if (paid && (key.limitMicros === null || key.limitMicros > MAX_KEY_LIMIT)) {
    throw new BudgetStop('Paid models need a key with a credit limit of $20 or less. Set one on openrouter.ai/keys.');
  }
  const limit = key.limitMicros ?? 0;
  return { totalMicros: Math.floor(limit * TOTAL_SHARE), premiumMicros: Math.floor(limit * PREMIUM_SHARE) };
}
