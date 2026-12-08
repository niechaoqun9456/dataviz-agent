import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChart } from './chart.ts';

const query = {
  columns: ['genre', 'revenue'],
  rows: [
    { genre: 'Rock', revenue: 826.65 },
    { genre: 'Latin', revenue: 382.14 },
  ],
};

const barSpec = {
  mark: 'bar',
  encoding: {
    x: { field: 'genre', type: 'nominal', sort: '-y' },
    y: { field: 'revenue', type: 'quantitative' },
  },
};

test('injects the query rows as the chart data', () => {
  const result = buildChart(barSpec, query);
  assert.equal(result.ok, true);
  assert.deepEqual((result as { spec: { data: unknown } }).spec.data, { values: query.rows });
});

test('rejects data written by the model, so charts only show queried rows', () => {
  const result = buildChart({ ...barSpec, data: { values: [{ genre: 'Rock', revenue: 9999 }] } }, query);
  assert.equal(result.ok, false);
});

test('names the unknown field and lists the real columns', () => {
  const spec = { ...barSpec, encoding: { ...barSpec.encoding, y: { field: 'total', type: 'quantitative' } } };
  const result = buildChart(spec, query);
  assert.equal(result.ok, false);
  assert.match((result as { error: string }).error, /total.*genre, revenue/);
});

test('accepts fields created by transforms', () => {
  const spec = {
    transform: [{ calculate: 'datum.revenue / 100', as: 'revenue_hundreds' }],
    mark: 'bar',
    encoding: { x: { field: 'genre', type: 'nominal' }, y: { field: 'revenue_hundreds', type: 'quantitative' } },
  };
  assert.equal(buildChart(spec, query).ok, true);
});

test('rejects specs Vega-Lite would silently mis-draw', () => {
  const mistakes = [
    { ...barSpec, encoding: undefined, encodings: barSpec.encoding }, // misspelled key, compiles to an empty chart
    { ...barSpec, encoding: { ...barSpec.encoding, colour: { field: 'genre' } } }, // channel dropped with a warning
    { ...barSpec, mark: 'bars' },
    { mark: 'bar', encoding: { x: { field: 'genre', type: 'category' } } },
  ];
  for (const spec of mistakes) assert.equal(buildChart(spec, query).ok, false, JSON.stringify(spec));
});
