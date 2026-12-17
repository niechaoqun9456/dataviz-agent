'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Chart } from './chart.tsx';
import { Trace } from './trace.tsx';
import { useChat, type Turn } from './use-chat.ts';

const EXAMPLES = [
  'Which 5 genres earned the most revenue in Chinook?',
  'How did monthly rental revenue in the DVD store change in 2022?',
  'Compare Northwind sales by category for 1997 and 1998',
];

export default function Page() {
  const { turns, busy, ask, reset } = useChat();
  const [draft, setDraft] = useState('');
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || busy) return;
    setDraft('');
    ask(question);
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4">
      <header className="flex items-center justify-between py-5">
        <div>
          <h1 className="text-lg font-semibold">Dataviz Agent</h1>
          <p className="text-sm text-stone-500">Chinook · Pagila · Northwind on PostgreSQL</p>
        </div>
        {turns.length > 0 && (
          <button
            onClick={reset}
            disabled={busy}
            className="text-sm text-stone-500 hover:text-stone-900 disabled:opacity-40"
          >
            New chat
          </button>
        )}
      </header>

      <main className="flex-1 space-y-8 pb-8">
        {turns.length === 0 && <Examples onPick={ask} />}
        {turns.map((turn, index) => (
          <TurnView key={index} turn={turn} running={busy && index === turns.length - 1} />
        ))}
        <div ref={bottom} />
      </main>

      <form onSubmit={submit} className="sticky bottom-0 bg-stone-50 pt-2 pb-5">
        <div className="flex gap-2 rounded-xl border border-stone-300 bg-white p-2 shadow-sm focus-within:border-stone-500">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={turns.length ? 'Ask a follow-up, like "make it a line chart"' : 'Ask about the data…'}
            className="flex-1 bg-transparent px-2 outline-none"
            autoFocus
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="rounded-lg bg-stone-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-30"
          >
            Ask
          </button>
        </div>
      </form>
    </div>
  );
}

function Examples({ onPick }: { onPick: (question: string) => void }) {
  return (
    <div className="pt-16 text-center">
      <p className="mb-4 text-stone-500">Ask a question about three classic sample databases. Try:</p>
      <div className="flex flex-col items-center gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            onClick={() => onPick(example)}
            className="rounded-full border border-stone-300 bg-white px-4 py-1.5 text-sm hover:border-stone-500"
          >
            {example}
          </button>
        ))}
      </div>
    </div>
  );
}

function TurnView({ turn, running }: { turn: Turn; running: boolean }) {
  const { trace } = turn;
  return (
    <section className="space-y-3">
      <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-stone-900 px-4 py-2 text-white">{turn.question}</p>
      {turn.steps.length > 0 && <Trace steps={turn.steps} running={running} />}
      {trace?.charts.map((spec, index) => (
        <div key={index} className="rounded-lg border border-stone-200 bg-white p-3">
          <Chart spec={spec} />
        </div>
      ))}
      {trace?.status === 'needs_input' && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">{trace.answer}</p>
      )}
      {trace?.status === 'answered' && trace.answer && (
        <div className="prose prose-sm prose-stone max-w-none prose-pre:bg-stone-900 prose-code:before:content-none prose-code:after:content-none">
          <Markdown remarkPlugins={[remarkGfm]}>{trace.answer}</Markdown>
        </div>
      )}
      {(turn.error || trace?.status === 'error') && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{turn.error ?? trace?.error}</p>
      )}
      {trace?.status === 'step_limit' && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          The agent hit its step limit before answering.
        </p>
      )}
      {trace && <RunStats trace={trace} />}
    </section>
  );
}

function RunStats({ trace }: { trace: NonNullable<Turn['trace']> }) {
  const { prompt_tokens, completion_tokens } = trace.usage;
  return (
    <p className="text-xs text-stone-400">
      {(trace.durationMs / 1000).toFixed(1)}s · {prompt_tokens + completion_tokens} tokens · {trace.model}
    </p>
  );
}
