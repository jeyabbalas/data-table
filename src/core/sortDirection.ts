/**
 * The direction of a sort, which goes into SQL as it is: the one part of a
 * sort that nothing quotes. A saved session can hold any text in its place.
 */

import type { SortColumn } from './types';

/**
 * `DESC` or `ASC`, and never anything else, whatever `direction` holds.
 * Ignores case, as a caller without types may write `'DESC'`.
 */
export function sortDirectionSQL(direction: SortColumn['direction']): 'ASC' | 'DESC' {
  return /^desc$/i.test(direction) ? 'DESC' : 'ASC';
}

/** The entries of a stored sort that say `'asc'` or `'desc'`; the others go. */
export function readableSort(sort: readonly SortColumn[]): SortColumn[] {
  return sort.filter((s) => s?.direction === 'asc' || s?.direction === 'desc');
}
