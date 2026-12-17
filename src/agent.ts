/**
 * The agent loop: send the conversation to the model, run every tool call it
 * makes, append the results, and repeat until the model answers without
 * calling a tool or the step limit is reached. Every model call and tool call
 * is recorded in a RunTrace. One run answers one question; pass the same
 * Session to the next run for follow-up questions.
 */
import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import type { ChartSpec } from './chart.ts';
import type { Message, Session } from './session.ts';
import { runTool, toolDefinitions } from './tools.ts';

type ToolMessage = OpenAI.Chat.Completions.ChatCompletionToolMessageParam;

// DeepSeek adds fields that the OpenAI SDK types do not declare.
type DeepSeekMessage = OpenAI.Chat.Completions.ChatCompletionMessage & { reasoning_content?: string | null };
type DeepSeekUsage = OpenAI.CompletionUsage & { prompt_cache_hit_tokens?: number };

export type Usage = { prompt_tokens: number; completion_tokens: number; prompt_cache_hit_tokens: number };

export type TraceStep =
  | { type: 'model'; durationMs: number; usage: Usage; reasoning: string | null; content: string | null }
  | {
      type: 'tool';
      name: string;
      args: string;
      durationMs: number;
      ok: boolean;
      output: string;
      chart?: ChartSpec;
      replacesPrevious?: boolean;
      /** For ask_user: the question shown to the user. */
      question?: string;
    };

export type RunTrace = {
  id: string;
  question: string;
  model: string;
  startedAt: string;
  durationMs: number;
  /** needs_input: the agent asked the user a clarifying question (in `answer`) and stopped. */
  status: 'answered' | 'needs_input' | 'step_limit' | 'error';
  answer: string | null;
  /** Charts shown during this run, in order. A chart rendered with replaces_previous takes the last one's place. */
  charts: ChartSpec[];
  error?: string;
  /** Totals across all model calls. */
  usage: Usage;
  steps: TraceStep[];
};

export type AgentOptions = {
  client: OpenAI;
  model: string;
  /** The conversation so far. runAgent appends this run's messages to it. */
  session: Session;
  /** Maximum number of model calls. Default 20. */
  maxSteps?: number;
  /** Called after each model call and tool call, for live output. */
  onStep?: (step: TraceStep) => void;
};

export async function runAgent(question: string, options: AgentOptions): Promise<RunTrace> {
  const { client, model, session, maxSteps = 20, onStep } = options;
  const { messages } = session;
  const trace = newTrace(question, model);
  const record = (step: TraceStep) => {
    trace.steps.push(step);
    onStep?.(step);
  };

  messages.push({ role: 'user', content: question });

  try {
    for (let step = 0; step < maxSteps; step++) {
      const { message, usage, durationMs } = await callModel(client, model, messages);
      addUsage(trace.usage, usage);
      record({
        type: 'model',
        durationMs,
        usage,
        reasoning: message.reasoning_content ?? null,
        content: message.content,
      });

      // In thinking mode with tools, DeepSeek rejects the request unless every earlier
      // reasoning_content is sent back, so keep the assistant message whole.
      messages.push(message as Message);

      const toolCalls = (message.tool_calls ?? []).filter((call) => call.type === 'function');
      if (toolCalls.length === 0) {
        trace.status = 'answered';
        trace.answer = message.content ?? '';
        break;
      }

      for (const call of toolCalls) {
        const { name, arguments: args } = call.function;
        const started = Date.now();
        const { chartPng, ...result } = await runTool(name, args, session);
        if (result.chart) {
          if (result.replacesPrevious) trace.charts.pop();
          trace.charts.push(result.chart);
        }
        if (result.question) {
          trace.status = 'needs_input';
          trace.answer = result.question;
        }
        // The PNG goes to the model only; traces stay small and keep the spec instead.
        record({ type: 'tool', name, args, durationMs: Date.now() - started, ...result });
        messages.push({ role: 'tool', tool_call_id: call.id, content: toolContent(result.output, chartPng) });
      }
      // Every tool call needs a result message before the next request, so stop only after the batch.
      if (trace.status === 'needs_input') break;
    }
  } catch (error) {
    // Tool failures never reach here (runTool returns them); this is an API or network failure.
    trace.status = 'error';
    trace.error = (error as Error).message;
  }

  trace.durationMs = Date.now() - Date.parse(trace.startedAt);
  return trace;
}

async function callModel(client: OpenAI, model: string, messages: Message[]) {
  const started = Date.now();
  const response = await client.chat.completions.create({ model, messages, tools: toolDefinitions });
  const usage = response.usage as DeepSeekUsage | undefined;
  return {
    message: response.choices[0].message as DeepSeekMessage,
    durationMs: Date.now() - started,
    usage: {
      prompt_tokens: usage?.prompt_tokens ?? 0,
      completion_tokens: usage?.completion_tokens ?? 0,
      prompt_cache_hit_tokens: usage?.prompt_cache_hit_tokens ?? 0,
    },
  };
}

/** A tool result as message content: plain text, or text plus the rendered chart for the model to review. */
function toolContent(output: string, chartPng: Buffer | undefined): ToolMessage['content'] {
  if (!chartPng) return output;
  // DeepSeek accepts images in tool messages, although the OpenAI SDK types only allow text there.
  const image = { type: 'image_url', image_url: { url: `data:image/png;base64,${chartPng.toString('base64')}` } };
  return [{ type: 'text', text: output }, image] as unknown as ToolMessage['content'];
}

function newTrace(question: string, model: string): RunTrace {
  const startedAt = new Date().toISOString();
  return {
    // Sortable by time and safe as a file name.
    id: `${startedAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
    question,
    model,
    startedAt,
    durationMs: 0,
    status: 'step_limit', // Overwritten unless the loop runs out of steps.
    answer: null,
    charts: [],
    usage: { prompt_tokens: 0, completion_tokens: 0, prompt_cache_hit_tokens: 0 },
    steps: [],
  };
}

function addUsage(total: Usage, usage: Usage): void {
  total.prompt_tokens += usage.prompt_tokens;
  total.completion_tokens += usage.completion_tokens;
  total.prompt_cache_hit_tokens += usage.prompt_cache_hit_tokens;
}
