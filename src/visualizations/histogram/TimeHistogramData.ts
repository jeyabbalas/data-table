/**
 * TimeHistogramData - Data fetching and processing for TIME histogram visualizations
 *
 * This module provides:
 * - Automatic time interval detection based on data range
 * - SQL-based binning by comparing each value with the bars' bounds
 * - Filter to SQL conversion for TIME type
 *
 * The range is a number of seconds since midnight from DuckDB,
 * `EXTRACT(EPOCH FROM col)`; no text is parsed. For a TIME WITH TIME ZONE
 * that is the time of day as written, the offset ignored (`01:30:00+05:30`
 * is 5400). A TIME_NS is truncated to microseconds. `24:00:00`, a valid TIME,
 * is 86400: it is counted in the day's last bar.
 */

import { isTimeWithTimeZone } from '../../core/duckdbType';
import { QueryError } from '../../core/errors';
import type { Filter } from '../../core/types';
import type { WorkerBridge } from '../../data/WorkerBridge';
import { filtersToWhereClause, formatSQLValue, quoteIdentifier } from '../../filters/FilterSQL';
import { chartQuery } from '../chartQuery';
import { barIndexSQL } from './barSQL';
import { FEW_BARS, shortestStep } from './barSteps';
import type { TimeInterval } from './DateFormatters';

// Re-export TimeInterval for convenience
export type { TimeInterval } from './DateFormatters';

// =========================================
// Interfaces
// =========================================

/**
 * A single time histogram bin with second ranges and count
 */
export interface TimeHistogramBin {
  /** Start of the bin in seconds from midnight */
  binStartSeconds: number;
  /**
   * End of the bin in seconds from midnight (exclusive). A bar ending at
   * 86400 holds `24:00:00` too.
   */
  binEndSeconds: number;
  /** Number of values in this bin */
  count: number;
}

/**
 * Complete time histogram data including bins and metadata
 */
export interface TimeHistogramData {
  /** Array of bins sorted by binStartSeconds */
  bins: TimeHistogramBin[];
  /** Count of null values in the column */
  nullCount: number;
  /**
   * Minimum non-null time in seconds from midnight, as `EXTRACT(EPOCH …)`
   * gives it: a TIME WITH TIME ZONE's time of day as written, its offset
   * ignored.
   */
  minSeconds: number | null;
  /** Maximum non-null time in seconds from midnight; `24:00:00` is 86400. */
  maxSeconds: number | null;
  /** Total count of all values (including nulls) */
  total: number;
  /** Detected/used interval for binning */
  interval: TimeInterval;
  /** How many of `interval` each bar spans, when more than one: 2 hours */
  step?: number | undefined;
  /** True when all non-null values are identical */
  isSingleValue: boolean;
  /** True when using numeric binning fallback (bins not aligned to time intervals) */
  isNumericBinning: boolean;
}

/**
 * Statistics result from initial query
 */
interface TimeStatsResult {
  min_sec: number | null;
  max_sec: number | null;
  count: number;
  null_count: number;
}

/**
 * Seconds in a day, and the largest time of day: `24:00:00`. No bar starts
 * there; the day's last bar ends there and holds it.
 */
export const SECONDS_PER_DAY = 86400;

/**
 * Bin query result
 */
interface TimeBinResult {
  bin_idx: number;
  count: number;
}

// =========================================
// TIME Formatting
// =========================================

/**
 * Convert seconds from midnight back to TIME string format
 *
 * @param seconds Seconds from midnight
 * @param includeFraction Whether to include fractional seconds
 * @returns TIME string in "HH:MM:SS" or "HH:MM:SS.fff" format
 */
export function secondsToTimeString(seconds: number, includeFraction = false): string {
  const totalSeconds = Math.floor(seconds);
  const frac = seconds - totalSeconds;

  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;

  const timeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

  if (includeFraction && frac > 0) {
    // Convert fraction to milliseconds and format
    const ms = Math.round(frac * 1000);
    return `${timeStr}.${String(ms).padStart(3, '0')}`;
  }

  return timeStr;
}

// =========================================
// Interval Detection
// =========================================

/**
 * Ordered list of time intervals from finest to coarsest (for TIME type)
 * TIME columns only use second, minute, hour since they represent time-of-day
 */
const TIME_INTERVALS: TimeInterval[] = ['second', 'minute', 'hour'];

/**
 * Estimate the number of bins for a given time interval
 */
export function estimateBinCountForTime(
  minSec: number,
  maxSec: number,
  interval: TimeInterval,
): number {
  const rangeSec = maxSec - minSec;

  switch (interval) {
    case 'second':
      return Math.ceil(rangeSec);
    case 'minute':
      return Math.ceil(rangeSec / 60);
    case 'hour':
      return Math.ceil(rangeSec / 3600);
    default:
      return 1;
  }
}

/**
 * Adjust the time interval to ensure bins don't exceed maxBins
 *
 * Starts from the initial interval and coarsens it (e.g., second → minute → hour)
 * until the estimated bin count is within the limit.
 */
export function adjustIntervalForMaxBinsTime(
  minSec: number,
  maxSec: number,
  initialInterval: TimeInterval,
  maxBins: number,
): TimeInterval {
  let idx = TIME_INTERVALS.indexOf(initialInterval);
  let interval = initialInterval;

  // Coarsen the interval until bin count is within limit
  while (idx < TIME_INTERVALS.length - 1) {
    const estimatedBins = estimateBinCountForTime(minSec, maxSec, interval);
    if (estimatedBins <= maxBins) {
      break;
    }
    idx++;
    interval = TIME_INTERVALS[idx]!;
  }

  return interval;
}

/**
 * Detect the optimal time interval for binning based on data range
 *
 * TIME values always span at most 24 hours (0-86400 seconds).
 * Aims for approximately 10-30 bins for good visual density.
 */
export function detectTimeIntervalForTime(minSec: number, maxSec: number): TimeInterval {
  const rangeSec = maxSec - minSec;

  // Decision thresholds (aim for ~15-25 bins typical)
  if (rangeSec < 120) {
    // < 2 minutes → second-level binning
    return 'second';
  } else if (rangeSec < 7200) {
    // < 2 hours → minute-level binning
    return 'minute';
  } else {
    // Up to 24 hours → hour-level binning
    return 'hour';
  }
}

/**
 * Get bin size in seconds for a given interval
 */
function getIntervalBinSizeSeconds(interval: TimeInterval): number {
  switch (interval) {
    case 'second':
      return 1;
    case 'minute':
      return 60;
    case 'hour':
      return 3600;
    default:
      // For larger intervals, use hour as fallback
      return 3600;
  }
}

/**
 * The bars of `size` seconds from the one that holds `minSec` to the one that
 * holds `maxSec`, without a gap and without their counts. `size` divides the
 * day, and `24:00:00` is in the day's last bar: one of its own would end at
 * `'25:00:00'`, which is not a TIME.
 */
function layOutBins(minSec: number, maxSec: number, size: number): TimeHistogramBin[] {
  const last = Math.min(Math.floor(maxSec / size) * size, SECONDS_PER_DAY - size);
  const first = Math.min(Math.floor(minSec / size) * size, last);
  const bins: TimeHistogramBin[] = [];
  for (let start = first; start <= last; start += size) {
    bins.push({ binStartSeconds: start, binEndSeconds: start + size, count: 0 });
  }
  return bins;
}

// =========================================
// Data Fetching
// =========================================

/**
 * SQL for a time column's least and greatest seconds since midnight, on the
 * scale the bins use (`EXTRACT(EPOCH FROM col)`).
 *
 * For TIME and TIME_NS it is the epoch of `MIN` and `MAX`: `EXTRACT` keeps
 * their order, and the aggregates read two values rather than every row's
 * epoch (2 ms against 11 ms on a million rows). A TIME WITH TIME ZONE takes
 * the aggregate of every row's epoch instead. DuckDB's `MIN` and `MAX` order
 * it by time of day today, but its `<` and `ORDER BY` order it by instant,
 * and a minimum taken by instant could lie above other rows' times of day,
 * which would then fall out of the bars.
 */
function rangeSQL(col: string, originalType: string | undefined): [min: string, max: string] {
  return isTimeWithTimeZone(originalType)
    ? [`MIN(EXTRACT(EPOCH FROM ${col}))`, `MAX(EXTRACT(EPOCH FROM ${col}))`]
    : [`EXTRACT(EPOCH FROM MIN(${col}))`, `EXTRACT(EPOCH FROM MAX(${col}))`];
}

/**
 * Fetch time column statistics (min, max, count, nulls)
 *
 * The minimum and maximum are seconds since midnight from DuckDB (see
 * {@link rangeSQL}); `originalType`, the column's DuckDB type, picks the SQL
 * for them. DuckDB's text for them would not do: it carries an offset for a
 * TIME WITH TIME ZONE (`23:00:00+05:30`), and nanoseconds for a TIME_NS,
 * whose epoch is truncated to microseconds, so a minimum read from text could
 * lie above the smallest value's bin position.
 */
export async function fetchTimeStats(
  tableName: string,
  column: string,
  filters: Filter[],
  bridge: WorkerBridge,
  originalType?: string,
): Promise<{
  minSeconds: number | null;
  maxSeconds: number | null;
  count: number;
  nullCount: number;
}> {
  const col = quoteIdentifier(column);
  const tbl = quoteIdentifier(tableName);
  const whereClause = filtersToWhereClause(filters);
  const whereSQL = whereClause ? `WHERE ${whereClause}` : '';
  const [minSQL, maxSQL] = rangeSQL(col, originalType);

  const sql = `
    SELECT
      ${minSQL} as min_sec,
      ${maxSQL} as max_sec,
      COUNT(${col}) as count,
      COUNT(*) - COUNT(${col}) as null_count
    FROM ${tbl}
    ${whereSQL}
  `;

  const results = await chartQuery<TimeStatsResult>(bridge, sql);

  if (results.length === 0) {
    return { minSeconds: null, maxSeconds: null, count: 0, nullCount: 0 };
  }

  const row = results[0]!;
  return {
    minSeconds: row.min_sec === null ? null : Number(row.min_sec),
    maxSeconds: row.max_sec === null ? null : Number(row.max_sec),
    count: Number(row.count),
    nullCount: Number(row.null_count),
  };
}

/**
 * Count the rows of each of `bins`, which follow each other without a gap.
 * Used for crossfilter alignment: the foreground is counted in the
 * background's own bins.
 *
 * A row is counted by comparing its value with the bins' bounds, as the
 * filter of a brush over them does: a TIME WITH TIME ZONE by its time of day.
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the TIME column
 * @param bins - The bins to count, in order, their inner edges whole seconds
 * @param filters - Filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param originalType - The column's DuckDB type
 * @returns The same bins with their counts
 */
export async function fetchTimeHistogramBins(
  tableName: string,
  column: string,
  bins: readonly TimeHistogramBin[],
  filters: Filter[],
  bridge: WorkerBridge,
  originalType?: string,
): Promise<TimeHistogramBin[]> {
  const col = quoteIdentifier(column);
  const value = isTimeWithTimeZone(originalType) ? `CAST(${col} AS TIME)` : col;
  const starts = bins
    .slice(1)
    .map((bin) => formatSQLValue(secondsToTimeString(bin.binStartSeconds)));
  const whereClause = filtersToWhereClause(filters);
  const sql = `
    SELECT
      ${barIndexSQL(value, starts)} as bin_idx,
      COUNT(*) as count
    FROM ${quoteIdentifier(tableName)}
    WHERE ${col} IS NOT NULL${whereClause ? ` AND ${whereClause}` : ''}
    GROUP BY 1
    ORDER BY 1
  `;
  const counted = bins.map((bin) => ({ ...bin, count: 0 }));
  for (const result of await chartQuery<TimeBinResult>(bridge, sql)) {
    const bin = counted[Number(result.bin_idx)];
    if (bin) bin.count = Number(result.count);
  }
  return counted;
}

/**
 * Fetch time histogram bins using numeric (equal-width) binning, for a chart
 * of fewer bars than any length of bars fits in (`maxBins` below 4).
 * Used for crossfilter alignment too: both background and foreground use the
 * same numBins/min/max so their bin edges match.
 *
 * The edges between the bins are rounded down to whole seconds, as a brush
 * writes them.
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the TIME column
 * @param numBins - Number of equal-width bins
 * @param minSec - Minimum seconds from midnight for bin range
 * @param maxSec - Maximum seconds from midnight for bin range
 * @param filters - Filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param originalType - The column's DuckDB type
 * @returns Array of TimeHistogramBin with aligned edges
 */
export async function fetchTimeNumericBins(
  tableName: string,
  column: string,
  numBins: number,
  minSec: number,
  maxSec: number,
  filters: Filter[],
  bridge: WorkerBridge,
  originalType?: string,
): Promise<TimeHistogramBin[]> {
  const binWidth = (maxSec - minSec) / numBins;
  const edge = (i: number): number => {
    if (i === 0) return minSec;
    return i === numBins ? maxSec : Math.floor(minSec + i * binWidth);
  };
  const bins: TimeHistogramBin[] = [];
  for (let i = 0; i < numBins; i++) {
    bins.push({ binStartSeconds: edge(i), binEndSeconds: edge(i + 1), count: 0 });
  }
  return fetchTimeHistogramBins(tableName, column, bins, filters, bridge, originalType);
}

/**
 * Fetch time histogram data for a TIME column
 *
 * @param tableName - Name of the DuckDB table
 * @param column - Name of the TIME column to histogram
 * @param filters - Active filters to apply
 * @param bridge - WorkerBridge for executing queries
 * @param maxBins - Maximum number of bins (default: 15). The time interval will be
 *                  coarsened if necessary to keep bins within this limit.
 * @param originalType - The column's DuckDB type (`ColumnSchema.originalType`),
 *                  which picks the SQL for its range (see {@link fetchTimeStats})
 * @returns TimeHistogramData with bins and metadata
 */
export async function fetchTimeHistogramData(
  tableName: string,
  column: string,
  filters: Filter[],
  bridge: WorkerBridge,
  maxBins = 15,
  originalType?: string,
): Promise<TimeHistogramData> {
  try {
    // Step 1: Fetch column statistics
    const stats = await fetchTimeStats(tableName, column, filters, bridge, originalType);

    // Handle edge case: no data (all nulls or empty)
    if (stats.count === 0 || stats.minSeconds === null || stats.maxSeconds === null) {
      return {
        bins: [],
        nullCount: stats.nullCount,
        minSeconds: null,
        maxSeconds: null,
        total: stats.count + stats.nullCount,
        interval: 'hour', // Default interval for empty data
        isSingleValue: false,
        isNumericBinning: false,
      };
    }

    // Step 2: Detect optimal time interval, then adjust for maxBins
    const initialInterval = detectTimeIntervalForTime(stats.minSeconds, stats.maxSeconds);
    const interval = adjustIntervalForMaxBinsTime(
      stats.minSeconds,
      stats.maxSeconds,
      initialInterval,
      maxBins,
    );

    const { minSeconds, maxSeconds, count, nullCount } = stats;
    const isSingleValue = minSeconds === maxSeconds;
    const result = { nullCount, minSeconds, maxSeconds, total: count + nullCount, isSingleValue };

    // Step 3: Lay out the bars: of one unit, or of several hours, minutes or
    // seconds where those are more bars than fit, or a few only. Values that
    // start and end where the bars do, such as readings on the hour, keep
    // them: between those, shorter bars would be empty.
    const size = getIntervalBinSizeSeconds(interval);
    let unit: Pick<TimeHistogramData, 'interval' | 'step'> = { interval };
    let bins = layOutBins(minSeconds, maxSeconds, size);
    const isTooLong = estimateBinCountForTime(minSeconds, maxSeconds, interval) > maxBins;
    const isOnUnits = minSeconds % size === 0 && maxSeconds % size === 0;
    if (isTooLong || (!isSingleValue && bins.length < FEW_BARS && !isOnUnits)) {
      const step = shortestStep(maxSeconds - minSeconds, maxBins);
      if (step && step.interval !== 'day' && (isTooLong || step.seconds < size)) {
        unit = { interval: step.interval, step: step.step };
        bins = layOutBins(minSeconds, maxSeconds, step.seconds);
      } else if (isTooLong) {
        return {
          ...result,
          bins: await fetchTimeNumericBins(
            tableName,
            column,
            maxBins,
            minSeconds,
            maxSeconds,
            filters,
            bridge,
            originalType,
          ),
          interval: 'hour', // Placeholder - not used for numeric binning
          isNumericBinning: true,
        };
      }
    }

    // Step 4: Count their rows. All the rows of a single value are in its bar.
    return {
      ...result,
      bins: isSingleValue
        ? bins.map((bin) => ({ ...bin, count }))
        : await fetchTimeHistogramBins(tableName, column, bins, filters, bridge, originalType),
      ...unit,
      isNumericBinning: false,
    };
  } catch (error) {
    throw new QueryError(
      `Failed to fetch time histogram data for column "${column}": ${error instanceof Error ? error.message : String(error)}`,
      { code: 'QUERY_RUNTIME', cause: error, details: { column } },
    );
  }
}

/**
 * Format a TIME value for SQL WHERE clause
 *
 * @param seconds Seconds from midnight
 * @returns SQL-safe TIME string
 */
export function formatTimeForSQL(seconds: number): string {
  const timeStr = secondsToTimeString(seconds, false);
  return `TIME '${timeStr}'`;
}
