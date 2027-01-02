/**
 * Histogram - Canvas-based histogram visualization for numeric columns
 *
 * Extends SharedHistogramBase with numeric-specific:
 * - Data fetching (discrete/continuous modes)
 * - Axis label formatting (scientific notation, locale formatting)
 * - Filter emission (point/set/range filters)
 * - Bin range formatting
 *
 * Not normally instantiated directly — the `VisualizationRegistry` picks it
 * for `integer`, `float`, and `decimal` columns by default.
 *
 * @example
 * import { VisualizationRegistry, Histogram } from '@jeyabbalas/data-table/advanced';
 *
 * // Bump Histogram's priority so a custom registration only wins for a
 * // specific column type set.
 * const registry = new VisualizationRegistry();
 * registry.register({
 *   name: 'histogram',
 *   isApplicable: (type) => type === 'float',
 *   constructor: Histogram as any,
 *   priority: 5,
 * });
 *
 * @see DateHistogram for date/timestamp columns
 * @see TimeHistogram for TIME columns
 * @see IntervalHistogram for INTERVAL columns
 * @see ValueCounts for categorical columns
 */

import { parseDuckDBType } from '../../core/duckdbType';
import type { ColumnSchema, Filter } from '../../core/types';
import type { RangeFilter, SetFilter } from '../../filters/FilterTypes';
import { compareNumbers } from '../../filters/typedNumbers';
import type { NumericColumnStats } from '../../statistics/ColumnStatsTypes';
import type { VisualizationOptions } from '../BaseVisualization';
import {
  fetchHistogramData,
  fetchColumnStats,
  fetchHistogramBins,
  fetchDiscreteBins,
} from './HistogramData';
import type { ColumnStats, HistogramBin, HistogramData } from './HistogramData';
import { barsInRange } from './rangeBars';
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';
import type { Foreground, TypeStats } from './SharedHistogramBase';

// =========================================
// Utility Functions (numeric-specific)
// =========================================

/**
 * Format a number for display with improved readability
 *
 * Rules:
 * - Scientific notation for |value| >= 1e6 or |value| < 0.01 (except 0)
 * - Locale-formatted integers for whole numbers
 * - Up to 2 decimal places for regular decimals
 */
function formatAxisValue(value: number): string {
  // Handle special cases
  if (!Number.isFinite(value)) {
    return String(value);
  }

  if (value === 0) {
    return '0';
  }

  const abs = Math.abs(value);

  // Scientific notation for very large numbers
  if (abs >= 1e6) {
    return value.toExponential(2);
  }

  // Scientific notation for very small numbers
  if (abs < 0.01) {
    return value.toExponential(2);
  }

  // Integer formatting with thousands separators
  if (Number.isInteger(value)) {
    return value.toLocaleString();
  }

  // Decimal formatting: up to 2 decimal places
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

/**
 * A filter's value as the axis reads it. Digits given as text count as the
 * number they say: the filter panel, and a bar, keep those of a long id that
 * way, since a number would lose some. `NaN` for a value that is no number.
 */
function numberOnAxis(value: unknown): number | string {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || value.trim() === '') return NaN;
  const text = value.trim();
  return Number.isNaN(Number(text)) ? NaN : text;
}

/** The least value of a bin and the greatest, each exactly. */
function binBounds(bin: HistogramBin): [least: number | string, greatest: number | string] {
  return [bin.minValue ?? bin.x0, bin.maxValue ?? bin.x1];
}

/** The bars of the numbers `range` keeps, or null for none. */
function barsOfRange(
  range: Pick<RangeFilter, 'min' | 'max' | 'minExclusive' | 'maxInclusive'>,
  { bins, isWholeNumbers }: HistogramData,
): [number, number] | null {
  const min = numberOnAxis(range.min);
  const max = numberOnAxis(range.max);
  return barsInRange(
    bins.length,
    (i) => {
      const [from, to] = binBounds(bins[i]!);
      // A discrete bin holds its one value, and one of whole numbers its
      // last. A continuous one leaves its end out, except the last bin.
      return { from, to, closed: from === to || !!isWholeNumbers || i === bins.length - 1 };
    },
    Number.isFinite(Number(min)) ? min : -Infinity,
    Number.isFinite(Number(max)) ? max : Infinity,
    range,
    compareNumbers,
  );
}

/**
 * The run of bars whose rows a set of numbers keeps, or null when they are no
 * run of bars: a brush from the first to the last of 1 and 5 would be over 2
 * to 4 too, and count their rows. So would one over a bar that holds more
 * numbers than the one named, and nulls are in no bar of the axis.
 */
function barsOfSet(filter: SetFilter, data: HistogramData): [number, number] | null {
  if (filter.includeNull) return null;
  const named = new Set<number>();
  for (const given of filter.values) {
    const value = numberOnAxis(given);
    if (!Number.isFinite(Number(value))) continue;
    const bar = barsOfRange({ min: value, max: value, maxInclusive: true }, data)?.[0];
    if (bar === undefined) continue; // No row has it
    if (!holdsOneValue(data.bins[bar]!, data.bins[bar]!)) return null;
    named.add(bar);
  }
  if (named.size === 0) return null;
  const [first, last] = [Math.min(...named), Math.max(...named)];
  const gap = data.bins.some((bin, i) => i > first && i < last && !named.has(i) && bin.count > 0);
  return gap ? null : [first, last];
}

/** Whether the bins from `first` to `last` hold one value between them. */
function holdsOneValue(first: HistogramBin, last: HistogramBin): boolean {
  return binBounds(first)[0] === binBounds(last)[1];
}

// =========================================
// Histogram Class
// =========================================

/**
 * Numeric histogram visualization rendered into a column header. Subclass of
 * `SharedHistogramBase`; registered on `VisualizationRegistry` (root entry)
 * by default for `integer` / `float` / `decimal` columns. Drag a brush to
 * emit a `RangeFilter`; click an empty bin to reset.
 */
export class Histogram extends SharedHistogramBase<HistogramData> {
  constructor(container: HTMLElement, column: ColumnSchema, options: VisualizationOptions) {
    super(container, column, options);
  }

  // =========================================
  // Data Fetching
  // =========================================

  /**
   * Whether this column can hold `NaN` or `±Infinity`, which the data
   * functions leave out with a test on every row. An integer or DECIMAL
   * column cannot, and skips it; any other type is tested: a FLOAT or
   * DOUBLE column, or one a custom registration charts with `Histogram`.
   */
  private get checkFinite(): boolean {
    return this.column.type !== 'integer' && this.column.type !== 'decimal';
  }

  /** Whether this column holds whole numbers only, by its type. */
  private get wholeNumbers(): boolean {
    if (this.column.type !== 'decimal') return this.column.type === 'integer';
    const type = parseDuckDBType(this.column.originalType ?? '');
    return type.kind === 'scalar' && type.args[1] === '0';
  }

  /** @internal */
  protected fetchBars(filters: Filter[]): Promise<HistogramData> {
    const { tableName, bridge, maxBins } = this.options;
    return fetchHistogramData(
      tableName,
      this.column.name,
      maxBins ?? 15,
      filters,
      bridge,
      this.checkFinite,
      this.wholeNumbers,
    );
  }

  /** @internal */
  protected async fetchAlignedForeground(
    unfiltered: HistogramData,
    filters: Filter[],
  ): Promise<Foreground<HistogramData>> {
    const { tableName, bridge } = this.options;
    const { name: col } = this.column;
    const { checkFinite } = this;
    const { bins: bars, min, max, isDiscrete } = unfiltered;

    const [bins, rows] = await Promise.all([
      isDiscrete
        ? fetchDiscreteBins(
            tableName,
            col,
            bars.map((bar) => binBounds(bar)[0]),
            filters,
            bridge,
            checkFinite,
          )
        : fetchHistogramBins(
            tableName,
            col,
            min,
            max,
            bars.length,
            filters,
            bridge,
            checkFinite,
            bars,
          ),
      fetchColumnStats(tableName, col, filters, bridge, checkFinite),
    ]);

    const { count, nullCount, median, distinctCount, nonFiniteCount } = rows;
    return {
      data: {
        ...unfiltered,
        bins,
        nullCount,
        total: count + nullCount,
        median,
        distinctCount,
        nonFiniteCount,
      },
      stats: this.typeStats(rows),
    };
  }

  /** @internal */
  protected typeStats(rows: HistogramData | ColumnStats): TypeStats<NumericColumnStats> {
    const { min, max, median, distinctCount, nonFiniteCount = 0 } = rows;
    return {
      kind: 'numeric',
      min: min === null || isNaN(min) ? null : min,
      max: max === null || isNaN(max) ? null : max,
      median,
      distinctCount,
      nonFiniteCount,
    };
  }

  // =========================================
  // Axis Labels (numeric-specific)
  // =========================================

  /**
   * Draw axis labels (min/max always visible, hover stats shown via tooltip)
   */
  protected drawAxisLabels(): void {
    if (!this.data) return;

    const maxX =
      this.data.nullCount > 0 ? this.nullBarArea.x - LAYOUT.nullBarGap : this.width - PADDING.right;

    // Handle single value case - show centered label instead of "X – X"
    if (this.data.isSingleValue) {
      const ctx = this.ctx;
      const labelY = this.height - 3;
      ctx.font = FONTS.axis;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = this.colors.axisText;
      ctx.textAlign = 'center';
      const label = formatAxisValue(this.data.min);
      const centerX = this.chartArea.x + this.chartArea.width / 2;
      ctx.fillText(label, centerX, labelY);
    }
    // Handle discrete bins - show first and last value labels
    else if (this.data.isDiscrete && this.data.bins.length > 0) {
      const firstBin = this.data.bins[0]!;
      const lastBin = this.data.bins[this.data.bins.length - 1]!;
      this.drawMinMaxLabels(formatAxisValue(firstBin.x0), formatAxisValue(lastBin.x0), maxX);
    }
    // Normal continuous case: min on left, max on right
    else {
      this.drawMinMaxLabels(formatAxisValue(this.data.min), formatAxisValue(this.data.max), maxX);
    }

    // Draw null symbol if nulls exist
    if (this.data.nullCount > 0) {
      this.drawNullSymbol();
    }
  }

  // =========================================
  // Bin/Brush Range Formatting (numeric-specific)
  // =========================================

  /**
   * Format a single bin's range for hover/selection stats
   */
  protected formatBinRange(binIndex: number): string {
    if (!this.data) return '';
    const bin = this.data.bins[binIndex];
    if (!bin) return '';

    return this.formatBrushRange(binIndex, binIndex);
  }

  /**
   * Format a brush range spanning startIdx to endIdx
   */
  protected formatBrushRange(startIdx: number, endIdx: number): string {
    if (!this.data) return '';
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];
    if (!startBin || !endBin) return '';

    // Show single value without range for single-value or discrete columns,
    // and for a bar of one whole number
    return this.data.isSingleValue ||
      this.data.isDiscrete ||
      (this.data.isWholeNumbers && holdsOneValue(startBin, endBin))
      ? formatAxisValue(startBin.x0)
      : `${formatAxisValue(startBin.x0)} – ${formatAxisValue(endBin.x1)}`;
  }

  // =========================================
  // Filter Emission (numeric-specific)
  // =========================================

  /**
   * Emit a range filter based on current brush bin indices
   */
  protected emitBrushFilter(): void {
    if (!this.data) return;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];

    if (startBin && endBin) {
      if (this.data.isDiscrete) {
        // Discrete: use point/set filters for exact value matching
        if (startIdx === endIdx) {
          this.emitFilter({
            column: this.column.name,
            type: 'point',
            value: binBounds(startBin)[0],
          });
        } else {
          this.emitFilter({
            column: this.column.name,
            type: 'set',
            values: this.data.bins.slice(startIdx, endIdx + 1).map((bin) => binBounds(bin)[0]),
          });
        }
      } else {
        // Continuous: use range filter. Bars of whole numbers end at a number
        // they hold, as the last bar of any column does.
        const isLastBin = endIdx === this.data.bins.length - 1;
        const [min] = binBounds(startBin);
        const [, max] = binBounds(endBin);
        const { name: column } = this.column;
        this.emitFilter(
          this.data.isWholeNumbers && min === max
            ? { column, type: 'point', value: min }
            : {
                column,
                type: 'range',
                min,
                max,
                ...((isLastBin || this.data.isWholeNumbers) && { maxInclusive: true }),
              },
        );
      }
    }
  }

  // =========================================
  // Filter → Visual State Sync (Numeric)
  // =========================================

  /** @internal */
  protected barsOfFilter(filter: Filter, data: HistogramData): [number, number] | null {
    switch (filter.type) {
      case 'range':
        return barsOfRange(filter, data);
      case 'point': {
        // A value that is no finite number is on no bar, so none stays selected.
        const value = numberOnAxis(filter.value);
        const only = { min: value, max: value, maxInclusive: true };
        return Number.isFinite(Number(value)) ? barsOfRange(only, data) : null;
      }
      case 'set':
        // Discrete histograms emit set filters for multi-bin brush selections
        return barsOfSet(filter, data);
      default:
        return null;
    }
  }
}
