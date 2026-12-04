import type OpenAI from 'openai';
import { MAX_ROWS, quoteIdent, readOnlyQuery, runCappedQuery } from './db.ts';
import { checkReadOnlySql } from './sql-guard.ts';

type ToolDefinition = OpenAI.Chat.Completions.ChatCompletionFunctionTool;
type Tool = { definition: ToolDefinition; run: (args: Record<string, unknown>) => Promise<unknown> };

/** Errors a tool reports back to the model so it can correct itself. */
export class ToolInputError extends Error {}

function tool(
  name: string,
  description: string,
  properties: Record<string, object>,
  run: Tool['run'],
): [string, Tool] {
  const definition: ToolDefinition = {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    },
  };
  return [name, { definition, run }];
}

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value.trim() === '') throw new ToolInputError(`"${name}" must be a non-empty string.`);
  return value;
}

// Long text cells (descriptions, full-text vectors) waste context and never help a chart.
function compactRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'string' && value.length > 120 ? `${value.slice(0, 120)}…` : value,
      ]),
    ),
  );
}

const LIST_TABLES_SQL = `
  SELECT n.nspname AS schema, c.relname AS name,
         CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind,
         GREATEST(c.reltuples, 0)::bigint AS approx_rows
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm')
    AND NOT c.relispartition
    AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND n.nspname NOT LIKE 'pg_toast%'
    AND has_table_privilege(c.oid, 'SELECT')
  ORDER BY 1, 3, 2`;

const tools = new Map<string, Tool>([
  tool(
    'list_tables',
    'List every schema and the tables and views in it, with approximate row counts. Call this first to find where the data lives.',
    {},
    async () => {
      const { rows } = await readOnlyQuery(LIST_TABLES_SQL);
      const schemas: Record<string, string[]> = {};
      for (const row of rows) {
        const label = row.kind === 'view' ? `${row.name} (view)` : `${row.name} (~${row.approx_rows} rows)`;
        (schemas[row.schema as string] ??= []).push(label);
      }
      return schemas;
    },
  ),

  tool(
    'describe_table',
    'Show the columns, types, primary key, and foreign keys of one table or view.',
    { schema: { type: 'string' }, table: { type: 'string' } },
    async (args) => {
      const schema = stringArg(args, 'schema');
      const table = stringArg(args, 'table');
      const columns = await readOnlyQuery(
        `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
         FROM pg_attribute a
         WHERE a.attrelid = to_regclass(format('%I.%I', $1::text, $2::text))
           AND a.attnum > 0 AND NOT a.attisdropped
         ORDER BY a.attnum`,
        [schema, table],
      );
      if (columns.rows.length === 0) throw new ToolInputError(`No table or view named ${schema}.${table}. Use list_tables.`);
      const constraints = await readOnlyQuery(
        `SELECT contype, pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
         WHERE conrelid = to_regclass(format('%I.%I', $1::text, $2::text)) AND contype IN ('p', 'f')`,
        [schema, table],
      );
      return {
        columns: columns.rows,
        primary_key: constraints.rows.find((c) => c.contype === 'p')?.definition ?? null,
        foreign_keys: constraints.rows.filter((c) => c.contype === 'f').map((c) => c.definition),
      };
    },
  ),

  tool(
    'sample_rows',
    'Return up to 5 rows from a table to see what its values look like (formats, codes, date ranges).',
    { schema: { type: 'string' }, table: { type: 'string' } },
    async (args) => {
      const target = `${quoteIdent(stringArg(args, 'schema'))}.${quoteIdent(stringArg(args, 'table'))}`;
      const { rows } = await readOnlyQuery(`SELECT * FROM ${target} LIMIT 5`);
      return compactRows(rows);
    },
  ),

  tool(
    'run_sql',
    `Run one read-only PostgreSQL SELECT and return its rows (at most ${MAX_ROWS}). Schema-qualify every table, such as chinook.invoice. Aggregate in SQL rather than fetching raw rows.`,
    { sql: { type: 'string' } },
    async (args) => {
      const check = await checkReadOnlySql(stringArg(args, 'sql'));
      if (!check.ok) throw new ToolInputError(check.error);
      const result = await runCappedQuery(check.statement);
      return {
        columns: result.columns,
        row_count: result.rows.length,
        truncated: result.truncated,
        rows: compactRows(result.rows),
      };
    },
  ),
]);

export const toolDefinitions: ToolDefinition[] = [...tools.values()].map((t) => t.definition);

/**
 * Runs a tool call from the model. Bad arguments and database errors come back
 * as an error string instead of throwing, so the model can read it and retry.
 */
export async function runTool(name: string, rawArgs: string): Promise<{ ok: boolean; output: string }> {
  const selected = tools.get(name);
  if (!selected) return { ok: false, output: `Error: unknown tool "${name}".` };
  try {
    const args = rawArgs.trim() === '' ? {} : JSON.parse(rawArgs);
    const result = await selected.run(args);
    return { ok: true, output: JSON.stringify(result) };
  } catch (error) {
    const message = error instanceof SyntaxError ? `arguments are not valid JSON (${error.message})` : (error as Error).message;
    return { ok: false, output: `Error: ${message}` };
  }
}
