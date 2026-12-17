/**
 * Turns a model-written Vega-Lite spec into a chart of real query results.
 * The model never writes data values: it names a query_id, and the rows of
 * that query are injected here. Specs are checked in three steps (JSON
 * Schema, field names, compilation) so mistakes come back as fixable errors
 * instead of blank or misleading charts.
 */
import { Ajv, type ValidateFunction } from 'ajv';
import { compile, type TopLevelSpec } from 'vega-lite';
import { logger, Warn } from 'vega-util';
import schema from 'vega-lite/vega-lite-schema.json' with { type: 'json' };
import type { QueryResult } from './db.ts';

export type ChartSpec = TopLevelSpec;
export type ChartCheck = { ok: true; spec: ChartSpec; warnings: string[] } | { ok: false; error: string };

const SCHEMA_URL = 'https://vega.github.io/schema/vega-lite/v6.json';
const MAX_SCHEMA_ERRORS = 4;

/** Builds the chart for `query` from the model's `spec`, or explains what to fix. */
export function buildChart(spec: unknown, query: QueryResult): ChartCheck {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { ok: false, error: 'spec must be a Vega-Lite JSON object.' };
  }
  if ('data' in spec || 'datasets' in spec) {
    return { ok: false, error: 'Remove "data" from the spec. The rows of query_id are added automatically.' };
  }

  // Round-trip through JSON so Date objects from pg become ISO strings, as the browser will see them.
  const values = JSON.parse(JSON.stringify(query.rows));
  const full = { $schema: SCHEMA_URL, ...spec, data: { values } };

  const validate = schemaValidator();
  if (!validate(full)) return { ok: false, error: `Invalid Vega-Lite spec: ${describeSchemaErrors(validate)}` };

  const unknownFields = findUnknownFields(full, query.columns);
  if (unknownFields.length > 0) {
    return {
      ok: false,
      error: `Unknown field(s) ${unknownFields.join(', ')}. The query's columns are: ${query.columns.join(', ')}.`,
    };
  }

  // Compiling catches what the schema allows but Vega-Lite cannot build; its warnings flag dropped encodings.
  const warnings: string[] = [];
  const collectWarnings = logger(Warn, 'warn', (_method, _level, message) => warnings.push(message.join(' ')));
  try {
    compile(full as ChartSpec, { logger: collectWarnings });
  } catch (error) {
    return { ok: false, error: `Vega-Lite could not compile the spec: ${(error as Error).message}` };
  }
  return { ok: true, spec: full as ChartSpec, warnings };
}

// Compiling the Vega-Lite schema takes over a second, so do it once, on first use.
let cachedValidator: ValidateFunction | undefined;
function schemaValidator(): ValidateFunction {
  return (cachedValidator ??= new Ajv({ strict: false, allowUnionTypes: true, logger: false }).compile(schema));
}

/**
 * The schema is a large union, so Ajv reports every branch that failed. The
 * first errors are usually the real problem; later ones are other branches.
 */
function describeSchemaErrors(validate: ValidateFunction): string {
  const lines = (validate.errors ?? []).map((error) => {
    const path = error.instancePath || '(top level)';
    const detail = 'additionalProperty' in error.params ? ` "${error.params.additionalProperty}"` : '';
    return `${path} ${error.message}${detail}`;
  });
  return [...new Set(lines)].slice(0, MAX_SCHEMA_ERRORS).join('; ');
}

/**
 * Every `field` the spec references must be a query column or a name a
 * transform creates with `as`, otherwise Vega-Lite silently draws nothing.
 */
function findUnknownFields(spec: object, columns: string[]): string[] {
  const known = new Set(columns);
  const referenced = new Set<string>();

  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'data') continue;
      if (key === 'field' && typeof value === 'string') referenced.add(value);
      else if (key === 'as') [value].flat().forEach((name) => typeof name === 'string' && known.add(name));
      else if (key === 'fold') ['key', 'value'].forEach((name) => known.add(name)); // fold's default output names
      visit(value);
    }
  };
  visit(spec);

  return [...referenced].filter((field) => !known.has(field));
}

/**
 * Renders a built chart to PNG on the server, so the model can look at what
 * the user will see. 2x zoom keeps axis labels readable for the vision model.
 */
export async function renderChartPng(spec: ChartSpec): Promise<Buffer> {
  const { parse, View } = await import('vega');
  const { Resvg } = await import('@resvg/resvg-js');
  const view = new View(parse(compile(spec).spec), { renderer: 'none' });
  try {
    const svg = await view.toSVG();
    const resvg = new Resvg(svg, {
      background: 'white',
      fitTo: { mode: 'zoom', value: 2 },
      font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' },
    });
    return resvg.render().asPng();
  } finally {
    view.finalize();
  }
}
