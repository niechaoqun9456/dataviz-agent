import OpenAI from 'openai';
import { mkdir, writeFile } from 'node:fs/promises';
import { styleText } from 'node:util';
import { runAgent, type TraceStep } from './agent.ts';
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

const client = new OpenAI({ apiKey: process.env.DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
const model = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash';

function oneLine(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function printStep(step: TraceStep): void {
  if (step.type === 'model') {
    const tokens = `${step.usage.prompt_tokens} in / ${step.usage.completion_tokens} out`;
    console.log(styleText('dim', `· model ${step.durationMs}ms, ${tokens}`));
    if (step.reasoning) console.log(styleText(['dim', 'italic'], `  ${oneLine(step.reasoning)}`));
  } else {
    const label = step.ok ? styleText('cyan', `→ ${step.name}`) : styleText('red', `✗ ${step.name}`);
    console.log(`${label} ${oneLine(step.args, 200)} ${styleText('dim', `(${step.durationMs}ms)`)}`);
    if (!step.ok) console.log(styleText('red', `  ${oneLine(step.output)}`));
  }
}

const trace = await runAgent(question, { client, model, onStep: printStep });
await closePool();

await mkdir('runs', { recursive: true });
const tracePath = `runs/${trace.id}.json`;
await writeFile(tracePath, JSON.stringify(trace, null, 2));

console.log();
if (trace.status === 'answered') console.log(trace.answer);
else console.log(styleText('red', trace.status === 'error' ? `Run failed: ${trace.error}` : 'Stopped: step limit reached.'));

const { prompt_tokens, completion_tokens, prompt_cache_hit_tokens } = trace.usage;
console.log(
  styleText(
    'dim',
    `\n${trace.status} in ${(trace.durationMs / 1000).toFixed(1)}s, ${trace.steps.length} steps, ` +
      `${prompt_tokens} prompt tokens (${prompt_cache_hit_tokens} cached), ${completion_tokens} completion tokens\n` +
      `trace: ${tracePath}`,
  ),
);
process.exit(trace.status === 'answered' ? 0 : 1);
