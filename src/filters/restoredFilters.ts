/**
 * Filters a session restore or a preset load brings back, made to run on the
 * table they come back to.
 *
 * A saved filter can lack a `valueType` this version needs, or carry one its
 * column cannot take, and an annotated filter names the table it was saved
 * on. Each backfill goes in {@link normalizeRestoredFilters}, which every
 * restore path calls, so none is applied in one path only.
 */

import type { ColumnSchema, Filter } from '../core/types';
import { annotatedFiltersFor } from './annotatedFilters';
import { jsonFiltersAsText } from './jsonFilters';
import { timeOfDayRanges } from './timeFilters';
import { numbersThatFit } from './typedNumbers';

/**
 * `filters`, as a session restore (its filters, and its undo and redo
 * entries) and `loadFilterPreset` apply them to a table of `schema`:
 *
 * - a point, set or not-set filter on a JSON column with no `valueType`
 *   compares the column's text ({@link jsonFiltersAsText});
 * - a range filter on a TIME WITH TIME ZONE column whose bounds are times of
 *   day without an offset compares the time of day, and a range's
 *   `valueType: 'time'` on a column that is not TIME or TIME WITH TIME ZONE
 *   goes ({@link timeOfDayRanges});
 * - a number given as text, as the filter panel keeps the digits of a long
 *   id, is a number again on a column whose range it is out of
 *   ({@link numbersThatFit});
 * - given `baseTable`, the table they come back to, an annotated filter
 *   keeps its annotated rows ({@link annotatedFiltersFor}).
 *
 * Returns `filters` itself when nothing changed.
 */
export function normalizeRestoredFilters(
  filters: Filter[],
  schema: readonly ColumnSchema[],
  baseTable?: string | null,
): Filter[] {
  const restored = numbersThatFit(
    timeOfDayRanges(jsonFiltersAsText(filters, schema), schema),
    schema,
  );
  return baseTable ? annotatedFiltersFor(restored, baseTable) : restored;
}
