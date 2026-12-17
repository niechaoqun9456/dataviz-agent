/**
 * `pnpm ask "<question>"`: runs the agent once, prints each step as it
 * happens, then prints the answer and saves the full trace to runs/<id>.json.
 */
import { styleText } from 'node:util';
import { runAgent, type RunTrace, type TraceStep } from './agent.ts';
import { closePool } from './db.ts';
import { createClient, MODEL } from './llm.ts';
import { newSession } from './session.ts';
import { saveTrace } from './traces.ts';

const question = process.argv.slice(2).join(' ').trim();
if (!question) {
  console.error('Usage: pnpm ask "Which 5 genres earned the most revenue in Chinook?"');
  process.exit(2);
}
if (!process.env.DEEPSEEK_API_KEY) {
  console.error('DEEPSEEK_API_KEY is not set. Copy .env.example to .env and add your key.');
  process.exit(2);
}

const trace = await runAgent(question, {
  client: createClient(),
  model: MODEL,
  session: newSession(),
  onStep: printStep,
});
await closePool();
const tracePath = await saveTrace(trace);

console.log();
if (trace.status === 'answered') console.log(trace.answer);
else if (trace.status === 'needs_input') console.log(styleText('yellow', `The agent asks: ${trace.answer}`));
else if (trace.status === 'error') console.log(styleText('red', `Run failed: ${trace.error}`));
else console.log(styleText('red', 'Stopped: step limit reached.'));
if (trace.charts.length > 0) {
  console.log(
    styleText('dim', `\n${trace.charts.length} chart(s) saved in the trace. Open the web UI (pnpm dev) to see them.`),
  );
}
console.log(styleText('dim', `\n${summarize(trace)}\ntrace: ${tracePath}`));

process.exit(trace.status === 'answered' || trace.status === 'needs_input' ? 0 : 1);

function printStep(step: TraceStep): void {
  if (step.type === 'model') {
    const tokens = `${step.usage.prompt_tokens} in / ${step.usage.completion_tokens} out`;
    console.log(styleText('dim', `· model ${step.durationMs}ms, ${tokens}`));
    if (step.reasoning) console.log(styleText(['dim', 'italic'], `  ${oneLine(step.reasoning)}`));
    return;
  }
  const label = step.ok ? styleText('cyan', `→ ${step.name}`) : styleText('red', `✗ ${step.name}`);
  console.log(`${label} ${oneLine(step.args, 200)} ${styleText('dim', `(${step.durationMs}ms)`)}`);
  if (!step.ok) console.log(styleText('red', `  ${oneLine(step.output)}`));
}

function summarize(trace: RunTrace): string {
  const { prompt_tokens, completion_tokens, prompt_cache_hit_tokens } = trace.usage;
  const seconds = (trace.durationMs / 1000).toFixed(1);
  return (
    `${trace.status} in ${seconds}s, ${trace.steps.length} steps, ` +
    `${prompt_tokens} prompt tokens (${prompt_cache_hit_tokens} cached), ${completion_tokens} completion tokens`
  );
}

function oneLine(text: string, maxChars = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}
