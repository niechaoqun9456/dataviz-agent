import { parse } from 'libpg-query';

export type SqlCheck = { ok: true; statement: string } | { ok: false; error: string };

/**
 * First line of defense for model-written SQL: Postgres's own parser must see
 * exactly one plain SELECT. The read-only role and read-only transaction in
 * db.ts still stop anything this misses. On success, returns the statement
 * text without its trailing semicolon so callers can wrap it.
 */
export async function checkReadOnlySql(sql: string): Promise<SqlCheck> {
  let tree: Awaited<ReturnType<typeof parse>>;
  try {
    tree = await parse(sql);
  } catch (error) {
    return { ok: false, error: `SQL syntax error: ${(error as Error).message}` };
  }

  const stmts = tree.stmts ?? [];
  if (stmts.length !== 1) return { ok: false, error: `Expected exactly one statement, got ${stmts.length}.` };

  const [{ stmt, stmt_location = 0, stmt_len = 0 }] = stmts;
  const [kind] = Object.keys(stmt ?? {});
  if (kind !== 'SelectStmt') return { ok: false, error: `Only SELECT queries are allowed, got ${kind}.` };

  const forbidden = findForbiddenNode(stmt);
  if (forbidden) return { ok: false, error: `Only read-only queries are allowed; found ${forbidden}.` };

  // Parser locations are UTF-8 byte offsets; a length of 0 means "to the end".
  const bytes = Buffer.from(sql, 'utf8');
  const end = stmt_len === 0 ? bytes.length : stmt_location + stmt_len;
  return { ok: true, statement: bytes.subarray(stmt_location, end).toString('utf8').trim() };
}

// Writes can hide inside a SELECT: data-modifying CTEs, SELECT INTO, FOR UPDATE.
const FORBIDDEN_KEYS = new Set(['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt', 'intoClause', 'lockingClause']);

function findForbiddenNode(node: unknown): string | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findForbiddenNode(item);
      if (found) return found;
    }
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (FORBIDDEN_KEYS.has(key)) return key;
      const found = findForbiddenNode(value);
      if (found) return found;
    }
  }
  return undefined;
}
