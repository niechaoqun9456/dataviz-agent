import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeAnswer } from './grade.ts';

const topGenres = {
  columns: ['genre', 'revenue'],
  rows: [
    { genre: 'Rock', revenue: 826.65 },
    { genre: 'Alternative & Punk', revenue: 241.56 },
  ],
};

test('passes when every label and number appears, in any formatting', () => {
  const answer = '| Rock | $826.65 |\n| Alternative &   Punk | 241.6 |';
  assert.deepEqual(gradeAnswer(answer, topGenres), { pass: true, missing: [] });
});

test('reports each missing or wrong value', () => {
  const answer = 'Rock earned $826.65 and Alternative & Punk earned $214.56.';
  assert.deepEqual(gradeAnswer(answer, topGenres), { pass: false, missing: ['241.56'] });
});

test('reads thousands separators and matches accents loosely', () => {
  const gold = { columns: ['product', 'sales'], rows: [{ product: 'Côte de Blaye', sales: 141396.74 }] };
  assert.equal(gradeAnswer('Cote de Blaye leads with $141,396.74 in sales.', gold).pass, true);
});

test('does not accept a number that only shares digits with the expected one', () => {
  const gold = { columns: ['tracks'], rows: [{ tracks: 260 }] };
  assert.equal(gradeAnswer('There are 2600 long tracks, or 26.0 percent.', gold).pass, false);
});

test('a rounding of the expected value passes, but a different value does not', () => {
  const gold = { columns: ['avg'], rows: [{ avg: 115.27 }] };
  assert.equal(gradeAnswer('About 115.3 minutes.', gold).pass, true);
  assert.equal(gradeAnswer('About 115.72 minutes.', gold).pass, false);
});

test('ignores numbers inside SQL, which match gold counts by accident', () => {
  const gold = { columns: ['products'], rows: [{ products: 10 }] };
  const answer = 'Côte de Blaye sold the most.\n\n```sql\nSELECT product_name FROM northwind.products LIMIT 10\n```';
  assert.equal(gradeAnswer(answer, gold).pass, false);
  assert.equal(gradeAnswer('There are `10` discontinued products, see `LIMIT 10`.', gold).pass, false);
  assert.equal(gradeAnswer('There are 10 discontinued products.', gold).pass, true);
});
