import type { VectorColumnDef } from './types';

/**
 * Whether two vector columns hold the same values of the same type, whatever
 * their names. The entries of an undo history share one array, which tells
 * at once; one read back from a saved session is another, compared value by
 * value.
 */
export function sameVector(a: VectorColumnDef, b: VectorColumnDef): boolean {
  if (a.vectorType !== b.vectorType) return false;
  if (a.values === b.values) return true;
  if (a.values.length !== b.values.length) return false;
  for (let i = 0; i < a.values.length; i++) {
    // `!==` would find no array with a NaN in it equal to its copy.
    if (!Object.is(a.values[i], b.values[i])) return false;
  }
  return true;
}

/**
 * Where an `'integer'` vector holds its first fraction, as a number (`1.5`)
 * or a text (`'1.5'`), or -1. DuckDB rounds either to 2, without a word.
 */
export function firstFraction(def: VectorColumnDef): number {
  if (def.vectorType !== 'integer') return -1;
  for (let i = 0; i < def.values.length; i++) {
    const value = def.values[i];
    const number = typeof value === 'string' ? Number(value) : value;
    // What is no finite number is stored as NULL, or refused by DuckDB.
    if (typeof number !== 'number' || !Number.isFinite(number)) continue;
    if (!Number.isInteger(number)) return i;
    // A number this large has no fraction of its own, and its text can.
    if (
      typeof value === 'string' &&
      !Number.isSafeInteger(number) &&
      /\.0*[1-9]\d*\s*$/.test(value)
    ) {
      return i;
    }
  }
  return -1;
}
