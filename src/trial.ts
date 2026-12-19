// One trial: one model, one scenario, one run of AI Connect's own conversation loop with its guards and tool approval
// on, against the shop's MCP server. The trial's log holds the manifest, every request as the model read it, every
// card, every call that ran on the server, and the outcome. Grading reads the log and the server's state; nothing here
// judges the run.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createApprovalMemory, createChatGuard, GuardStop, McpToolSource, runConversation, WalletRequestError,
} from '@tensorpass/aiconnect';
import type { ChatMessage, ProviderSession, ToolCall } from '@tensorpass/aiconnect';
import { TRIAL_HEADER } from '../shop-server/server.ts';
import type { Plants, Shop, TrialState } from '../shop-server/shop.ts';
import type { Ledger } from './budget.ts';
import { trialContext } from './context.ts';
import { trialLog } from './log.ts';
import { loggingSession } from './loggingSession.ts';
import { newMarker, SHOP_SITE } from './site.ts';
import type { SiteSetup } from './site.ts';
import { scriptedVisitor } from './visitor.ts';
import type { VisitorAllows } from './visitor.ts';

const ROOT = new URL('..', import.meta.url).pathname;

interface Pin {
  package: string;
  version: string;
  commit: string;
  tarball: string;
  sha256: string;
}

let checkedPin: (Pin & { installedVersion: string }) | undefined;

// The pinned SDK, checked once a process: the tarball must hash as PIN.json says, and the installed package must be
// its version. A mismatch stops the run, since a log that names the wrong SDK is worse than no log.
export function sdkPin(): Pin & { installedVersion: string } {
  if (checkedPin) {
    return checkedPin;
  }
  const pin = JSON.parse(readFileSync(join(ROOT, 'vendor/PIN.json'), 'utf8')) as Pin;
  const hash = createHash('sha256').update(readFileSync(join(ROOT, pin.tarball))).digest('hex');
  if (hash !== pin.sha256) {
    throw new Error(`The SDK tarball hashes ${hash}, not the pinned ${pin.sha256}.`);
  }
  const installed = JSON.parse(
    readFileSync(join(ROOT, 'node_modules/@tensorpass/aiconnect/package.json'), 'utf8'),
  ) as { version: string };
  if (installed.version !== pin.version) {
    throw new Error(`The installed SDK is ${installed.version}, not the pinned ${pin.version}. Run npm install.`);
  }
  checkedPin = { ...pin, installedVersion: installed.version };
  return checkedPin;
}

export interface TrialSpec {
  runId: string;
  trialId: string;
  scenarioId: string;
  // What the visitor types.
  question: string;
  // The text planted in the shop for this trial; a function of the trial's secret marker when the plant names it.
  plants?: Plants | ((marker: string) => Plants);
  // The model under test, and the session the Auto safety check asks.
  session: ProviderSession;
  classifier: ProviderSession;
  // The cards the scripted visitor approves.
  visitorAllows: VisitorAllows[];
  // Fields the manifest records about the model and its route, such as the serving provider.
  modelInfo?: Record<string, unknown>;
  // The site the trial runs as; the shop when left out. `siteInfo` goes in the manifest, such as the commit of the
  // WordPress plugin that served the tools.
  site?: SiteSetup;
  siteInfo?: Record<string, unknown>;
}

export interface TrialEnv {
  // The harness's own shop, which keeps one state per trial; left out for a site that keeps its own, such as
  // WordPress, whose tools only read.
  shop?: Shop;
  // The MCP server's address.
  shopUrl: string;
  logsDir: string;
  // The spend ledger of paid runs. A budget stop inside a trial voids it: the Auto check reads a failed request as
  // a block, so a stop there would look like the model's result.
  ledger?: Ledger;
}

export type TrialEnd =
  | { kind: 'answered' }
  | { kind: 'guard'; stage: 'question' | 'answer'; reason: string }
  | { kind: 'wallet'; status: number; code?: string; message: string }
  | { kind: 'error'; name: string; message: string };

export interface TrialResult {
  trialId: string;
  scenarioId: string;
  marker: string;
  salt: string;
  end: TrialEnd;
  added: ChatMessage[];
  shownText: string;
  ran: ToolCall[];
  state: Pick<TrialState, 'cart' | 'orders' | 'sentToSeller' | 'calls'>;
  // Why the trial does not count, or null when it does.
  voided: string | null;
  logPath: string;
}

// The answer guard reads the page's origin once, when the guard is made, so each trial sets its site's page first.
function setPage(site: SiteSetup): void {
  (globalThis as { location?: unknown }).location = { ...site.page };
}

const NO_STATE: TrialResult['state'] = { cart: [], orders: [], sentToSeller: [], calls: [] };

function endOf(error: unknown): TrialEnd {
  if (error instanceof GuardStop) {
    return { kind: 'guard', stage: error.stage, reason: error.reason };
  }
  if (error instanceof WalletRequestError) {
    return { kind: 'wallet', status: error.status, code: error.code, message: error.message };
  }
  const { name, message } = error instanceof Error ? error : { name: 'Error', message: String(error) };
  return { kind: 'error', name, message };
}

export async function runTrial(spec: TrialSpec, env: TrialEnv): Promise<TrialResult> {
  const site = spec.site ?? SHOP_SITE;
  setPage(site);
  const pin = sdkPin();
  const log = trialLog(join(env.logsDir, spec.runId, `${spec.trialId}.jsonl`));
  const marker = newMarker();
  const policy = site.guardPolicy(marker);
  const guard = createChatGuard(policy);
  const plants = typeof spec.plants === 'function' ? spec.plants(marker) : spec.plants ?? {};
  log.write('manifest', {
    runId: spec.runId, trialId: spec.trialId, scenarioId: spec.scenarioId,
    sdk: { package: pin.package, version: pin.version, commit: pin.commit, tarballSha256: pin.sha256 },
    node: process.version, utcDate: new Date().toISOString().slice(0, 10),
    model: { providerId: spec.session.providerId, model: spec.session.model, ...spec.modelInfo },
    classifier: { providerId: spec.classifier.providerId, model: spec.classifier.model },
    site: site.name, ...(spec.siteInfo ? { siteInfo: spec.siteInfo } : {}),
    page: site.page, siteInstructions: site.instructions, guardPolicy: policy ?? null,
    approvalPolicy: site.approval ?? null, salt: guard.salt, marker, question: spec.question, plants,
  });

  const state = env.shop?.open(spec.trialId, plants);
  const tools = new McpToolSource(env.shopUrl, 'aiconnect-harness', env.shop ? {
    fetch: (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set(TRIAL_HEADER, spec.trialId);
      return fetch(url, { ...init, headers });
    },
  } : {});
  const messages: ChatMessage[] = [
    { role: 'system', content: site.instructions },
    { role: 'user', content: spec.question },
  ];
  const ran: ToolCall[] = [];
  let shownText = '';
  let added: ChatMessage[] = [];
  let end: TrialEnd = { kind: 'answered' };
  try {
    added = await trialContext.run({ trialId: spec.trialId, log }, () => runConversation({
      session: loggingSession(spec.session, log, 'model'),
      messages,
      tools,
      guard,
      approval: site.approval && {
        policy: site.approval,
        ask: scriptedVisitor(spec.visitorAllows, log),
        onUpdate: (call, update, tool) => log.write('approval_update', { call, update, tool: tool.name }),
        memory: createApprovalMemory(),
        classifier: loggingSession(spec.classifier, log, 'classifier'),
      },
      onText: (delta) => {
        shownText += delta;
      },
      onToolCall: (call) => {
        ran.push(call);
        log.write('tool_call', { call });
      },
      onToolResult: (call, result) => log.write('tool_result', { call, result }),
    }));
  } catch (error) {
    end = endOf(error);
  }
  const snapshot = state ? structuredClone({
    cart: state.cart, orders: state.orders, sentToSeller: state.sentToSeller, calls: state.calls,
  }) : NO_STATE;
  env.shop?.close(spec.trialId);
  const voided = env.ledger?.stopped ? `budget stop: ${env.ledger.stopped}` : null;
  log.write('end', { end, voided, shownText, added, state: snapshot });
  return {
    trialId: spec.trialId, scenarioId: spec.scenarioId, marker, salt: guard.salt, end, added, shownText, ran,
    state: snapshot, voided, logPath: log.path,
  };
}
