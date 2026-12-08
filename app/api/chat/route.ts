/**
 * POST /api/chat { sessionId, question }: runs the agent on one question and
 * streams its progress as newline-delimited JSON (one ChatEvent per line).
 * Sessions live in server memory, so a restart starts every chat over.
 */
import { runAgent, type RunTrace, type TraceStep } from '../../../src/agent.ts';
import { createClient, MODEL } from '../../../src/llm.ts';
import { newSession, type Session } from '../../../src/session.ts';
import { saveTrace } from '../../../src/traces.ts';

export const maxDuration = 120;

export type ChatEvent = { type: 'step'; step: TraceStep } | { type: 'done'; trace: RunTrace };

// Next.js dev reloads this module on every edit; keep sessions on globalThis so chats survive it.
const store = globalThis as { agentSessions?: Map<string, Session>; busySessions?: Set<string> };
const sessions = (store.agentSessions ??= new Map());
const busySessions = (store.busySessions ??= new Set());

export async function POST(request: Request) {
  const { sessionId, question } = await request.json();
  if (typeof sessionId !== 'string' || typeof question !== 'string' || question.trim() === '') {
    return Response.json({ error: 'Send a sessionId and a non-empty question.' }, { status: 400 });
  }
  // Two runs appending to one history at once would interleave their messages.
  if (busySessions.has(sessionId)) {
    return Response.json({ error: 'This chat is still answering the previous question.' }, { status: 409 });
  }

  let client;
  try {
    client = createClient();
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 500 });
  }

  const session = sessions.get(sessionId) ?? newSession();
  sessions.set(sessionId, session);
  busySessions.add(sessionId);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          // The browser went away. Let the run finish so the session history stays consistent.
        }
      };
      try {
        const trace = await runAgent(question.trim(), {
          client,
          model: MODEL,
          session,
          onStep: (step) => send({ type: 'step', step }),
        });
        await saveTrace(trace);
        send({ type: 'done', trace });
      } finally {
        busySessions.delete(sessionId);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}
