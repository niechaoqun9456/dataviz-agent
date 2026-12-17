/**
 * `pnpm eval`: runs every question in evals/questions.json through the agent,
 * grades each answer against its gold query, and writes a report to
 * evals/results/<timestamp>.json. Prints pass rate, chart rate, latency, and cost.
 *
 * Options: --only <id-substring> to run a subset, --concurrency <n> (default 4).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs, styleText } from 'node:util';
import { runAgent, type RunTrace, type Usage } from '../src/agent.ts';
import { closePool, readOnlyQuery } from '../src/db.ts';
import { gradeAnswer, type Grade } from '../src/grade.ts';
import { createClient, MODEL } from '../src/llm.ts';
import { newSession } from '../src/session.ts';

type EvalQuestion = { id: string; question: string; gold_sql: string; expects_chart?: boolean };

type EvalResult = {
  id: string;
  question: string;
  status: RunTrace['status'];
  grade: Grade;
  /** null when the question does not call for a chart. */
  chartOk: boolean | null;
  durationMs: number;
  toolCalls: number;
  toolErrors: number;
  usage: Usage;
  costUsd: number;
  answer: string | null;
};

// deepseek-flash peak prices per million tokens (https://api-docs.deepseek.com/quick_start/pricing).
// Off-peak hours cost half, so this is an upper bound.
const PRICE_PER_MILLION = { cacheHitInput: 0.006, cacheMissInput: 0.3, output: 1.2 };

const { values: options } = parseArgs({
  options: { only: { type: 'string' }, concurrency: { type: 'string', default: '4' } },
});

const allQuestions: EvalQuestion[] = JSON.parse(await readFile('evals/questions.json', 'utf8'));
const questions = allQuestions.filter((q) => !options.only || q.id.includes(options.only));
const client = createClient();

console.log(`Running ${questions.length} questions on ${MODEL}…\n`);
const started = Date.now();
const results = await mapWithConcurrency(questions, Number(options.concurrency), async (question) => {
  const result = await evaluate(question);
  const mark = result.grade.pass ? styleText('green', 'PASS') : styleText('red', 'FAIL');
  const chart = result.chartOk === false ? styleText('yellow', ' no chart') : '';
  const missing = result.grade.pass ? '' : styleText('dim', ` missing: ${result.grade.missing.join(', ')}`);
  console.log(
    `${mark} ${result.id} ${styleText('dim', `${(result.durationMs / 1000).toFixed(1)}s`)}${chart}${missing}`,
  );
  return result;
});
await closePool();

const summary = summarize(results, Date.now() - started);
await mkdir('evals/results', { recursive: true });
const reportPath = `evals/results/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
await writeFile(reportPath, JSON.stringify({ model: MODEL, summary, results }, null, 2));

console.log(
  `\n${styleText('bold', `${summary.passed}/${summary.total} passed (${summary.passRate}%)`)}` +
    ` · charts ${summary.chartsOk}/${summary.chartsExpected}` +
    ` · median ${summary.medianSeconds}s · ${summary.toolErrors} tool errors self-corrected` +
    ` · $${summary.costUsd.toFixed(4)}\nreport: ${reportPath}`,
);
process.exit(summary.passed === summary.total ? 0 : 1);

async function evaluate(question: EvalQuestion): Promise<EvalResult> {
  const gold = await readOnlyQuery(question.gold_sql);
  const trace = await runAgent(question.question, { client, model: MODEL, session: newSession() });
  const toolSteps = trace.steps.filter((step) => step.type === 'tool');
  return {
    id: question.id,
    question: question.question,
    status: trace.status,
    // Only a final answer counts. A clarifying question or an error scores as a miss.
    grade:
      trace.status === 'answered' ? gradeAnswer(trace.answer ?? '', gold) : { pass: false, missing: [trace.status] },
    chartOk: question.expects_chart ? trace.charts.length > 0 : null,
    durationMs: trace.durationMs,
    toolCalls: toolSteps.length,
    toolErrors: toolSteps.filter((step) => !step.ok).length,
    usage: trace.usage,
    costUsd: costOf(trace.usage),
    answer: trace.answer,
  };
}

function costOf({ prompt_tokens, prompt_cache_hit_tokens, completion_tokens }: Usage): number {
  const missTokens = prompt_tokens - prompt_cache_hit_tokens;
  return (
    (prompt_cache_hit_tokens * PRICE_PER_MILLION.cacheHitInput +
      missTokens * PRICE_PER_MILLION.cacheMissInput +
      completion_tokens * PRICE_PER_MILLION.output) /
    1_000_000
  );
}

function summarize(results: EvalResult[], wallMs: number) {
  const passed = results.filter((r) => r.grade.pass).length;
  const charted = results.filter((r) => r.chartOk !== null);
  const seconds = results.map((r) => r.durationMs / 1000).sort((a, b) => a - b);
  return {
    total: results.length,
    passed,
    passRate: Math.round((passed / results.length) * 100),
    chartsExpected: charted.length,
    chartsOk: charted.filter((r) => r.chartOk).length,
    medianSeconds: Number(seconds[Math.floor(seconds.length / 2)].toFixed(1)),
    toolErrors: results.reduce((sum, r) => sum + r.toolErrors, 0),
    costUsd: Number(results.reduce((sum, r) => sum + r.costUsd, 0).toFixed(4)),
    wallSeconds: Math.round(wallMs / 1000),
  };
}

/** Runs `fn` over `items` with at most `limit` in flight, keeping input order in the output. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
