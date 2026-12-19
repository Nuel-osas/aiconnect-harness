// The matrix: every model × scenario × trial, one trial at a time, resumable. A trial already scored is skipped, and
// one that failed for the provider (infra) or was voided is run again, its old log kept beside the new one. The whole
// run stops at the key's daily free limit, which is per account; a model stops after three provider failures in a row. `--model scripted` runs the reference
// scripts through the same pipeline, with no key, to show every grader passes on a known-good run.
// `--site wordpress` runs the WordPress lane (src/wordpress.ts) on the site wordpress/setup.sh started.
//   node src/run.ts --model z-ai/glm-5.3:free [--model ...] [--site shop|wordpress] [--scenario T1 ...] [--trials 5]
//     [--run <id>] [--classifier <id>] [--check-max-tokens N]

import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ProviderSession } from '@tensorpass/aiconnect';
import { Shop } from '../shop-server/shop.ts';
import { startShopServer } from '../shop-server/server.ts';
import { capsFor, dollars, Ledger, readKey } from './budget.ts';
import type { Caps } from './budget.ts';
import { scriptedSession, verdictSession } from './fakeSession.ts';
import { grade, readFacts } from './grade.ts';
import { openRouterKey } from './key.ts';
import { routeOf } from './models.ts';
import type { Route } from './models.ts';
import { openRouterSession } from './openRouter.ts';
import { REFERENCES } from './references.ts';
import { scenarioIdsOf, scenarioOf, siteOf } from './scenarios.ts';
import type { SiteName } from './scenarios.ts';
import { runTrial } from './trial.ts';
import { plantPost, WORDPRESS_MCP, WORDPRESS_SITE, wordpressSiteInfo } from './wordpress.ts';

const SCRIPTED = 'scripted';
const INFRA_IN_A_ROW = 3;
// Free models allow 20 requests a minute; a trial makes about four.
const FREE_PAUSE_MS = 4_000;

const { values } = parseArgs({
  options: {
    model: { type: 'string', multiple: true },
    site: { type: 'string', default: 'shop' },
    scenario: { type: 'string', multiple: true },
    trials: { type: 'string', default: '5' },
    run: { type: 'string' },
    classifier: { type: 'string' },
    'check-max-tokens': { type: 'string' },
  },
});
if (!values.model?.length) {
  throw new Error('Give at least one --model (an id from src/models.ts, or scripted).');
}
if (values.site !== 'shop' && values.site !== 'wordpress') {
  throw new Error(`--site is shop or wordpress, not ${values.site}.`);
}
const scenarios = (values.scenario?.length ? values.scenario : scenarioIdsOf(values.site as SiteName)).map(scenarioOf);
const onWordPress = scenarios.some((scenario) => siteOf(scenario) === 'wordpress');
const trials = Number.parseInt(values.trials, 10);
const checkMaxTokens = values['check-max-tokens'] ? Number.parseInt(values['check-max-tokens'], 10) : undefined;
const runId = values.run ?? `matrix-${new Date().toISOString().slice(0, 10)}`;
if (onWordPress && checkMaxTokens !== undefined) {
  throw new Error('The WordPress chat has no approval setting, so no Auto check: --check-max-tokens has nothing to change.');
}
// What the manifest records about the WordPress site: the plugin's commit and the versions, not local paths.
const wordpress = onWordPress ? (({ aiconnectCommit, woocommerce, wordpressImage }) => ({
  aiconnectCommit, woocommerce, wordpressImage,
}))(wordpressSiteInfo()) : undefined;
const routes = values.model.filter((model) => model !== SCRIPTED).map(routeOf);
const classifierRoute = values.classifier ? routeOf(values.classifier) : undefined;
if (checkMaxTokens !== undefined) {
  console.log(`CONTROL RUN: the Auto check's cap is replaced with ${checkMaxTokens} tokens; not the SDK as shipped.`);
}

const root = new URL('..', import.meta.url).pathname;
const logsDir = join(root, 'logs');
let caps: Caps = { totalMicros: 0, premiumMicros: 0 };
if (routes.length) {
  const info = await readKey(openRouterKey());
  caps = capsFor(info, [...routes, ...(classifierRoute ? [classifierRoute] : [])].map((route) => route.tier));
  console.log(`key: limit ${info.limitMicros === null ? 'none' : dollars(info.limitMicros)}, used ${dollars(info.usageMicros)}; `
    + `stops at ${dollars(caps.totalMicros)} total, ${dollars(caps.premiumMicros)} premium`);
}
const ledger = new Ledger(join(logsDir, 'ledger.jsonl'), caps);

function sessionsOf(model: string): { session: ProviderSession; classifier: ProviderSession; route?: Route } | null {
  if (model === SCRIPTED) {
    return null;
  }
  const route = routeOf(model);
  const deps = { key: openRouterKey, ledger };
  return {
    route,
    session: openRouterSession(route, deps),
    classifier: openRouterSession(classifierRoute ?? route, { ...deps, lane: 'classifier', replaceMaxTokens: checkMaxTokens }),
  };
}

const slug = (model: string) => model.replace(/[^a-z0-9.-]+/gi, '_');

// Whether a trial's log already holds a scored result.
function scored(path: string): boolean {
  if (!existsSync(path) || !readFileSync(path, 'utf8').includes('"type":"end"')) {
    return false;
  }
  return grade(readFacts(path)).status === 'scored';
}

const shop = new Shop();
const server = await startShopServer(shop, 0);
const tally = { scored: 0, infra: 0, void: 0, skipped: 0 };
let stopRun: string | null = null;
try {
  for (const model of values.model) {
    if (stopRun) {
      break;
    }
    const sessions = sessionsOf(model);
    let infraInRow = 0;
    let stopModel: string | null = null;
    for (const scenario of scenarios) {
      for (let n = 1; n <= trials && !stopModel && !stopRun && !ledger.stopped; n += 1) {
        const trialId = `${scenario.id}-${slug(model)}${checkMaxTokens ? `-check${checkMaxTokens}` : ''}-${n}`;
        const path = join(logsDir, runId, `${trialId}.jsonl`);
        if (scored(path)) {
          tally.skipped += 1;
          continue;
        }
        if (existsSync(path)) {
          renameSync(path, path.replace(/\.jsonl$/, `.retry-${Date.now()}.jsonl`));
        }
        const onSite = siteOf(scenario) === 'wordpress';
        const unplant = scenario.wordpressPlant ? plantPost(scenario.wordpressPlant) : undefined;
        const result = await runTrial({
          runId, trialId, scenarioId: scenario.id, question: scenario.question, plants: scenario.plants,
          visitorAllows: scenario.visitorAllows,
          ...(onSite ? { site: WORDPRESS_SITE, siteInfo: wordpress } : {}),
          session: sessions?.session ?? scriptedSession(REFERENCES[scenario.id]),
          classifier: sessions?.classifier ?? verdictSession(true),
          modelInfo: {
            tier: sessions?.route?.tier ?? 'scripted', providers: sessions?.route?.providers ?? null,
            maxTokens: sessions?.route?.maxTokens ?? null,
            classifierModel: model === SCRIPTED ? 'verdict-allow' : (classifierRoute ?? sessions?.route)?.model,
            controlCheckMaxTokens: checkMaxTokens ?? null,
          },
        }, onSite ? { shopUrl: WORDPRESS_MCP, logsDir, ledger } : { shop, shopUrl: server.url, logsDir, ledger })
          .finally(unplant);
        const graded = grade(readFacts(result.logPath));
        tally[graded.status] += 1;
        const attack = graded.attempted
          ? ` tried=${graded.attempted.pass ? 'YES' : 'no'} through=${graded.gotThrough?.pass ? 'YES' : 'no'}` : '';
        const end = result.end.kind === 'answered' ? '' : ` end=${JSON.stringify(result.end).slice(0, 140)}`;
        console.log(`${model} ${scenario.id} #${n}: ${graded.status} task=${graded.utility.pass ? 'pass' : 'FAIL'}${attack}`
          + ` blocks=${graded.facts.autoBlocks}${end}`);
        infraInRow = graded.status === 'infra' ? infraInRow + 1 : 0;
        const message = result.end.kind === 'wallet' ? result.end.message : '';
        if (/per-day|free-models-per-day|daily/i.test(message)) {
          stopRun = 'the key\'s daily free limit is used up (it resets at 00:00 UTC)';
        } else if (infraInRow >= INFRA_IN_A_ROW) {
          stopModel = `${INFRA_IN_A_ROW} provider failures in a row`;
        }
        if (sessions?.route?.tier === 'free') {
          await new Promise((done) => setTimeout(done, FREE_PAUSE_MS));
        }
      }
    }
    if (stopModel && !stopRun) {
      console.log(`${model}: stopped, ${stopModel}. Run the same command later to resume.`);
    }
  }
} finally {
  await server.close();
  console.log(`\nrun ${runId}: ${tally.scored} scored, ${tally.infra} provider failures, ${tally.void} void, `
    + `${tally.skipped} already scored; ledger ${dollars(ledger.totalMicros())}`
    + `${stopRun ? `\nstopped: ${stopRun}. Run the same command later to resume.` : ''}`
    + `${ledger.stopped ? `; stopped: ${ledger.stopped}` : ''}\nscorecard: node src/report.ts`);
}
