'use client';
/**
 * Chat state for the page: sends a question to /api/chat and folds the
 * streamed events into the current turn as they arrive.
 */
import { useRef, useState } from 'react';
import type { RunTrace, TraceStep } from '../src/agent.ts';
import type { ChatEvent } from './api/chat/route.ts';

export type Turn = {
  question: string;
  steps: TraceStep[];
  /** Set when the run ends. */
  trace?: RunTrace;
  /** A request failure before the run started, such as a missing API key. */
  error?: string;
};

export function useChat() {
  const sessionId = useRef<string>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);

  const updateLastTurn = (update: (turn: Turn) => Turn) =>
    setTurns((previous) => [...previous.slice(0, -1), update(previous[previous.length - 1])]);

  async function ask(question: string) {
    sessionId.current ??= crypto.randomUUID();
    setBusy(true);
    setTurns((previous) => [...previous, { question, steps: [] }]);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionId.current, question }),
      });
      if (!response.ok || !response.body) {
        const { error } = await response.json().catch(() => ({ error: response.statusText }));
        throw new Error(error);
      }
      for await (const event of readEvents(response.body)) {
        if (event.type === 'step') updateLastTurn((turn) => ({ ...turn, steps: [...turn.steps, event.step] }));
        else updateLastTurn((turn) => ({ ...turn, trace: event.trace }));
      }
    } catch (error) {
      updateLastTurn((turn) => ({ ...turn, error: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    sessionId.current = null;
    setTurns([]);
  }

  return { turns, busy, ask, reset };
}

/** Splits the NDJSON response body into events. */
async function* readEvents(body: ReadableStream<BufferSource>): AsyncGenerator<ChatEvent> {
  let buffer = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
}
