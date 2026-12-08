/** Saves each run's trace as runs/<id>.json, for debugging now and evals later. */
import { mkdir, writeFile } from 'node:fs/promises';
import type { RunTrace } from './agent.ts';

export async function saveTrace(trace: RunTrace): Promise<string> {
  await mkdir('runs', { recursive: true });
  const path = `runs/${trace.id}.json`;
  await writeFile(path, JSON.stringify(trace, null, 2));
  return path;
}
