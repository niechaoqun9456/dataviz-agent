import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReadOnlySql } from './sql-guard.ts';

test('accepts a single SELECT and returns it without the semicolon', async () => {
  const sql = `WITH t AS (SELECT 1 AS n) SELECT n FROM t ORDER BY n; -- trailing note`;
  assert.deepEqual(await checkReadOnlySql(sql), {
    ok: true,
    statement: 'WITH t AS (SELECT 1 AS n) SELECT n FROM t ORDER BY n',
  });
});

test('keeps non-ASCII text intact when slicing the statement', async () => {
  const sql = `SELECT 'Café Ñandú' AS name;`;
  assert.deepEqual(await checkReadOnlySql(sql), { ok: true, statement: `SELECT 'Café Ñandú' AS name` });
});

test('rejects anything that can write, lock, or run more than one statement', async () => {
  const rejected = [
    'DELETE FROM chinook.invoice',
    'SELECT 1; DROP TABLE chinook.invoice',
    'WITH gone AS (DELETE FROM chinook.invoice RETURNING *) SELECT count(*) FROM gone',
    'SELECT * INTO chinook.copy FROM chinook.invoice',
    'SELECT * FROM chinook.invoice FOR UPDATE',
    'SET statement_timeout = 0',
    'SELEC 1',
    '',
  ];
  for (const sql of rejected) {
    const result = await checkReadOnlySql(sql);
    assert.equal(result.ok, false, `should reject: ${sql}`);
  }
});
