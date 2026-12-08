/**
 * A conversation with the agent. It outlives a single question so follow-ups
 * ("make it a line chart") can see earlier messages and reuse earlier queries.
 */
import type OpenAI from 'openai';
import type { QueryResult } from './db.ts';
import { SYSTEM_PROMPT } from './prompt.ts';

export type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export type Session = {
  /** The full chat history sent to the model on every call, starting with the system prompt. */
  messages: Message[];
  /** Results of every run_sql call, by query_id, so render_chart can chart real rows. */
  queries: Map<string, QueryResult>;
};

export function newSession(): Session {
  return { messages: [{ role: 'system', content: SYSTEM_PROMPT }], queries: new Map() };
}
