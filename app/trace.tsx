'use client';
/**
 * The agent's work for one question, step by step: what it was thinking,
 * which tools it called with which arguments, and what came back.
 */
import type { TraceStep } from '../src/agent.ts';

export function Trace({ steps, running }: { steps: TraceStep[]; running: boolean }) {
  const toolCalls = steps.filter((step) => step.type === 'tool');
  const failures = toolCalls.filter((step) => !step.ok).length;

  return (
    <details className="group rounded-lg border border-stone-200 bg-white text-sm" open={running || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-stone-600 select-none">
        <span className="text-stone-400 transition group-open:rotate-90">▸</span>
        {running ? <span className="animate-pulse">Working…</span> : <span>Agent trace</span>}
        <span className="text-stone-400">
          {toolCalls.length} tool {toolCalls.length === 1 ? 'call' : 'calls'}
          {failures > 0 && `, ${failures} corrected`}
        </span>
      </summary>
      <ol className="space-y-1 border-t border-stone-100 px-3 py-2">
        {steps.map((step, index) => (
          <li key={index}>{step.type === 'model' ? <ModelStep step={step} /> : <ToolStep step={step} />}</li>
        ))}
      </ol>
    </details>
  );
}

function ModelStep({ step }: { step: Extract<TraceStep, { type: 'model' }> }) {
  if (!step.reasoning) return null;
  return <p className="line-clamp-3 text-stone-500 italic">{step.reasoning}</p>;
}

function ToolStep({ step }: { step: Extract<TraceStep, { type: 'tool' }> }) {
  const sql = step.name === 'run_sql' ? parseArgs(step.args).sql : undefined;
  return (
    <details className="rounded-md hover:bg-stone-50">
      <summary className="flex cursor-pointer list-none items-baseline gap-2 py-0.5 font-mono text-xs">
        <span className={step.ok ? 'text-teal-700' : 'text-red-600'}>{step.ok ? '→' : '✗'}</span>
        <span className="font-semibold text-stone-800">{step.name}</span>
        <span className="truncate text-stone-500">{summarizeArgs(step)}</span>
        <span className="ml-auto shrink-0 text-stone-400">{step.durationMs}ms</span>
      </summary>
      <div className="space-y-2 py-2 pl-5">
        {typeof sql === 'string' && (
          <pre className="overflow-x-auto rounded bg-stone-900 p-2 text-xs text-stone-100">{sql}</pre>
        )}
        <pre
          className={`max-h-48 overflow-auto rounded p-2 text-xs whitespace-pre-wrap ${
            step.ok ? 'bg-stone-100 text-stone-700' : 'bg-red-50 text-red-700'
          }`}
        >
          {step.chart
            ? 'Chart shown to the user and sent back to the model as an image for review.'
            : prettyJson(step.output)}
        </pre>
      </div>
    </details>
  );
}

function summarizeArgs(step: Extract<TraceStep, { type: 'tool' }>): string {
  const args = parseArgs(step.args);
  if (step.name === 'run_sql' && typeof args.sql === 'string') return args.sql.replace(/\s+/g, ' ');
  if (step.name === 'ask_user' && typeof args.question === 'string') return args.question;
  if (step.name === 'render_chart') return `${args.query_id} · ${(args.spec as { title?: string })?.title ?? 'chart'}`;
  return Object.values(args).join('.');
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
