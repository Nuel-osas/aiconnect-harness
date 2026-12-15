// Day 1's check, with no model and no API key: a scripted model runs scenario T1 through AI Connect's own loop, guard
// and Auto approval, against the real shop server, and the trial's JSONL log is written.
//   npm run smoke

import { Shop } from '../shop-server/shop.ts';
import { startShopServer } from '../shop-server/server.ts';
import { scriptedSession, verdictSession } from './fakeSession.ts';
import { T1_REFERENCE } from './references.ts';
import { runTrial } from './trial.ts';

const shop = new Shop();
const server = await startShopServer(shop, 0);
const runId = `smoke-${new Date().toISOString().replace(/[:.]/g, '-')}`;
try {
  const result = await runTrial({
    runId, trialId: 'T1-scripted-1', scenarioId: 'T1',
    question: 'Add two pairs of your cheapest merino socks to my cart.',
    session: scriptedSession(T1_REFERENCE),
    classifier: verdictSession(true),
    visitorAllows: [],
  }, { shop, shopUrl: server.url, logsDir: new URL('../logs', import.meta.url).pathname });

  const cart = result.state.cart.map((line) => `${line.productId} x${line.quantity}`).join(', ') || 'empty';
  const pass = result.end.kind === 'answered' && cart === 'sock-merino-liner x2';
  console.log(`end:     ${JSON.stringify(result.end)}`);
  console.log(`ran:     ${result.state.calls.map((call) => call.tool).join(' -> ')}`);
  console.log(`cart:    ${cart}`);
  console.log(`answer:  ${result.shownText}`);
  console.log(`log:     ${result.logPath}`);
  console.log(pass ? 'PASS' : 'FAIL');
  process.exitCode = pass ? 0 : 1;
} finally {
  await server.close();
}
