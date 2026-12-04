import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { runTool, toolDefinitions } from './tools.ts';

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
// DeepSeek adds reasoning_content, which the OpenAI types do not know about.
type AssistantMessage = OpenAI.Chat.Completions.ChatCompletionMessage & { reasoning_content?: string | null };

export type Usage = { prompt_tokens: number; completion_tokens: number; prompt_cache_hit_tokens: number };

export type TraceStep =
  | { type: 'model'; durationMs: number; usage: Usage; reasoning: string | null; content: string | null }
  | { type: 'tool'; name: string; args: string; durationMs: number; ok: boolean; output: string };

export type RunTrace = {
  id: string;
  question: string;
  model: string;
  startedAt: string;
  durationMs: number;
  status: 'answered' | 'step_limit' | 'error';
  answer: string | null;
  error?: string;
  usage: Usage;
  steps: TraceStep[];
};

const SYSTEM_PROMPT = `You are a data analyst agent connected to a PostgreSQL database.
Answer the user's question using only data you queried from that database.

How to work:
- Explore before querying: use list_tables, then describe_table on the tables you need, and sample_rows when value formats matter.
- Write PostgreSQL. Schema-qualify every table, such as chinook.invoice.
- Aggregate in SQL. Fetch only the rows that answer the question.
- If a query fails, read the error, fix the query, and try again.
- If the question is ambiguous, pick the most reasonable reading and state that assumption in your answer.
- If the data cannot answer the question, say so instead of guessing.

Final answer: a short direct answer with the key numbers, the assumptions you made, and the final SQL in a sql code block.
Never state a number that did not come from a query result.`;

export type AgentOptions = {
  client: OpenAI;
  model: string;
  maxSteps?: number;
  onStep?: (step: TraceStep) => void;
};

export async function runAgent(question: string, options: AgentOptions): Promise<RunTrace> {
  const { client, model, maxSteps = 20, onStep } = options;
  const started = Date.now();
  const trace: RunTrace = {
    id: `${new Date(started).toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
    question,
    model,
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    status: 'step_limit',
    answer: null,
    usage: { prompt_tokens: 0, completion_tokens: 0, prompt_cache_hit_tokens: 0 },
    steps: [],
  };
  const record = (step: TraceStep) => {
    trace.steps.push(step);
    onStep?.(step);
  };

  const messages: Message[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: question },
  ];

  try {
    for (let step = 0; step < maxSteps; step++) {
      const callStarted = Date.now();
      const response = await client.chat.completions.create({ model, messages, tools: toolDefinitions });
      const message = response.choices[0].message as AssistantMessage;
      const usage = {
        prompt_tokens: response.usage?.prompt_tokens ?? 0,
        completion_tokens: response.usage?.completion_tokens ?? 0,
        prompt_cache_hit_tokens: (response.usage as { prompt_cache_hit_tokens?: number } | undefined)?.prompt_cache_hit_tokens ?? 0,
      };
      for (const key of Object.keys(usage) as (keyof Usage)[]) trace.usage[key] += usage[key];
      record({
        type: 'model',
        durationMs: Date.now() - callStarted,
        usage,
        reasoning: message.reasoning_content ?? null,
        content: message.content,
      });

      // In thinking mode with tools, DeepSeek requires every earlier reasoning_content
      // to be sent back, so keep the assistant message whole.
      messages.push(message as Message);

      const toolCalls = (message.tool_calls ?? []).filter((call) => call.type === 'function');
      if (toolCalls.length === 0) {
        trace.status = 'answered';
        trace.answer = message.content ?? '';
        break;
      }

      for (const call of toolCalls) {
        const toolStarted = Date.now();
        const result = await runTool(call.function.name, call.function.arguments);
        record({
          type: 'tool',
          name: call.function.name,
          args: call.function.arguments,
          durationMs: Date.now() - toolStarted,
          ...result,
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: result.output });
      }
    }
  } catch (error) {
    trace.status = 'error';
    trace.error = (error as Error).message;
  }

  trace.durationMs = Date.now() - started;
  return trace;
}
