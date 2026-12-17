/**
 * Grades an agent answer against the rows of a gold query. A question passes
 * when every gold value appears in the answer's prose: each label, and each
 * number in some common rounding. Grading the answer, not the SQL, lets the
 * agent take any correct path to the result.
 *
 * Known limit: it checks that the values appear, not what they are attached
 * to, so an answer that mentions the right count in passing still passes.
 */
import type { QueryResult } from './db.ts';

export type Grade = { pass: boolean; missing: string[] };

export function gradeAnswer(answer: string, gold: QueryResult): Grade {
  // SQL in the answer is full of numbers (LIMIT 10, 600000 ms) that would match by accident.
  const prose = answer.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  const text = normalizeText(prose);
  const numbers = extractNumbers(prose);
  const missing: string[] = [];

  for (const row of gold.rows) {
    for (const value of Object.values(row)) {
      if (value === null || value === undefined) continue;
      const found = typeof value === 'number' ? hasNumber(numbers, value) : text.includes(normalizeText(String(value)));
      if (!found) missing.push(String(value));
    }
  }
  return { pass: missing.length === 0, missing };
}

/**
 * Accepts the value exactly or rounded to 0, 1, or 2 decimals, so "$826.65", "826.7", and "827" all match 826.65.
 * Whole numbers must match exactly: a count of 260 is not "260.4".
 */
function hasNumber(numbers: number[], expected: number): boolean {
  if (Number.isInteger(expected)) return numbers.includes(expected);
  const roundings = [0, 1, 2].map((decimals) => Number(expected.toFixed(decimals)));
  return numbers.some((found) => found === expected || roundings.includes(found));
}

/** Every number in the text, with thousands separators and currency signs removed: "$1,234.5" -> 1234.5. */
function extractNumbers(text: string): number[] {
  const matches = text.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/-?\d+(\.\d+)?/g) ?? [];
  return matches.map(Number);
}

/** Case-insensitive, with accents stripped and whitespace collapsed, so "Côte de Blaye" matches "cote de blaye". */
function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}
