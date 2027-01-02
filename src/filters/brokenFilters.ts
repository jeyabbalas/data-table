/**
 * Filters that a table can no longer run.
 *
 * A filter outlives what it was made for: raw SQL names a derived column that
 * is renamed or removed, and a saved session or a preset holds a filter on a
 * column that is gone, or that has another type now. One such filter fails
 * every query of the table until it is taken out. {@link findBrokenFilters}
 * asks DuckDB which those are, without reading a row.
 */

import { columnNameKey } from '../core/columnNames';
import { failureReason } from '../core/queryFailure';
import type { ColumnSchema, Filter } from '../core/types';
import type { WorkerBridge } from '../data/WorkerBridge';
import { filtersToWhereClause, quoteIdentifier } from './FilterSQL';

/** A filter that was dropped, and why, in DuckDB's words or the library's. */
export interface DroppedFilter {
  filter: Filter;
  reason: string;
}

/**
 * Why each broken filter cannot run, by its SQL: an undo entry holds copies
 * of the filters in force, which are broken with them.
 */
export type BrokenFilters = ReadonlyMap<string, string>;

/**
 * The filters whose column `schema` lacks, for a filter that names one. A
 * name in another case of its ASCII letters is the same column to DuckDB.
 */
export function filtersOfMissingColumns(
  filters: readonly Filter[],
  schema: readonly Pick<ColumnSchema, 'name'>[],
): DroppedFilter[] {
  const names = new Set(schema.map((column) => columnNameKey(column.name)));
  return filters
    .filter((filter) => namesColumn(filter) && !names.has(columnNameKey(filter.column)))
    .map((filter) => ({ filter, reason: `The table has no column "${filter.column}"` }));
}

/**
 * Whether a derived column's new definition changed its type, so that the
 * filters on it no longer fit, and are dropped.
 *
 * DuckDB casts a filter's values to the column's type, so a filter is kept
 * only when that type, the DuckDB type, is the same, and not merely the
 * library's: a VARCHAR made JSON casts a value-count filter's `'active'` to
 * JSON, and every query that filters fails (`Malformed JSON`); a cast to
 * BIT, BIGNUM or GEOMETRY fails as well. A FLOAT compares `0.30000001`
 * equal to `0.3`, where a DOUBLE does not; a STRUCT made a LIST, two
 * `'nested'` types, has another shape. Integers and DECIMALs are the
 * exception: DuckDB compares a number with an integer of any width, or a
 * DECIMAL of any precision and scale, by its value (`5::TINYINT = 5.4` is
 * false, as `5::BIGINT = 5.4` is), and the filters the filter panel and the
 * charts make on them hold numbers. So an INTEGER made BIGINT keeps its
 * filters. The panel holds a number with more digits than a JavaScript
 * number keeps as text, which `numbersThatFit` makes fit the new type.
 */
export function derivedTypeChanged(
  before: ColumnSchema,
  after: Pick<ColumnSchema, 'type' | 'originalType'>,
): boolean {
  if (before.type !== after.type) return true;
  if (before.type === 'integer' || before.type === 'decimal') return false;
  return before.originalType !== after.originalType;
}

/**
 * Split `filters` into those not in `broken`, and those that are, each with
 * why. `kept` is `filters` itself when none is.
 */
export function withoutBroken<T extends readonly Filter[]>(
  filters: T,
  broken: BrokenFilters,
): { kept: T | Filter[]; dropped: DroppedFilter[] } {
  if (broken.size === 0) return { kept: filters, dropped: [] };
  const dropped: DroppedFilter[] = [];
  const kept = filters.filter((filter) => {
    const reason = broken.get(filtersToWhereClause([filter]));
    if (reason !== undefined) dropped.push({ filter, reason });
    return reason === undefined;
  });
  return { kept: dropped.length > 0 ? kept : filters, dropped };
}

/**
 * Find the filters that fail every query of `relation`, among those that
 * `candidates` returns. It is asked again once those are tested, for one
 * added meanwhile.
 *
 * A filter that fails on some values only, such as `CAST(code AS INTEGER) > 1`
 * over text that holds `n/a`, is not found: that takes reading the rows. Nor
 * is one tested that names annotated rows, whose table is made as it is
 * first read.
 */
export async function findBrokenFilters(
  bridge: WorkerBridge,
  relation: string,
  candidates: () => readonly Filter[],
): Promise<BrokenFilters> {
  const reasons = new Map<string, string | null>();
  for (;;) {
    const untested = new Map<string, Filter>();
    for (const filter of candidates()) {
      if (filter.type === 'annotated') continue;
      const where = filtersToWhereClause([filter]);
      if (!reasons.has(where)) untested.set(where, filter);
    }
    if (untested.size === 0) break;
    await Promise.all(
      [...untested].map(async ([where, filter]) => {
        reasons.set(where, await failureOf(bridge, relation, filter, where));
      }),
    );
  }
  const broken = new Map<string, string>();
  for (const [where, reason] of reasons) if (reason !== null) broken.set(where, reason);
  return broken;
}

/** Whether the filter's `column` names one: raw SQL and annotated filters have a key there. */
function namesColumn(filter: Filter): boolean {
  return filter.type !== 'raw-sql' && filter.type !== 'annotated';
}

/** Why `filter`, whose SQL is `where`, cannot run on `relation`, or `null` if it can. */
async function failureOf(
  bridge: WorkerBridge,
  relation: string,
  filter: Filter,
  where: string,
): Promise<string | null> {
  const table = quoteIdentifier(relation);
  // Not from the query cache: a VIEW keeps its name as its columns change.
  // Ahead of the charts' queries still in line, as the count that waits for
  // this is.
  const ask = (sql: string) => bridge.query(sql, undefined, { cache: false, priority: 'elevated' });
  // Raw SQL is bound, and run on no row. Any other filter is run on one NULL
  // of its column's type: `n IN ('NY')` binds on a number, and fails as it
  // reads 'NY'. Raw SQL is not, as it may fail on a NULL the data lacks.
  const from = namesColumn(filter)
    ? `(SELECT ${quoteIdentifier(filter.column)} FROM ${table} WHERE false UNION ALL SELECT NULL)`
    : table;
  const limit = namesColumn(filter) ? '' : ' LIMIT 0';
  try {
    await ask(`SELECT 1 FROM ${from} WHERE ${where}${limit}`);
    return null;
  } catch (error) {
    // The filter is at fault only if the same query runs without it, and not
    // where the worker failed, or the table went away.
    try {
      await ask(`SELECT 1 FROM ${from} LIMIT 0`);
    } catch {
      return null;
    }
    return failureReason(error);
  }
}
