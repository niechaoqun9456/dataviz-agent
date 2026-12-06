/**
 * The first safety layer for model-written SQL: Postgres's own parser must see
 * exactly one plain SELECT. The read-only role and read-only transaction in
 * db.ts still stop anything this check misses.
 */
import { parse } from 'libpg-query';

export type SqlCheck = { ok: true; statement: string } | { ok: false; error: string };

/** Parse-tree keys that mean a SELECT can write or lock: data-modifying CTEs, SELECT INTO, FOR UPDATE. */
const FORBIDDEN_NODES = new Set(['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt', 'intoClause', 'lockingClause']);

/**
 * Checks that `sql` is one read-only SELECT. On success, returns the statement
 * without its trailing semicolon and comments, so callers can wrap it.
 * Error messages are written for the model to read and act on.
 */
export async function checkReadOnlySql(sql: string): Promise<SqlCheck> {
  let tree: Awaited<ReturnType<typeof parse>>;
  try {
    tree = await parse(sql);
  } catch (error) {
    return { ok: false, error: `SQL syntax error: ${(error as Error).message}` };
  }

  const statements = tree.stmts ?? [];
  if (statements.length !== 1) {
    return { ok: false, error: `Expected exactly one statement, got ${statements.length}.` };
  }

  const [{ stmt, stmt_location = 0, stmt_len = 0 }] = statements;
  const [kind] = Object.keys(stmt ?? {});
  if (kind !== 'SelectStmt') {
    return { ok: false, error: `Only SELECT queries are allowed, got ${kind}.` };
  }

  const forbidden = findForbiddenNode(stmt);
  if (forbidden) {
    return { ok: false, error: `Only read-only queries are allowed; found ${forbidden}.` };
  }

  // The parser reports UTF-8 byte offsets, and a length of 0 means "to the end of the input".
  const bytes = Buffer.from(sql, 'utf8');
  const end = stmt_len === 0 ? bytes.length : stmt_location + stmt_len;
  return { ok: true, statement: bytes.subarray(stmt_location, end).toString('utf8').trim() };
}

/** Searches the whole parse tree, so a write nested anywhere inside the SELECT is found. */
function findForbiddenNode(node: unknown): string | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findForbiddenNode(child);
      if (found) return found;
    }
  } else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) {
      if (FORBIDDEN_NODES.has(key)) return key;
      const found = findForbiddenNode(child);
      if (found) return found;
    }
  }
  return undefined;
}
