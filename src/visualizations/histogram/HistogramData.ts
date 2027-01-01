/**
 * HistogramData - Data fetching and processing for histogram visualizations
 *
 * This module provides:
 * - Histogram data fetching from DuckDB
 * - Optimal bin count calculation (Freedman-Diaconis/Sturges rules)
 * - Filter to SQL conversion utilities
 */

import { QueryError } from '../../core/errors';
import type { Filter } from '../../core/types';
import type { WorkerBridge } from '../../data/WorkerBridge';
import { filtersToWhereClause, formatSQLValue, quoteIdentifier } from '../../filters/FilterSQL';
import { readExactNumber } from '../../filters/typedNumbers';
import { chartQuery } from '../chartQuery';
import { barIndexSQL } from './barSQL';

// Re-export for backward compatibility
export { filtersToWhereClause, formatSQLValue } from '../../filters/FilterSQL';

/** The most bins a range of whole numbers gets to have one for each number */
const ONE_NUMBER_BINS = 15;

/** Maximum distinct values to use discrete binning (one bin per unique value) */
const DISCRETE_BIN_THRESHOLD = 5;

// =========================================
// Interfaces
// =========================================

/**
 * A single histogram bin with range and count
 */
export interface HistogramBin {
  /** Lower bound of the bin (inclusive) */
  x0: number;
  /**
   * Upper bound of the bin: exclusive, except for the last bin and where the
   * data `isWholeNumbers`, whose bins end at the last number they hold
   */
  x1: number;
  /** Number of values in this bin */
  count: number;
  /**
   * The least value of the bin, for its filter, when `x0` rounds it: the
   * digits of a whole number past 2^53, or of a DECIMAL of more than 15
   * digits, as text.
   */
  minValue?: number | string | undefined;
  /**
   * The greatest value of the bin, which its filter takes in, when `x1` does
   * not say it exactly.
   */
  maxValue?: number | string | undefined;
}

/**
 * Complete histogram data including bins and metadata.
 *
 * The bins, `min`, `max`, `median` and `distinctCount` are of the column's
 * finite values: `NaN`, `Infinity` and `-Infinity`, which a FLOAT or DOUBLE
 * column can hold, have no place on the axis, and are counted in
 * `nonFiniteCount` instead. `total` counts every row.
 */
export interface HistogramData {
  /** Array of histogram bins sorted by x0 */
  bins: HistogramBin[];
  /** Count of null values in the column */
  nullCount: number;
  /** Minimum finite value; `NaN` when there is none */
  min: number;
  /** Maximum finite value; `NaN` when there is none */
  max: number;
  /** Total count of all values (including nulls and non-finite values) */
  total: number;
  /** True when all finite values are identical (single value column) */
  isSingleValue: boolean;
  /** True when using discrete binning (one bin per unique value, ≤ threshold) */
  isDiscrete: boolean;
  /**
   * True when each bin holds the whole numbers from `x0` to `x1`, both
   * included, and as many of them as the other bins; the last one ends at
   * `max`. So for an integer column, or a DECIMAL without decimals, that is
   * not discrete.
   */
  isWholeNumbers?: boolean | undefined;
  /** Approximate median of the finite values */
  median: number | null;
  /** Count of distinct finite values */
  distinctCount: number;
  /**
   * Count of `NaN`, `Infinity` and `-Infinity` values, which the bins leave
   * out. Always set by the built-in fetch; optional so that data built
   * elsewhere still type-checks.
   */
  nonFiniteCount?: number | undefined;
}

/**
 * Statistics needed for optimal bin calculation. `min`, `max`, the quartiles
 * and `distinctCount` are of the finite values; `count` is of every
 * non-null value, `nonFiniteCount` of the non-finite ones among them.
 */
export interface ColumnStats {
  min: number | null;
  max: number | null;
  count: number;
  nullCount: number;
  nonFiniteCount: number;
  q1: number | null;
  q3: number | null;
  median: number | null;
  distinctCount: number;
  /** The digits of `min` as text, when the number rounds it. */
  minValue?: string | undefined;
  /** The digits of `max` as text, when the number rounds it. */
  maxValue?: string | undefined;
}

/**
 * SQL query result for statistics
 */
interface StatsResult {
  min: number | null;
  max: number | null;
  count: number;
  null_count: number;
  non_finite_count: number;
  q1: number | null;
  q3: number | null;
  median: number | null;
  distinct_count: number;
  min_text?: string | null;
  max_text?: string | null;
}

/**
 * SQL query result for histogram bins
 */
interface BinResult {
  bin_idx: number;
  count: number;
}

/**
 * SQL query result for discrete value counts
 */
interface DiscreteResult {
  value: number;
  count: number;
  text?: string;
}

// =========================================
// Bin Calculation
// =========================================

/**
 * Calculate the optimal number of bins for a histogram
 *
 * Uses Freedman-Diaconis rule as primary method:
 *   binWidth = 2 * IQR / n^(1/3)
 *   numBins = (max - min) / binWidth
 *
 * Falls back to Sturges' rule when IQR is 0, or when twice the IQR passes
 * `Number.MAX_VALUE` (quartiles near -1e308 and 1e308):
 *   numBins = ceil(log2(n) + 1)
 *
 * @param min - Minimum value in the data
 * @param max - Maximum value in the data
 * @param count - Number of non-null values
 * @param iqr - Interquartile range (Q3 - Q1)
 * @param maxBins - Maximum allowed bins (default: 100)
 * @returns Optimal number of bins, clamped to [5, maxBins]
 */
export function calculateOptimalBins(
  min: number,
  max: number,
  count: number,
  iqr: number,
  maxBins = 100,
): number {
  // Edge cases
  if (count <= 1) {
    return 1;
  }

  if (min === max) {
    return 1; // All same value
  }

  const range = max - min;

  // Use Freedman-Diaconis rule if IQR is meaningful. An infinite width, with
  // a range that may be infinite too, would give NaN bins.
  if (iqr > 0) {
    const binWidth = (2 * iqr) / Math.pow(count, 1 / 3);
    if (binWidth > 0 && Number.isFinite(binWidth)) {
      const numBins = Math.ceil(range / binWidth);
      return clampBins(numBins, maxBins);
    }
  }

  // Fallback to Sturges' rule
  const sturgesBins = Math.ceil(Math.log2(count) + 1);
  return clampBins(sturgesBins, maxBins);
}

/**
 * Clamp bin count to reasonable range
 * @param numBins - Calculated number of bins
 * @param maxBins - Maximum allowed bins (default: 100)
 */
function clampBins(numBins: number, maxBins = 100): number {
  const MIN_BINS = 5;
  return Math.max(MIN_BINS, Math.min(maxBins, numBins));
}

/**
 * The digits of a value, from DuckDB's text of it, when a `number` would lose
 * some: `'1790000000000000350'`. Undefined when a number says it, and for the
 * text of a FLOAT or DOUBLE, which is not asked for.
 */
function digitsOf(text: string | null | undefined): string | undefined {
  const exact = typeof text === 'string' ? readExactNumber(text) : undefined;
  return typeof exact === 'string' ? exact : undefined;
}

// =========================================
// Data Fetching
// =========================================

/**
 * SQL that is true for a finite value and false for `NaN`, `Infinity` and
 * `-Infinity`, which a FLOAT or DOUBLE column can hold; NULL for NULL.
 *
 * Non-finite values have no place on a histogram's axis. DuckDB sorts `NaN`
 * above every number, so a column holding one had a maximum of `NaN`, which
 * the bin query printed into its SQL as a column name (`Binder Error:
 * Referenced column "NaN" not found`), and casting an infinite bin index to
 * INTEGER fails too. The cast to DOUBLE lets the test take a column of any
 * numeric type; an integer or DECIMAL value is always finite.
 */
function finiteSQL(col: string): string {
  return `isfinite(CAST(${col} AS DOUBLE))`;
}

/**
 * The rows a chart bins: non-null, and finite when `checkFinite`. A
 * non-finite value has no place on the axis, and its bin index cannot be
 * cast to INTEGER.
 */
function chartedSQL(col: string, checkFinite: boolean): string {
  return checkFinite ? `${col} IS NOT NULL AND ${finiteSQL(col)}` : `${col} IS NOT NULL`;
}

/**
 * Fetch column statistics needed for histogram calculation.
 *
 * `min`, `max`, the quartiles and `distinctCount` are of the finite values.
 * `count` and `nullCount` still count every row, as line 1 of the stats and
 * the hover percentages do, and `nonFiniteCount` is the non-finite values
 * among `count`. `checkFinite: false`, for a column that cannot hold `NaN`
 * or `±Infinity` (integer, DECIMAL), skips the test on every row and gives
 * a `nonFiniteCount` of 0.
 */
export async function fetchColumnStats(
  tableName: string,
  column: string,
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite = true,
): Promise<ColumnStats> {
  const col = quoteIdentifier(column);
  const tbl = quoteIdentifier(tableName);
  const whereClause = filtersToWhereClause(filters);
  const whereSQL = whereClause ? `WHERE ${whereClause}` : '';

  // `f` is the value when it is finite and NULL otherwise, so every
  // aggregate of `f`, as each skips NULLs, is of the finite values, and `v`
  // counts every value. The subquery tests each row once, where a FILTER
  // clause on each aggregate would test it again for each. Its names are
  // ones a filter is unlikely to use: DuckDB binds a WHERE name that is not
  // a column to a select alias, so a raw-SQL filter on a column `f` the
  // table lacks would read the finite value instead of failing, as it does
  // everywhere else. A column that cannot hold a non-finite value reads the
  // table directly.
  let v = col;
  let f = col;
  let from = `${tbl} ${whereSQL}`;
  if (checkFinite) {
    v = '__dt_v';
    f = '__dt_f';
    from = `(
      SELECT ${col} AS __dt_v, CASE WHEN ${finiteSQL(col)} THEN ${col} END AS __dt_f
      FROM ${tbl}
      ${whereSQL}
    )`;
  }

  // The three quartiles as one aggregate, which DuckDB computes once however
  // often it is written: a quantile each would build the same digest three
  // times. The list form also keeps a DECIMAL's fractions, where
  // `APPROX_QUANTILE(price, 0.5)` gives a whole number.
  const quartiles = `(APPROX_QUANTILE(${f}, [0.25, 0.5, 0.75]))`;

  // An integer or DECIMAL can have more digits than a number holds, which a
  // bar's filter needs; a FLOAT or DOUBLE is a number as it is.
  const digitsSQL = checkFinite
    ? ''
    : `CAST(MIN(${f}) AS VARCHAR) as min_text,
      CAST(MAX(${f}) AS VARCHAR) as max_text,
      `;

  // CAST to DOUBLE ensures consistent JavaScript number types regardless of
  // source column type (DECIMAL, FLOAT, HUGEINT from parquet, etc.)
  const sql = `
    SELECT
      CAST(MIN(${f}) AS DOUBLE) as min,
      CAST(MAX(${f}) AS DOUBLE) as max,
      ${digitsSQL}COUNT(${v}) as count,
      COUNT(*) - COUNT(${v}) as null_count,
      COUNT(${v}) - COUNT(${f}) as non_finite_count,
      CAST(${quartiles}[1] AS DOUBLE) as q1,
      CAST(${quartiles}[2] AS DOUBLE) as median,
      CAST(${quartiles}[3] AS DOUBLE) as q3,
      COUNT(DISTINCT ${f}) as distinct_count
    FROM ${from}
  `;

  const results = await chartQuery<StatsResult>(bridge, sql);

  if (results.length === 0) {
    return {
      min: null,
      max: null,
      count: 0,
      nullCount: 0,
      nonFiniteCount: 0,
      q1: null,
      q3: null,
      median: null,
      distinctCount: 0,
    };
  }

  const row = results[0]!;
  return {
    min: row.min,
    max: row.max,
    count: Number(row.count),
    nullCount: Number(row.null_count),
    nonFiniteCount: Number(row.non_finite_count ?? 0),
    q1: row.q1,
    q3: row.q3,
    median: row.median ?? null,
    distinctCount: Number(row.distinct_count),
    minValue: digitsOf(row.min_text),
    maxValue: digitsOf(row.max_text),
  };
}

/**
 * Fetch distinct values with counts for discrete binning
 * Used when a column has few unique values (≤ DISCRETE_BIN_THRESHOLD).
 * Non-finite values get no bar: a click on one would filter `"v" = NULL`.
 * The cast to DOUBLE gives a DECIMAL as the number its digits read as, as
 * {@link fetchColumnStats} does: the bridge converts one to
 * 19.990000000000002 for 19.99, and a click on that bar kept no rows.
 * `checkFinite: false` skips that test, for an integer or DECIMAL column, and
 * asks for the value's text too: two ids of 19 digits can be one number.
 * The value is ordered by with its table's name: alone, a column called
 * `count` would be the alias of `COUNT(*)`, and its bars go by their number
 * of rows.
 */
export async function fetchDiscreteValues(
  tableName: string,
  column: string,
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite = true,
): Promise<DiscreteResult[]> {
  const col = quoteIdentifier(column);
  const tbl = quoteIdentifier(tableName);
  const whereClause = filtersToWhereClause(filters);
  const baseCondition = chartedSQL(col, checkFinite);
  const whereSQL = whereClause
    ? `WHERE ${baseCondition} AND ${whereClause}`
    : `WHERE ${baseCondition}`;

  const sql = `
    SELECT CAST(${col} AS DOUBLE) as value,
      ${checkFinite ? '' : `CAST(${col} AS VARCHAR) as text,`}
      COUNT(*) as count
    FROM ${tbl}
    ${whereSQL}
    GROUP BY ${col}
    ORDER BY ${tbl}.${col}
  `;

  return chartQuery<DiscreteResult>(bridge, sql);
}

/**
 * The edges of `numBins` equal bins from `min` to `max`, `numBins + 1` of
 * them, or null when no bins can be drawn between the two. Both must be
 * finite, with `min` below `max`, the bin count finite and at least 1, and the
 * width above 0: a range of a few subnormal steps has a width that rounds to 0.
 */
function equalEdges(min: number, max: number, numBins: number): number[] | null {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(min < max)) return null;
  if (!Number.isFinite(numBins) || !(numBins >= 1)) return null;
  // A range can pass Number.MAX_VALUE (-1e308 to 1e308), as can `i * width`.
  // There each term is divided, or halved, before the sum.
  const scaled = !Number.isFinite(max - min);
  const width = scaled ? max / numBins - min / numBins : (max - min) / numBins;
  if (!Number.isFinite(width) || !(width > 0)) return null;
  const edges: number[] = [];
  for (let i = 0; i < numBins; i++) {
    edges.push(scaled ? 2 * (min / 2 + i * (width / 2)) : min + i * width);
  }
  return [...edges, max];
}

/** The bins of {@link equalEdges}, none when there are none. */
function equalBins(
  min: number,
  max: number,
  numBins: number,
  exact: Pick<HistogramBin, 'minValue' | 'maxValue'> = {},
): HistogramBin[] {
  const edges = equalEdges(min, max, numBins) ?? [];
  const bins = edges.slice(1).map((x1, i): HistogramBin => ({ x0: edges[i]!, x1, count: 0 }));
  if (bins.length > 0) {
    bins[0]!.minValue = exact.minValue;
    bins[bins.length - 1]!.maxValue = exact.maxValue;
  }
  return bins;
}

/**
 * Bins of a column of whole numbers: each holds as many of them as the others,
 * as bins of 1.53 numbers would show peaks that are not in the data. About
 * `numBins` of them, or one for each number when the range has few. Counted
 * in `bigint`, as the ids of 19 digits are not exact as numbers.
 *
 * @param least - The least number of the column, or its digits
 * @param greatest - The greatest one
 */
function wholeNumberBins(
  least: number | string,
  greatest: number | string,
  numBins: number,
  maxBins: number,
): HistogramBin[] {
  if (!Number.isFinite(numBins) || !(numBins >= 1)) return [];
  const last = BigInt(greatest);
  const numbers = last - BigInt(least) + 1n;
  const wanted = BigInt(Math.floor(numBins));
  const width =
    numbers <= Math.min(maxBins, ONE_NUMBER_BINS) ? 1n : (numbers + wanted - 1n) / wanted;
  const bins: HistogramBin[] = [];
  for (let from = BigInt(least); from <= last; from += width) {
    const to = from + width > last ? last : from + width - 1n;
    bins.push({
      x0: Number(from),
      x1: Number(to),
      count: 0,
      minValue: digitsOf(`${from}`),
      maxValue: digitsOf(`${to}`),
    });
  }
  return bins;
}

/**
 * Count the rows of each of `bins`, which hold a range of values each, in
 * ascending order and without a gap. Gives the bins with their counts.
 *
 * A row is counted by comparing its value with the bins' own bounds, as their
 * filters do (see `barSQL.ts`). One that lies outside them all, in data that
 * has changed since, is counted in the first bin or the last.
 *
 * The bins are grouped by position, not by their alias: DuckDB takes a column
 * of the table named `bin_idx`, in any letter case, before it. And no HAVING
 * keeps the index in range: DuckDB would run it as a filter on the scan and
 * work out every row's bin twice. The date, time and interval bins do the same.
 */
async function countHistogramBins(
  tableName: string,
  column: string,
  bins: readonly HistogramBin[],
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite: boolean,
): Promise<HistogramBin[]> {
  if (bins.length === 0) return [];
  const col = quoteIdentifier(column);
  const tbl = quoteIdentifier(tableName);
  const whereClause = filtersToWhereClause(filters);
  const baseCondition = chartedSQL(col, checkFinite);
  const starts = bins.slice(1).map((bin) => formatSQLValue(bin.minValue ?? bin.x0));
  const sql = `
    SELECT
      ${barIndexSQL(col, starts)} as bin_idx,
      COUNT(*) as count
    FROM ${tbl}
    WHERE ${whereClause ? `${baseCondition} AND ${whereClause}` : baseCondition}
    GROUP BY 1
    ORDER BY 1
  `;
  const counted = bins.map((bin) => ({ ...bin, count: 0 }));
  for (const result of await chartQuery<BinResult>(bridge, sql)) {
    const bin = counted[Number(result.bin_idx)];
    if (bin) bin.count = Number(result.count);
  }
  return counted;
}

/**
 * Fetch histogram bins using pre-computed bin parameters.
 * Used for crossfilter alignment: both background and foreground use the
 * same min/max/numBins so their bin edges match exactly.
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the column
 * @param min - Pre-computed minimum value for bin range
 * @param max - Pre-computed maximum value for bin range
 * @param numBins - Number of bins to create
 * @param filters - Filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param checkFinite - Leave out `NaN` and `±Infinity` (default). `false`
 *   skips the test on every row, for a column that cannot hold them.
 * @param bins - The background's bins, to count in those: their bounds can
 *   be exact where `min` and `max` are rounded
 * @returns Array of HistogramBin with aligned edges; none, without a query,
 *   when the bounds cannot be binned: not finite, `min` not below `max`, or
 *   `numBins` not a finite count of at least 1.
 */
export async function fetchHistogramBins(
  tableName: string,
  column: string,
  min: number,
  max: number,
  numBins: number,
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite = true,
  bins: readonly HistogramBin[] = equalBins(min, max, numBins),
): Promise<HistogramBin[]> {
  return countHistogramBins(tableName, column, bins, filters, bridge, checkFinite);
}

/** The bin of a single value, given as a number or as its digits. */
function discreteBin(value: number | string, count: number): HistogramBin {
  const x = Number(value);
  const bin: HistogramBin = { x0: x, x1: x, count };
  return typeof value === 'number' ? bin : { ...bin, minValue: value, maxValue: value };
}

/** The value a row of {@link fetchDiscreteValues} is of, exactly. */
function exactValue({ value, text }: DiscreteResult): number | string {
  return digitsOf(text) ?? value;
}

/**
 * Fetch discrete bins for a column using a pre-determined set of discrete values.
 * Used for crossfilter alignment: both background and foreground use the same
 * discrete values so segments match exactly.
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the column
 * @param discreteValues - The discrete values to count (from the background's
 *   bins): numbers, or the digits of one that a number rounds
 * @param filters - Filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param checkFinite - Leave out `NaN` and `±Infinity` (default). `false`
 *   skips the test on every row, for a column that cannot hold them.
 * @returns Array of HistogramBin with matching discrete values
 */
export async function fetchDiscreteBins(
  tableName: string,
  column: string,
  discreteValues: (number | string)[],
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite = true,
): Promise<HistogramBin[]> {
  const rawResults = await fetchDiscreteValues(tableName, column, filters, bridge, checkFinite);
  const countMap = new Map<number | string, number>();
  for (const dv of rawResults) {
    countMap.set(exactValue(dv), Number(dv.count));
  }

  // Build bins matching the reference discrete values (from background)
  return discreteValues.map((v) => discreteBin(v, countMap.get(v) ?? 0));
}

/**
 * Fetch histogram data for a numeric column
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the column to histogram
 * @param maxBins - Maximum number of bins (optimal bins calculated and clamped to this)
 * @param filters - Active filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param checkFinite - Leave out `NaN` and `±Infinity` (default). `false`
 *   skips the test on every row, for a column that cannot hold them
 *   (integer, DECIMAL), and gives a `nonFiniteCount` of 0.
 * @param wholeNumbers - The column holds whole numbers only, by its type
 * @returns HistogramData with bins and metadata
 */
export async function fetchHistogramData(
  tableName: string,
  column: string,
  maxBins: number | 'auto',
  filters: Filter[],
  bridge: WorkerBridge,
  checkFinite = true,
  wholeNumbers = false,
): Promise<HistogramData> {
  try {
    // Step 1: Fetch column statistics
    const stats = await fetchColumnStats(tableName, column, filters, bridge, checkFinite);
    const { nonFiniteCount } = stats;
    // The values the bins hold: NaN and ±Infinity have no place on the axis.
    const finiteCount = stats.count - nonFiniteCount;

    // Handle edge case: no data (all nulls, all non-finite, or empty)
    if (finiteCount === 0 || stats.min === null || stats.max === null) {
      return {
        bins: [],
        nullCount: stats.nullCount,
        min: NaN, // NaN indicates no valid numeric range
        max: NaN, // NaN indicates no valid numeric range
        total: stats.count + stats.nullCount,
        isSingleValue: false,
        isDiscrete: false,
        median: null,
        distinctCount: 0,
        nonFiniteCount,
      };
    }

    // Step 2: Calculate optimal number of bins (clamped to maxBins)
    const iqr = stats.q1 !== null && stats.q3 !== null ? stats.q3 - stats.q1 : 0;
    const maxBinsValue = maxBins === 'auto' ? 100 : maxBins;
    const actualBins = calculateOptimalBins(stats.min, stats.max, finiteCount, iqr, maxBinsValue);

    // Handle edge case: all same value (single value column). Two ids of 19
    // digits can be one number, and are two values.
    const least = stats.minValue ?? stats.min;
    const greatest = stats.maxValue ?? stats.max;
    if (least === greatest) {
      return {
        bins: [discreteBin(least, finiteCount)],
        nullCount: stats.nullCount,
        min: stats.min,
        max: stats.max,
        total: stats.count + stats.nullCount,
        isSingleValue: true,
        isDiscrete: true, // Single value is also discrete
        median: stats.median,
        distinctCount: stats.distinctCount,
        nonFiniteCount,
      };
    }

    // Step 2.5: Check for discrete binning (few unique values)
    if (stats.distinctCount <= DISCRETE_BIN_THRESHOLD) {
      const discreteValues = await fetchDiscreteValues(
        tableName,
        column,
        filters,
        bridge,
        checkFinite,
      );

      // Create one bin per unique value (x0 = x1 = value)
      const bins = discreteValues.map((dv) => discreteBin(exactValue(dv), Number(dv.count)));

      return {
        bins,
        nullCount: stats.nullCount,
        min: stats.min,
        max: stats.max,
        total: stats.count + stats.nullCount,
        isSingleValue: false,
        isDiscrete: true,
        median: stats.median,
        distinctCount: stats.distinctCount,
        nonFiniteCount,
      };
    }

    // Step 3: Lay out the bins, then count their rows. A range too narrow to
    // split takes one: a few subnormal steps, whose bin width rounds to 0, or
    // values that differ past the digits of a number.
    const { min, max, minValue, maxValue } = stats;
    const equal = wholeNumbers
      ? wholeNumberBins(least, greatest, actualBins, maxBinsValue)
      : equalBins(min, max, actualBins, stats);
    const bins = await countHistogramBins(
      tableName,
      column,
      equal.length > 0 ? equal : [{ x0: min, x1: max, count: 0, minValue, maxValue }],
      filters,
      bridge,
      checkFinite,
    );

    return {
      bins,
      nullCount: stats.nullCount,
      min: stats.min,
      max: stats.max,
      total: stats.count + stats.nullCount,
      isSingleValue: false,
      isDiscrete: false,
      ...(wholeNumbers && equal.length > 0 && { isWholeNumbers: true }),
      median: stats.median,
      distinctCount: stats.distinctCount,
      nonFiniteCount,
    };
  } catch (error) {
    throw new QueryError(
      `Failed to fetch histogram data for column "${column}": ${error instanceof Error ? error.message : String(error)}`,
      { code: 'QUERY_RUNTIME', cause: error, details: { column } },
    );
  }
}
