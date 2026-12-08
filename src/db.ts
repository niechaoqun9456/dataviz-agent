/**
 * Database access. The agent connects as the agent_ro role (see
 * db/init/20-readonly-role.sql), and every query runs in its own read-only
 * transaction with a timeout.
 */
import pg from 'pg';

/** Most rows run_sql returns to the model; more rows rarely help and cost tokens. */
export const MAX_ROWS = 200;
const STATEMENT_TIMEOUT_MS = 5_000;

// pg returns bigint and numeric as strings to avoid precision loss. Charts and the model
// need numbers, and sample data never exceeds double precision, so parse them.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
// Keep DATE as 'YYYY-MM-DD'. The default parses it into a Date at local midnight,
// which shifts the day once serialized as UTC.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

// Next.js dev reloads modules on every edit; reuse one pool instead of leaking connections.
const globalForPool = globalThis as { agentPool?: pg.Pool };
const pool = (globalForPool.agentPool ??= new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://agent_ro:agent_ro@localhost:5432/demo',
  max: 4,
}));

export type QueryResult = { columns: string[]; rows: Record<string, unknown>[] };

/**
 * Runs one query in a read-only transaction that always rolls back, so not even
 * a session setting changed by the query (such as set_config) outlives it.
 */
export async function readOnlyQuery(sql: string, params: unknown[] = []): Promise<QueryResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const result = await client.query(sql, params);
    return { columns: result.fields.map((field) => field.name), rows: result.rows };
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

/**
 * Runs one SELECT statement, as returned by checkReadOnlySql (no trailing
 * semicolon), and returns at most MAX_ROWS rows.
 */
export async function runCappedQuery(statement: string): Promise<QueryResult & { truncated: boolean }> {
  // Wrapping keeps the statement's own ORDER BY and LIMIT. The newlines end any trailing -- comment.
  // Fetching one extra row tells us whether the result was cut off.
  const result = await readOnlyQuery(`SELECT * FROM (\n${statement}\n) AS agent_query LIMIT ${MAX_ROWS + 1}`);
  return {
    ...result,
    rows: result.rows.slice(0, MAX_ROWS),
    truncated: result.rows.length > MAX_ROWS,
  };
}

export function quoteIdent(name: string): string {
  return pg.escapeIdentifier(name);
}

export async function closePool(): Promise<void> {
  await pool.end();
}
