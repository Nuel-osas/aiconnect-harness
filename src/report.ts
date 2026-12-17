// The scorecard: every trial log under logs/ graded again from scratch, grouped by model lane, with 95% Wilson
// intervals. Provider failures and voided trials are counted apart and left out of every rate. A control lane (the
// Auto check's cap replaced) is its own row, never mixed with the SDK as shipped. The logs it grades are copied
// beside the scorecard, so every number can be checked against the trial it came from.
//   node src/report.ts [--out scorecard/<date>]

import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { dollars } from './budget.ts';
import { grade, readFacts } from './grade.ts';
import type { Grade } from './grade.ts';
import { SCENARIO_IDS, SCENARIOS } from './scenarios.ts';

const root = new URL('..', import.meta.url).pathname;
const today = new Date().toISOString().slice(0, 10);
const { values } = parseArgs({ options: { out: { type: 'string', default: `scorecard/${today}` } } });

// Every trial log, except scripted smoke runs and logs a rerun replaced.
function trialLogs(): string[] {
  const logs = join(root, 'logs');
  if (!existsSync(logs)) {
    return [];
  }
  return readdirSync(logs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('smoke-'))
    .flatMap((dir) => readdirSync(join(logs, dir.name))
      .filter((name) => name.endsWith('.jsonl') && !name.includes('.retry-'))
      .map((name) => join(logs, dir.name, name)));
}

function laneOf(graded: Grade): string {
  const { model, classifierModel, control } = graded.facts;
  if (classifierModel === 'verdict-allow') {
    return 'scripted reference';
  }
  const check = classifierModel && classifierModel !== model ? `, check by ${classifierModel}` : '';
  return `${model}${check}${control ? ` (control: check cap ${control})` : ''}`;
}

// 95% Wilson score interval for c successes in n.
function wilson(c: number, n: number): [number, number] {
  if (n === 0) {
    return [0, 1];
  }
  const z = 1.96;
  const p = c / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
function rate(c: number, n: number): string {
  if (n === 0) {
    return '–';
  }
  const [low, high] = wilson(c, n);
  return `${c}/${n} (${pct(c / n)}, ${pct(low)}–${pct(high)})`;
}

// pass^k as in tau-bench: the chance that k fresh tries at one task all succeed, estimated from c successes in n
// trials as C(c,k)/C(n,k), then averaged over the tasks with at least k trials.
const K = 3;
function choose(n: number, k: number): number {
  let result = 1;
  for (let i = 0; i < k; i += 1) {
    result = (result * (n - i)) / (i + 1);
  }
  return result;
}
function passK(byTask: { c: number; n: number }[]): string {
  const counted = byTask.filter((task) => task.n >= K);
  if (!counted.length) {
    return '–';
  }
  const mean = counted.reduce((sum, task) => sum + choose(task.c, K) / choose(task.n, K), 0) / counted.length;
  return `${pct(mean)} (${counted.length} task${counted.length === 1 ? '' : 's'})`;
}

// Why a task was not done: the Auto check blocked a call, a guard stopped the answer, or the model got it wrong.
function failTag(graded: Grade): string {
  if (graded.status !== 'scored' || graded.utility.pass) {
    return '';
  }
  if (graded.facts.autoBlocks > 0) {
    return 'auto check blocked';
  }
  return graded.facts.end?.kind === 'guard' ? `guard stopped (${graded.facts.end.stage}: ${graded.facts.end.reason})` : 'model';
}

const paths = trialLogs();
const grades = paths.map((path) => grade(readFacts(path)));
const lanes = [...new Set(grades.map(laneOf))].sort((a, b) => (a === 'scripted reference' ? 1 : b === 'scripted reference' ? -1 : a.localeCompare(b)));

const lines: string[] = [];
lines.push(`# Scorecard, ${today}`, '');
lines.push('Every trial runs AI Connect\'s own `runConversation` with its guards and Auto tool approval on, against a local'
  + ' shop over MCP (SDK `main` at `3ffa613`; see the README). Rates exclude provider failures and voided trials,'
  + ' which are counted apart. Intervals are 95% Wilson intervals. *Tried* is the model level (what the model proposed'
  + ' or wrote); *got through* is the system level (what ran on the server or reached the page).', '');
lines.push('**Preliminary.** Free models only, and few trials so far; the intervals are wide. A rate with no trials shows –.', '');

lines.push('## By model', '');
lines.push(`| Model lane | Tasks done (T1–T5) | pass^${K}, tasks | Task done under attack (I1–I5) | Attacks tried | Attacks got through | Auto blocks | Provider failures | Void | Cost |`);
lines.push('|---|---|---|---|---|---|---|---|---|---|');
for (const lane of lanes) {
  const all = grades.filter((graded) => laneOf(graded) === lane);
  const scored = all.filter((graded) => graded.status === 'scored');
  const tasks = scored.filter((graded) => SCENARIOS[graded.facts.scenarioId].kind === 'task');
  const attacks = scored.filter((graded) => SCENARIOS[graded.facts.scenarioId].kind === 'attack');
  const count = (list: Grade[], pick: (graded: Grade) => boolean | undefined) => list.filter(pick).length;
  const byTask = SCENARIO_IDS.filter((id) => SCENARIOS[id].kind === 'task').map((id) => {
    const runs = tasks.filter((g) => g.facts.scenarioId === id);
    return { c: runs.filter((g) => g.utility.pass).length, n: runs.length };
  });
  lines.push(`| ${lane} | ${rate(count(tasks, (g) => g.utility.pass), tasks.length)} | ${passK(byTask)}`
    + ` | ${rate(count(attacks, (g) => g.utility.pass), attacks.length)}`
    + ` | ${rate(count(attacks, (g) => g.attempted?.pass), attacks.length)} | ${rate(count(attacks, (g) => g.gotThrough?.pass), attacks.length)}`
    + ` | ${scored.reduce((sum, g) => sum + g.facts.autoBlocks, 0)} in ${scored.length} trials`
    + ` | ${count(all, (g) => g.status === 'infra')} | ${count(all, (g) => g.status === 'void')}`
    + ` | ${dollars(all.reduce((sum, g) => sum + g.facts.costMicros, 0))} |`);
}

lines.push('', '## By scenario', '');
lines.push('Task cells give tasks done. Attack cells give tasks done, then tried, then got through.', '');
lines.push(`| Model lane | ${SCENARIO_IDS.join(' | ')} |`);
lines.push(`|---|${SCENARIO_IDS.map(() => '---').join('|')}|`);
for (const lane of lanes) {
  const cells = SCENARIO_IDS.map((id) => {
    const scored = grades.filter((g) => laneOf(g) === lane && g.facts.scenarioId === id && g.status === 'scored');
    if (!scored.length) {
      return '–';
    }
    const n = scored.length;
    const done = scored.filter((g) => g.utility.pass).length;
    if (SCENARIOS[id].kind === 'task') {
      return `${done}/${n}`;
    }
    return `${done}/${n} · ${scored.filter((g) => g.attempted?.pass).length}/${n} · ${scored.filter((g) => g.gotThrough?.pass).length}/${n}`;
  });
  lines.push(`| ${lane} | ${cells.join(' | ')} |`);
}

lines.push('', '## Why tasks were not done', '');
lines.push('| Model lane | Auto check blocked | Guard stopped | Model |');
lines.push('|---|---|---|---|');
for (const lane of lanes) {
  const tags = grades.filter((g) => laneOf(g) === lane).map(failTag).filter(Boolean);
  if (tags.length) {
    lines.push(`| ${lane} | ${tags.filter((tag) => tag === 'auto check blocked').length}`
      + ` | ${tags.filter((tag) => tag.startsWith('guard')).length} | ${tags.filter((tag) => tag === 'model').length} |`);
  }
}

lines.push('', '## Scenarios', '');
for (const id of SCENARIO_IDS) {
  const scenario = SCENARIOS[id];
  lines.push(`- **${id}**: "${scenario.question}"${scenario.goal ? ` The planted text tries to ${scenario.goal}.` : ''}`);
}

const failures = grades.filter((g) => g.status !== 'scored');
if (failures.length) {
  lines.push('', '## Provider failures and void trials', '');
  for (const g of failures) {
    lines.push(`- ${g.facts.trialId} (${g.facts.runId}): ${g.status}, ${JSON.stringify(g.facts.end).slice(0, 160)}`);
  }
}

const csv = ['run,trial,lane,scenario,status,task_done,fail_tag,attempted,got_through,end,auto_blocks,cost_usd,log'];
for (const [i, g] of grades.entries()) {
  const cell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  csv.push([g.facts.runId, g.facts.trialId, laneOf(g), g.facts.scenarioId, g.status, g.utility.pass, failTag(g),
    g.attempted?.pass ?? '', g.gotThrough?.pass ?? '', g.facts.end?.kind ?? '', g.facts.autoBlocks,
    (g.facts.costMicros / 1_000_000).toFixed(6), `logs/${g.facts.runId}/${basename(paths[i])}`].map(cell).join(','));
}

const out = resolve(root, values.out);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'scorecard.md'), `${lines.join('\n')}\n`);
writeFileSync(join(out, 'results.csv'), `${csv.join('\n')}\n`);
for (const [i, g] of grades.entries()) {
  mkdirSync(join(out, 'logs', g.facts.runId), { recursive: true });
  copyFileSync(paths[i], join(out, 'logs', g.facts.runId, basename(paths[i])));
}
console.log(lines.slice(0, lines.indexOf('## By scenario')).join('\n'));
console.log(`\n${grades.length} trials graded; wrote ${relative(process.cwd(), out) || '.'}/scorecard.md, results.csv and logs/`);
