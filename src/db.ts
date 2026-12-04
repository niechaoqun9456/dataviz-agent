import pg from 'pg';

export const MAX_ROWS = 200;
const STATEMENT_TIMEOUT_MS = 5_000;

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://agent_ro:agent_ro@localhost:5432/demo',
  max: 4,
});

export type QueryResult = { columns: string[]; rows: Record<string, unknown>[] };

/**
 * Runs one query in a read-only transaction that always rolls back, so even a
 * session-level set_config() inside the query cannot outlive it.
 */
export async function readOnlyQuery(sql: string, params: unknown[] = []): Promise<QueryResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const result = await client.query(sql, params);
    return { columns: result.fields.map((f) => f.name), rows: result.rows };
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

/** Runs one SELECT statement (as returned by sql-guard, without its semicolon) with a row cap. */
export async function runCappedQuery(statement: string): Promise<QueryResult & { truncated: boolean }> {
  // Wrapping keeps the model's own LIMIT and ORDER BY; the newline ends any trailing -- comment.
  const result = await readOnlyQuery(`SELECT * FROM (\n${statement}\n) AS agent_query LIMIT ${MAX_ROWS + 1}`);
  const truncated = result.rows.length > MAX_ROWS;
  return { ...result, rows: result.rows.slice(0, MAX_ROWS), truncated };
}

export function quoteIdent(name: string): string {
  return pg.escapeIdentifier(name);
}

export async function closePool(): Promise<void> {
  await pool.end();
}
