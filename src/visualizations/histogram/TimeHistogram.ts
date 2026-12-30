/**
 * TimeHistogram - Canvas-based histogram visualization for TIME columns
 *
 * Extends SharedHistogramBase with time-specific:
 * - Data fetching (interval detection, numeric binning fallback)
 * - Axis label formatting (12-hour time format)
 * - Filter emission (time string range filters)
 * - Bin range formatting
 */

import { isTimeWithTimeZone } from '../../core/duckdbType';
import { DataTableError, QueryError } from '../../core/errors';
import type { ColumnSchema, Filter } from '../../core/types';
import type { RangeFilter } from '../../filters/FilterTypes';
import type { TimeColumnStats } from '../../statistics/ColumnStatsTypes';
import type { VisualizationOptions } from '../BaseVisualization';
import {
  formatTimeOnlyLabel,
  formatTimeOnlyLabelNumeric,
  formatTimeOnlyRange,
  formatTimeOnlyRangeNumeric,
} from './DateFormatters';
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';
import {
  fetchTimeHistogramData,
  secondsToTimeString,
  fetchTimeStats,
  fetchTimeHistogramBins,
  fetchTimeNumericBins,
  SECONDS_PER_DAY,
} from './TimeHistogramData';
import type { TimeHistogramData } from './TimeHistogramData';

/** The smallest and largest time of some rows, or nulls when there is none. */
type ValueRange = Pick<TimeHistogramData, 'minSeconds' | 'maxSeconds'>;

// =========================================
// TimeHistogram Class
// =========================================

/**
 * Time-of-day histogram for `time` columns. Bins clock values across a
 * 24-hour cycle; tick labels render as `HH:mm` strings. Same brush /
 * crossfilter contract as {@link Histogram}.
 */
export class TimeHistogram extends SharedHistogramBase<TimeHistogramData> {
  /** Cached initial (unfiltered) data for ghost background */
  private initialData: TimeHistogramData | null = null;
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
   * Ensure initialData is cached (unfiltered fetch).
   * Deduplicates concurrent calls.
   */
  private async ensureInitialData(seq: number): Promise<boolean> {
    if (this.initialData) return true;

    if (!this.initialDataPromise) {
      const maxBins = this.options.maxBins ?? 15;
      const { tableName, bridge } = this.options;
      const version = bridge.dataVersion;
      const { name: col, originalType } = this.column;

      this.initialDataPromise = fetchTimeHistogramData(
        tableName,
        col,
        [],
        bridge,
        maxBins,
        originalType,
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
   *
   * `rows` is the range of the rows that pass the filters, for the stats:
   * `data` keeps the unfiltered range, which the axis is drawn from.
   */
  private async fetchAlignedForeground(
    filters: Filter[],
    seq: number,
  ): Promise<{ data: TimeHistogramData; rows?: ValueRange } | null> {
    const initial = this.initialData!;
    const { tableName, bridge } = this.options;
    const { name: col, originalType } = this.column;

    if (initial.bins.length === 0) {
      const maxBins = this.options.maxBins ?? 15;
      return {
        data: await fetchTimeHistogramData(tableName, col, filters, bridge, maxBins, originalType),
      };
    }

    if (initial.isNumericBinning && initial.minSeconds !== null && initial.maxSeconds !== null) {
      const [fgBins, fgStats] = await Promise.all([
        fetchTimeNumericBins(
          tableName,
          col,
          initial.bins.length,
          initial.minSeconds,
          initial.maxSeconds,
          filters,
          bridge,
        ),
        fetchTimeStats(tableName, col, filters, bridge, originalType),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      return {
        data: {
          bins: fgBins,
          nullCount: fgStats.nullCount,
          minSeconds: initial.minSeconds,
          maxSeconds: initial.maxSeconds,
          total: fgStats.count + fgStats.nullCount,
          interval: initial.interval,
          isSingleValue: initial.isSingleValue,
          isNumericBinning: true,
        },
        rows: fgStats,
      };
    } else {
      const [rawFgBins, fgStats] = await Promise.all([
        fetchTimeHistogramBins(tableName, col, initial.interval, filters, bridge),
        fetchTimeStats(tableName, col, filters, bridge, originalType),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      // Align foreground bins to initial bin structure so indices match for ghost rendering
      const fgBinMap = new Map<number, number>();
      for (const bin of rawFgBins) {
        fgBinMap.set(bin.binStartSeconds, bin.count);
      }
      const fgBins = initial.bins.map((bgBin) => ({
        binStartSeconds: bgBin.binStartSeconds,
        binEndSeconds: bgBin.binEndSeconds,
        count: fgBinMap.get(bgBin.binStartSeconds) ?? 0,
      }));

      return {
        data: {
          bins: fgBins,
          nullCount: fgStats.nullCount,
          minSeconds: initial.minSeconds,
          maxSeconds: initial.maxSeconds,
          total: fgStats.count + fgStats.nullCount,
          interval: initial.interval,
          isSingleValue: initial.isSingleValue,
          isNumericBinning: false,
        },
        rows: fgStats,
      };
    }
  }

  /**
   * Fetch time histogram data from DuckDB.
   *
   * Two-branch crossfilter pattern:
   * A) No filters: simple fetch, cache as initialData
   * B) Any filter active: ghost = initialData, foreground = allFilters
   */
  async fetchData(): Promise<void> {
    if (this.destroyed) return;

    const seq = ++this.fetchSequence;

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
          fetchTimeHistogramData(
            this.options.tableName,
            this.column.name,
            allFilters,
            this.options.bridge,
            maxBins,
            this.column.originalType,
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
      if (seq !== this.fetchSequence || this.destroyed) return;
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
   * Emit computed column stats via onDefaultStatsChange callback, with the
   * range of the rows that pass the filters, `rows`, which `data` lacks when
   * its bars are aligned to the unfiltered ones.
   */
  private emitDefaultStats(rows?: ValueRange): void {
    if (!this.data || !this.options.onDefaultStatsChange) return;

    const bgTotal = this.backgroundData?.total ?? null;
    const { minSeconds, maxSeconds } = rows ?? this.data;
    const stats: TimeColumnStats = {
      kind: 'time',
      totalRows: bgTotal ?? this.data.total,
      nonNullCount: this.data.total - this.data.nullCount,
      nullCount: this.data.nullCount,
      filteredTotalRows: bgTotal !== null ? this.data.total : null,
      minSeconds,
      maxSeconds,
    };
    this.options.onDefaultStatsChange(stats);
  }

  // =========================================
  // Axis Labels (time-specific)
  // =========================================

  /**
   * Draw axis labels with human-readable time format
   */
  protected drawAxisLabels(): void {
    if (!this.data) return;

    const maxX =
      this.data.nullCount > 0 ? this.nullBarArea.x - LAYOUT.nullBarGap : this.width - PADDING.right;

    // Handle single value case
    if (this.data.isSingleValue && this.data.bins.length > 0) {
      const ctx = this.ctx;
      const labelY = this.height - 3;
      ctx.font = FONTS.axis;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = this.colors.axisText;
      ctx.textAlign = 'center';
      // The value itself: a bar for 24:00:00 starts a little before it.
      const value = this.data.minSeconds ?? this.data.bins[0]!.binStartSeconds;
      const label = this.data.isNumericBinning
        ? formatTimeOnlyLabelNumeric(value)
        : formatTimeOnlyLabel(value, this.data.interval);
      const centerX = this.chartArea.x + this.chartArea.width / 2;
      ctx.fillText(label, centerX, labelY);
    } else if (this.data.bins.length > 0) {
      const firstBin = this.data.bins[0]!;
      const lastBin = this.data.bins[this.data.bins.length - 1]!;

      const minLabel = this.data.isNumericBinning
        ? formatTimeOnlyLabelNumeric(firstBin.binStartSeconds)
        : formatTimeOnlyLabel(firstBin.binStartSeconds, this.data.interval);
      const maxLabel = this.data.isNumericBinning
        ? formatTimeOnlyLabelNumeric(lastBin.binEndSeconds)
        : formatTimeOnlyLabel(lastBin.binStartSeconds, this.data.interval);
      this.drawMinMaxLabels(minLabel, maxLabel, maxX);
    }

    // Draw null symbol if nulls exist
    if (this.data.nullCount > 0) {
      this.drawNullSymbol();
    }
  }

  // =========================================
  // Bin/Brush Range Formatting (time-specific)
  // =========================================

  /**
   * Format a single bin's range for hover/selection stats
   */
  protected formatBinRange(binIndex: number): string {
    if (!this.data) return '';
    const bin = this.data.bins[binIndex];
    if (!bin) return '';

    return this.data.isNumericBinning
      ? formatTimeOnlyRangeNumeric(bin.binStartSeconds, bin.binEndSeconds)
      : formatTimeOnlyRange(bin.binStartSeconds, bin.binEndSeconds, this.data.interval);
  }

  /**
   * Format a brush range spanning startIdx to endIdx
   */
  protected formatBrushRange(startIdx: number, endIdx: number): string {
    if (!this.data) return '';
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];
    if (!startBin || !endBin) return '';

    if (this.data.isNumericBinning) {
      return startIdx === endIdx
        ? formatTimeOnlyRangeNumeric(startBin.binStartSeconds, startBin.binEndSeconds)
        : formatTimeOnlyRangeNumeric(startBin.binStartSeconds, endBin.binEndSeconds);
    } else {
      return startIdx === endIdx
        ? formatTimeOnlyRange(startBin.binStartSeconds, startBin.binEndSeconds, this.data.interval)
        : `${formatTimeOnlyLabel(startBin.binStartSeconds, this.data.interval)} – ${formatTimeOnlyLabel(endBin.binStartSeconds, this.data.interval)}`;
    }
  }

  // =========================================
  // Filter Emission (time-specific)
  // =========================================

  /**
   * Emit a range filter based on current brush bin indices.
   *
   * The bounds are whole seconds. The last bar's upper bound is one no value
   * exceeds, taken in with `<=`: its end rounded up, so that a maximum of
   * `20:00:00.7` is the bound `'20:00:01'`, and `24:00:00` at the end of the
   * day, which the day's last bar holds. Any other bound is a bar's edge
   * rounded down, which for equal-width bars (numeric binning) drops the
   * edge's fraction of a second, so a value within it is filtered as though
   * it were in the neighbouring bar, as it always was.
   *
   * On a TIME WITH TIME ZONE column the filter compares the time of day
   * (`valueType: 'time'`), as the bars place values; compared as TIME WITH
   * TIME ZONE, the bounds would take the session time zone's offset and rows
   * would compare by instant.
   */
  protected emitBrushFilter(): void {
    if (!this.data) return;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];

    if (startBin && endBin) {
      const isLastBin = endIdx === this.data.bins.length - 1;
      // Equal-width bars end at the column's maximum, which the last bar
      // holds; interval bars end on whole seconds, and the only value one can
      // hold at its end is 24:00:00, in the day's last bar.
      const maxInclusive = this.data.isNumericBinning
        ? isLastBin
        : endBin.binEndSeconds >= SECONDS_PER_DAY;
      const maxSeconds = isLastBin
        ? Math.min(Math.ceil(endBin.binEndSeconds), SECONDS_PER_DAY)
        : endBin.binEndSeconds;
      this.options.onFilterChange?.({
        column: this.column.name,
        type: 'range',
        min: secondsToTimeString(startBin.binStartSeconds),
        max: secondsToTimeString(maxSeconds),
        ...(maxInclusive && { maxInclusive: true }),
        ...(isTimeWithTimeZone(this.column.originalType) && { valueType: 'time' as const }),
      });
    }
  }

  // =========================================
  // Time-specific Public Methods
  // =========================================

  /**
   * Get data min/max for display purposes
   */
  public getMinMaxDisplay(): { min: string; max: string } | null {
    if (!this.data || this.data.minSeconds === null || this.data.maxSeconds === null) {
      return null;
    }
    return {
      min: secondsToTimeString(this.data.minSeconds),
      max: secondsToTimeString(this.data.maxSeconds),
    };
  }

  // =========================================
  // Filter → Visual State Sync (Time-aware)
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
        this.syncBrushFromTimeRangeFilter(ownFilter, data.bins);
        break;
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

  /**
   * Parse a time string (HH:MM:SS or HH:MM) to seconds from midnight.
   */
  private parseTimeToSeconds(value: string | number | Date): number {
    if (typeof value === 'number') return value;
    const str = String(value);
    const parts = str.split(':');
    const hours = parseInt(parts[0] ?? '0', 10);
    const minutes = parseInt(parts[1] ?? '0', 10);
    const seconds = parseFloat(parts[2] ?? '0');
    return hours * 3600 + minutes * 60 + seconds;
  }

  private syncBrushFromTimeRangeFilter(
    filter: RangeFilter,
    bins: { binStartSeconds: number; binEndSeconds: number }[],
  ): void {
    // A TIME WITH TIME ZONE range without `valueType: 'time'` (one added with
    // `addFilter`) compares instants, not the times of day the bars stand
    // for, so no run of bars is what it keeps: draw no brush. The bars'
    // filtered counts still show what it matched.
    if (filter.valueType !== 'time' && isTimeWithTimeZone(this.column.originalType)) {
      if (this.brushState.committed) this.clearBrushStateOnly();
      this.selectedBin = null;
      this.selectedNull = false;
      return;
    }

    const minIsOpen = typeof filter.min === 'number' && !Number.isFinite(filter.min);
    const maxIsOpen = typeof filter.max === 'number' && !Number.isFinite(filter.max);

    const filterMinSec = minIsOpen ? -Infinity : this.parseTimeToSeconds(filter.min);
    const filterMaxSec = maxIsOpen ? Infinity : this.parseTimeToSeconds(filter.max);

    let startIdx = -1;
    let endIdx = -1;

    for (let i = 0; i < bins.length; i++) {
      const bin = bins[i]!;
      if (bin.binEndSeconds > filterMinSec && bin.binStartSeconds < filterMaxSec) {
        if (startIdx === -1) startIdx = i;
        endIdx = i;
      }
    }

    if (startIdx >= 0 && endIdx >= 0) {
      this.selectedBin = null;
      this.selectedNull = false;
      this.brushState.committed = true;
      this.brushState.active = false;
      this.brushState.sliding = false;
      this.brushState.startBinIndex = startIdx;
      this.brushState.endBinIndex = endIdx;
    } else {
      if (this.brushState.committed) this.clearBrushStateOnly();
      this.selectedBin = null;
      this.selectedNull = false;
    }
  }
}
