/**
 * The SQL that says which bar of a chart a value is in.
 *
 * It compares the value with the place where each bar starts, written as the
 * bar's own filter writes it. So a bar shows exactly the rows its filter
 * keeps, whatever DuckDB makes of the comparison: a DECIMAL beside a
 * fraction, an id past 2^53, a DATE beside a time of day. Working the bar out
 * by arithmetic instead, `FLOOR((value - min) / width)`, rounds on its own and
 * put values at the edges in the bar beside the one whose filter kept them.
 */

/**
 * SQL for the index of the bar that holds `value`, where bar `i + 1` starts at
 * `starts[i]`. The first bar starts nowhere and the last one ends nowhere, so
 * every value has a bar; NULL has the last, and is for the caller's WHERE to
 * leave out.
 *
 * It asks as a binary search does, four comparisons for 15 bars, and so takes
 * no longer than the arithmetic.
 *
 * @param value - SQL for the value
 * @param starts - SQL literals in ascending order, one fewer than the bars
 */
export function barIndexSQL(value: string, starts: readonly string[]): string {
  const search = (from: number, to: number): string => {
    if (from === to) return String(from);
    const middle = (from + to) >> 1;
    return `CASE WHEN ${value} < ${starts[middle]!} THEN ${search(from, middle)} ELSE ${search(middle + 1, to)} END`;
  };
  return search(0, starts.length);
}
