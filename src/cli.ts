/**
 * `pnpm ask "<question>"`: runs the agent once, prints each step as it
 * happens, then prints the answer and saves the full trace to runs/<id>.json.
 */
import OpenAI from 'openai';
import { mkdir, writeFile } from 'node:fs/promises';
import { styleText } from 'node:util';
import { runAgent, type RunTrace, type TraceStep } from './agent.ts';
import { closePool } from './db.ts';

const question = process.argv.slice(2).join(' ').trim();
if (!question) {
  console.error('Usage: pnpm ask "Which 5 genres earned the most revenue in Chinook?"');
  process.exit(2);
}
if (!process.env.DEEPSEEK_API_KEY) {
  console.error('DEEPSEEK_API_KEY is not set. Copy .env.example to .env and add your key.');
  process.exit(2);
}

// DeepSeek's API is OpenAI-compatible, so the OpenAI SDK works with a different base URL.
const client = new OpenAI({ apiKey: process.env.DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
const model = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash';

const trace = await runAgent(question, { client, model, onStep: printStep });
await closePool();
const tracePath = await saveTrace(trace);

console.log();
if (trace.status === 'answered') console.log(trace.answer);
else if (trace.status === 'error') console.log(styleText('red', `Run failed: ${trace.error}`));
else console.log(styleText('red', 'Stopped: step limit reached.'));
console.log(styleText('dim', `\n${summarize(trace)}\ntrace: ${tracePath}`));

process.exit(trace.status === 'answered' ? 0 : 1);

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

async function saveTrace(trace: RunTrace): Promise<string> {
  await mkdir('runs', { recursive: true });
  const path = `runs/${trace.id}.json`;
  await writeFile(path, JSON.stringify(trace, null, 2));
  return path;
}

function oneLine(text: string, maxChars = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}
