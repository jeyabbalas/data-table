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
