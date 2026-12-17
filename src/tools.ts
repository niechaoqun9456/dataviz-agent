/**
 * The tools the agent can call. A tool throws when its arguments or query are
 * wrong; runTool turns every failure into error text the model reads and fixes,
 * so one bad call never crashes the run.
 *
 * To add a tool: define a Tool object below and add it to `tools`.
 */
import type OpenAI from 'openai';
import { buildChart, renderChartPng, type ChartSpec } from './chart.ts';
import { MAX_ROWS, quoteIdent, readOnlyQuery, runCappedQuery } from './db.ts';
import type { Session } from './session.ts';
import { checkReadOnlySql } from './sql-guard.ts';

type ToolDefinition = OpenAI.Chat.Completions.ChatCompletionFunctionTool;
type ToolArgs = Record<string, unknown>;

type Tool = {
  name: string;
  description: string;
  /** JSON Schema of each argument; every argument is required. */
  args: Record<string, object>;
  /** Returns what the model sees, as JSON. */
  run: (args: ToolArgs, context: ToolContext) => Promise<unknown>;
};

type ToolContext = {
  session: Session;
  /** Shows a chart to the user. Only render_chart calls it. */
  showChart: (spec: ChartSpec, png: Buffer, replacesPrevious: boolean) => void;
  /** Ends the run with a question for the user. Only ask_user calls it. */
  askUser: (question: string) => void;
};

export type ToolResult = {
  ok: boolean;
  output: string;
  chart?: ChartSpec;
  /** For render_chart: whether this chart replaces the last one shown instead of adding to it. */
  replacesPrevious?: boolean;
  /** The rendered chart, sent to the model with the tool result so it can review what the user sees. */
  chartPng?: Buffer;
  /** Set by ask_user: the run should stop and wait for the user's answer. */
  question?: string;
};

const SAMPLE_ROW_COUNT = 5;
const MAX_CELL_CHARS = 120;

const listTables: Tool = {
  name: 'list_tables',
  description:
    'List every schema and the tables and views in it, with approximate row counts. Call this first to find where the data lives.',
  args: {},
  async run() {
    const { rows } = await readOnlyQuery(`
      SELECT n.nspname AS schema, c.relname AS name, c.relkind IN ('v', 'm') AS is_view,
             GREATEST(c.reltuples, 0)::bigint AS approx_rows
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm')   -- tables, partitioned tables, views, materialized views
        AND NOT c.relispartition                -- list a partitioned table once, not each partition
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
        AND has_table_privilege(c.oid, 'SELECT')
      ORDER BY schema, is_view, name`);

    const tablesBySchema: Record<string, string[]> = {};
    for (const row of rows) {
      const label = row.is_view ? `${row.name} (view)` : `${row.name} (~${row.approx_rows} rows)`;
      (tablesBySchema[row.schema as string] ??= []).push(label);
    }
    return tablesBySchema;
  },
};

const describeTable: Tool = {
  name: 'describe_table',
  description: 'Show the columns, types, primary key, and foreign keys of one table or view.',
  args: { schema: { type: 'string' }, table: { type: 'string' } },
  async run(args) {
    const schema = requireString(args, 'schema');
    const table = requireString(args, 'table');
    // to_regclass returns NULL for a missing table, so both queries then return no rows.
    const tableOid = `to_regclass(format('%I.%I', $1::text, $2::text))`;

    const columns = await readOnlyQuery(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS nullable
       FROM pg_attribute
       WHERE attrelid = ${tableOid} AND attnum > 0 AND NOT attisdropped
       ORDER BY attnum`,
      [schema, table],
    );
    if (columns.rows.length === 0) {
      throw new Error(`No table or view named ${schema}.${table}. Use list_tables.`);
    }

    const keys = await readOnlyQuery(
      `SELECT contype AS kind, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conrelid = ${tableOid} AND contype IN ('p', 'f')`,
      [schema, table],
    );
    return {
      columns: columns.rows,
      primary_key: keys.rows.find((key) => key.kind === 'p')?.definition ?? null,
      foreign_keys: keys.rows.filter((key) => key.kind === 'f').map((key) => key.definition),
    };
  },
};

const sampleRows: Tool = {
  name: 'sample_rows',
  description: `Return up to ${SAMPLE_ROW_COUNT} rows from a table to see what its values look like (formats, codes, date ranges).`,
  args: { schema: { type: 'string' }, table: { type: 'string' } },
  async run(args) {
    const table = `${quoteIdent(requireString(args, 'schema'))}.${quoteIdent(requireString(args, 'table'))}`;
    const { rows } = await readOnlyQuery(`SELECT * FROM ${table} LIMIT ${SAMPLE_ROW_COUNT}`);
    return truncateLongText(rows);
  },
};

const runSql: Tool = {
  name: 'run_sql',
  description:
    `Run one read-only PostgreSQL SELECT and return its rows (at most ${MAX_ROWS}) with a query_id for render_chart. ` +
    'Schema-qualify every table, such as chinook.invoice. Aggregate in SQL rather than fetching raw rows.',
  args: { sql: { type: 'string' } },
  async run(args, { session }) {
    const check = await checkReadOnlySql(requireString(args, 'sql'));
    if (!check.ok) throw new Error(check.error);

    const result = await runCappedQuery(check.statement);
    const queryId = `q${session.queries.size + 1}`;
    session.queries.set(queryId, result);
    return {
      query_id: queryId,
      columns: result.columns,
      row_count: result.rows.length,
      truncated: result.truncated,
      rows: truncateLongText(result.rows),
    };
  },
};

const renderChart: Tool = {
  name: 'render_chart',
  description:
    'Show the user a chart of one run_sql result. Pass its query_id and a Vega-Lite v6 spec without "data": ' +
    'the query rows are added automatically. Use the column names as fields. ' +
    'Shape the data in SQL first, so the spec only maps columns to marks.',
  args: {
    query_id: { type: 'string', description: 'The query_id returned by run_sql, such as q1.' },
    spec: {
      type: 'object',
      description:
        'Vega-Lite spec without "data", such as {"title": "...", "mark": "bar", "encoding": {"x": {...}, "y": {...}}}.',
    },
    replaces_previous: {
      type: 'boolean',
      description: 'true to replace the last chart you showed (a fix after review); false to show an additional chart.',
    },
  },
  async run(args, { session, showChart }) {
    const queryId = requireString(args, 'query_id');
    const query = session.queries.get(queryId);
    if (!query) throw new Error(`Unknown query_id "${queryId}". Use the query_id that run_sql returned.`);

    const chart = buildChart(args.spec, query);
    if (!chart.ok) throw new Error(chart.error);
    if (chart.warnings.length > 0) {
      throw new Error(`Vega-Lite would drop parts of this spec: ${chart.warnings.join('; ')}`);
    }
    showChart(chart.spec, await renderChartPng(chart.spec), args.replaces_previous === true);
    return {
      shown: true,
      rows_plotted: query.rows.length,
      review:
        'The image is the chart the user now sees. Check that it answers the question and is readable: ' +
        'right chart type, sorted where it helps, no overlapping or cut-off labels, clear title and axis titles. ' +
        'If not, call render_chart again with a fixed spec and replaces_previous: true.',
    };
  },
};

const askUser: Tool = {
  name: 'ask_user',
  description:
    'Ask the user one short clarifying question and stop until they answer. Use it only when the question has ' +
    'several reasonable readings that lead to clearly different answers, such as an undefined metric or time range. ' +
    'If one reading is clearly most likely, answer it and state the assumption instead.',
  args: {
    question: {
      type: 'string',
      description: 'The question, offering the likely readings, such as "Revenue by calendar year or fiscal year?"',
    },
  },
  async run(args, { askUser }) {
    askUser(requireString(args, 'question'));
    return { asked: true };
  },
};

const tools: Tool[] = [listTables, describeTable, sampleRows, runSql, renderChart, askUser];

/** The tool list in the format the chat completions API expects. */
export const toolDefinitions: ToolDefinition[] = tools.map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: {
      type: 'object',
      properties: tool.args,
      required: Object.keys(tool.args),
      additionalProperties: false,
    },
  },
}));

/** Runs one tool call from the model. Never throws: failures come back as `ok: false` with error text. */
export async function runTool(name: string, rawArgs: string, session: Session): Promise<ToolResult> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) return { ok: false, output: `Error: unknown tool "${name}".` };

  try {
    const args: ToolArgs = rawArgs.trim() === '' ? {} : JSON.parse(rawArgs);
    const result: ToolResult = { ok: true, output: '' };
    const output = await tool.run(args, {
      session,
      showChart: (spec, png, replacesPrevious) =>
        Object.assign(result, { chart: spec, chartPng: png, replacesPrevious }),
      askUser: (question) => (result.question = question),
    });
    result.output = JSON.stringify(output);
    return result;
  } catch (error) {
    const message =
      error instanceof SyntaxError ? `arguments are not valid JSON (${error.message})` : (error as Error).message;
    return { ok: false, output: `Error: ${message}` };
  }
}

function requireString(args: ToolArgs, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${name}" must be a non-empty string.`);
  }
  return value;
}

/** Long text cells (descriptions, full-text vectors) waste context and never help answer a question. */
function truncateLongText(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([column, value]) => [
        column,
        typeof value === 'string' && value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value,
      ]),
    ),
  );
}
