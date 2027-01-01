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
import { DataTableError, QueryError } from '../../core/errors';
import type { ColumnSchema, Filter } from '../../core/types';
import type { RangeFilter } from '../../filters/FilterTypes';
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
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';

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

/** Whether the bins from `first` to `last` hold one value between them. */
function holdsOneValue(first: HistogramBin, last: HistogramBin): boolean {
  return binBounds(first)[0] === binBounds(last)[1];
}

/** The smallest and largest value of some rows, or nulls when there is none. */
type ValueRange = Pick<ColumnStats, 'min' | 'max'>;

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
  /** Cached initial (unfiltered) data for ghost background */
  private initialData: HistogramData | null = null;
  /** The bridge's `dataVersion` as `initialData` was asked for */
  private initialDataVersion: number | undefined;
  /** In-flight promise for initial data fetch (prevents duplicate concurrent fetches) */
  private initialDataPromise: Promise<void> | null = null;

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

  /**
   * Ensure initialData is cached (unfiltered fetch).
   * Returns immediately if already cached. Deduplicates concurrent calls.
   */
  private async ensureInitialData(seq: number): Promise<boolean> {
    if (this.initialData) return true;

    if (!this.initialDataPromise) {
      const maxBins = this.options.maxBins ?? 15;
      const { tableName, bridge } = this.options;
      const version = bridge.dataVersion;
      const col = this.column.name;

      this.initialDataPromise = fetchHistogramData(
        tableName,
        col,
        maxBins,
        [],
        bridge,
        this.checkFinite,
        this.wholeNumbers,
      )
        .then((data) => {
          this.initialData = data;
          this.initialDataVersion = version;
        })
        .finally(() => {
          this.initialDataPromise = null;
        });
    }

    await this.initialDataPromise;
    if (seq !== this.fetchSequence || this.destroyed) return false;

    return true;
  }

  /**
   * Fetch foreground data aligned to the cached initialData bin structure.
   * Uses the same bin edges/discrete values as initial so bars line up.
   *
   * `rows` is the range of the rows that pass the filters, for the stats:
   * `data` keeps the unfiltered range, which the axis is drawn from.
   */
  private async fetchAlignedForeground(
    filters: Filter[],
    seq: number,
  ): Promise<{ data: HistogramData; rows?: ValueRange } | null> {
    const initial = this.initialData!;
    const { tableName, bridge } = this.options;
    const col = this.column.name;
    const checkFinite = this.checkFinite;

    // Handle edge cases: no bins in initial data
    if (initial.bins.length === 0) {
      const maxBins = this.options.maxBins ?? 15;
      return {
        data: await fetchHistogramData(
          tableName,
          col,
          maxBins,
          filters,
          bridge,
          checkFinite,
          this.wholeNumbers,
        ),
      };
    }

    if (initial.isDiscrete) {
      const discreteVals = initial.bins.map((b) => binBounds(b)[0]);
      const [fgDiscreteBins, fgStats] = await Promise.all([
        fetchDiscreteBins(tableName, col, discreteVals, filters, bridge, checkFinite),
        fetchColumnStats(tableName, col, filters, bridge, checkFinite),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      return {
        data: {
          bins: fgDiscreteBins,
          nullCount: fgStats.nullCount,
          min: initial.min,
          max: initial.max,
          total: fgStats.count + fgStats.nullCount,
          isSingleValue: initial.isSingleValue,
          isDiscrete: true,
          median: fgStats.median,
          distinctCount: fgStats.distinctCount,
          nonFiniteCount: fgStats.nonFiniteCount,
        },
        rows: fgStats,
      };
    } else {
      const [fgBins, fgStats] = await Promise.all([
        fetchHistogramBins(
          tableName,
          col,
          initial.min,
          initial.max,
          initial.bins.length,
          filters,
          bridge,
          checkFinite,
          initial.bins,
        ),
        fetchColumnStats(tableName, col, filters, bridge, checkFinite),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      return {
        data: {
          bins: fgBins,
          nullCount: fgStats.nullCount,
          min: initial.min,
          max: initial.max,
          total: fgStats.count + fgStats.nullCount,
          isSingleValue: initial.isSingleValue,
          isDiscrete: false,
          isWholeNumbers: initial.isWholeNumbers,
          median: fgStats.median,
          distinctCount: fgStats.distinctCount,
          nonFiniteCount: fgStats.nonFiniteCount,
        },
        rows: fgStats,
      };
    }
  }

  /**
   * Fetch histogram data from DuckDB.
   *
   * Two-branch crossfilter pattern:
   * A) No filters: simple fetch, cache as initialData
   * B) Any filter active: ghost = initialData, foreground = allFilters
   */
  async fetchData(): Promise<void> {
    if (this.destroyed) return;

    const seq = ++this.fetchSequence;

    // Only reset brush/selection on initial load, not on filter updates
    if (!this.isFilterUpdate) {
      this.resetBrush();
      this.selectedBin = null;
      this.selectedNull = false;
    }

    try {
      const allFilters = this.options.filters;
      const hasAnyFilter = allFilters.length > 0;
      let rows: ValueRange | undefined;

      if (hasAnyFilter) {
        // Any filter active → show ghost (initialData) behind filtered foreground
        if (!(await this.ensureInitialData(seq))) return;

        const foreground = await this.fetchAlignedForeground(allFilters, seq);
        if (!foreground) return;

        this.backgroundData = this.initialData;
        this.data = foreground.data;
        rows = foreground.rows;
      } else {
        // Branch A: no filters → draw the unfiltered data held from before
        // them, or simple fetch, cache initial
        const maxBins = this.options.maxBins ?? 15;
        const version = this.options.bridge.dataVersion;
        const fetched = await (this.heldData(this.initialData, this.initialDataVersion) ??
          fetchHistogramData(
            this.options.tableName,
            this.column.name,
            maxBins,
            allFilters,
            this.options.bridge,
            this.checkFinite,
            this.wholeNumbers,
          ));
        if (seq !== this.fetchSequence || this.destroyed) return;
        this.data = fetched;
        this.backgroundData = null;
        this.initialData = this.data;
        this.initialDataVersion = version;
      }

      // Emit column stats for default stats display
      this.emitDefaultStats(rows);

      // Sync visual state from filter (e.g., panel-created range → brush overlay)
      if (this.isFilterUpdate || hasAnyFilter) {
        this.syncVisualStateFromFilter();
      }

      // Keep the committed-selection stats text in step with the synced
      // visual state (also clears it when this column's filter was removed).
      this.emitCommittedStats();

      this.render();
    } catch (error) {
      if (seq !== this.fetchSequence || this.destroyed) return; // Stale or torn down — drop
      const typed =
        error instanceof DataTableError
          ? error
          : new QueryError(error instanceof Error ? error.message : String(error), {
              code: 'QUERY_RUNTIME',
              cause: error,
            });
      this.options.onError?.(typed, {
        columnName: this.column.name,
        stage: 'fetch',
      });
      this.showFetchFailed();
    }
  }

  /**
   * Emit computed column stats via onDefaultStatsChange callback.
   * Uses backgroundData (unfiltered) for totalRows when available, and the
   * range of the rows that pass the filters, `rows`, which `data` lacks when
   * its bars are aligned to the unfiltered ones.
   */
  private emitDefaultStats(rows?: ValueRange): void {
    if (!this.data || !this.options.onDefaultStatsChange) return;

    const bgTotal = this.backgroundData?.total ?? null;
    const { min, max } = rows ?? this.data;
    const stats: NumericColumnStats = {
      kind: 'numeric',
      totalRows: bgTotal ?? this.data.total,
      nonNullCount: this.data.total - this.data.nullCount,
      nullCount: this.data.nullCount,
      filteredTotalRows: bgTotal !== null ? this.data.total : null,
      min: min === null || isNaN(min) ? null : min,
      max: max === null || isNaN(max) ? null : max,
      median: this.data.median,
      distinctCount: this.data.distinctCount,
      nonFiniteCount: this.data.nonFiniteCount ?? 0,
    };
    this.options.onDefaultStatsChange(stats);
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
          this.options.onFilterChange?.({
            column: this.column.name,
            type: 'point',
            value: binBounds(startBin)[0],
          });
        } else {
          this.options.onFilterChange?.({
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
        this.options.onFilterChange?.(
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

  protected override syncVisualStateFromFilter(): void {
    const filters = this.options.filters;
    const ownFilter = filters.find((f) => f.column === this.column.name);
    const data = this.backgroundData ?? this.data;

    if (!ownFilter || !data || data.bins.length === 0) {
      if (this.brushState.committed) {
        this.clearBrushStateOnly();
      }
      this.selectedBin = null;
      this.selectedNull = false;
      return;
    }

    switch (ownFilter.type) {
      case 'range':
        this.syncBrushFromNumericRange(ownFilter, data);
        break;
      case 'point': {
        // A value that is no number is on no bar, so none stays selected.
        const value = numberOnAxis(ownFilter.value);
        this.selectedNull = false;
        let found = false;
        for (let i = 0; i < data.bins.length; i++) {
          const [least, greatest] = binBounds(data.bins[i]!);
          // A discrete bin holds its one value, and one of whole numbers its
          // last. A continuous one leaves its end out, except the last bin.
          const closed = least === greatest || data.isWholeNumbers || i === data.bins.length - 1;
          const end = compareNumbers(value, greatest);
          if (compareNumbers(value, least) >= 0 && (closed ? end <= 0 : end < 0)) {
            this.setBrushFromBinRange(i, i);
            found = true;
            break;
          }
        }
        if (!found) {
          if (this.brushState.committed) this.clearBrushStateOnly();
          this.selectedBin = null;
        }
        break;
      }
      case 'set': {
        // Discrete histograms emit set filters for multi-bin brush selections
        const values = ownFilter.values.map(numberOnAxis);
        if (values.length > 0) {
          let minIdx = Infinity;
          let maxIdx = -Infinity;
          for (const val of values) {
            for (let i = 0; i < data.bins.length; i++) {
              if (compareNumbers(val, binBounds(data.bins[i]!)[0]) === 0) {
                minIdx = Math.min(minIdx, i);
                maxIdx = Math.max(maxIdx, i);
                break;
              }
            }
          }
          if (minIdx <= maxIdx && minIdx !== Infinity) {
            this.setBrushFromBinRange(minIdx, maxIdx);
          } else {
            if (this.brushState.committed) this.clearBrushStateOnly();
            this.selectedBin = null;
            this.selectedNull = false;
          }
        }
        break;
      }
      case 'null':
        this.clearBrushStateOnly();
        this.selectedBin = null;
        this.selectedNull = true;
        break;
      case 'not-null':
        this.selectedNull = false;
        this.selectedBin = null;
        if (data.bins.length > 0) {
          this.setBrushFromBinRange(0, data.bins.length - 1);
        }
        break;
      default:
        if (this.brushState.committed) this.clearBrushStateOnly();
        this.selectedBin = null;
        this.selectedNull = false;
        break;
    }
  }

  private syncBrushFromNumericRange(
    filter: RangeFilter,
    { bins, isWholeNumbers = false }: HistogramData,
  ): void {
    const min = numberOnAxis(filter.min);
    const max = numberOnAxis(filter.max);
    const filterMin = Number.isFinite(Number(min)) ? min : -Infinity;
    const filterMax = Number.isFinite(Number(max)) ? max : Infinity;

    let startIdx = -1;
    let endIdx = -1;

    for (let i = 0; i < bins.length; i++) {
      const [least, greatest] = binBounds(bins[i]!);
      const fromMin = compareNumbers(greatest, filterMin);
      const toMax = compareNumbers(least, filterMax);
      // A bar of whole numbers holds both its ends, so one that meets a bound
      // the filter takes in has a number it keeps.
      if (
        (fromMin > 0 || (isWholeNumbers && fromMin === 0 && !filter.minExclusive)) &&
        (toMax < 0 || (isWholeNumbers && toMax === 0 && filter.maxInclusive === true))
      ) {
        if (startIdx === -1) startIdx = i;
        endIdx = i;
      }
    }

    if (startIdx >= 0 && endIdx >= 0) {
      this.setBrushFromBinRange(startIdx, endIdx);
    } else {
      if (this.brushState.committed) this.clearBrushStateOnly();
      this.selectedBin = null;
      this.selectedNull = false;
    }
  }
}
