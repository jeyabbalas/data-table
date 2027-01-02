/**
 * IntervalHistogram - Canvas-based histogram visualization for INTERVAL columns
 *
 * Extends SharedHistogramBase with interval-specific:
 * - Data fetching (numeric equal-width binning on total-seconds scale)
 * - Axis label formatting (compact interval notation: "1d 2h 30m")
 * - Filter emission (range filters with INTERVAL SQL values)
 * - Bin range formatting
 */

import type { ColumnSchema, Filter } from '../../core/types';
import type { RangeFilter } from '../../filters/FilterTypes';
import type { IntervalColumnStats } from '../../statistics/ColumnStatsTypes';
import type { VisualizationOptions } from '../BaseVisualization';
import {
  fetchIntervalHistogramData,
  fetchIntervalColumnStats,
  fetchIntervalNumericBins,
  intervalBrushFilter,
  intervalFilterBars,
  intervalStatsText,
  secondsToIntervalString,
} from './IntervalHistogramData';
import type { IntervalHistogramData } from './IntervalHistogramData';
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';
import type { Foreground, TypeStats } from './SharedHistogramBase';

/** The stats of some rows: their smallest and largest interval, or nulls when there is none. */
type IntervalStats = Awaited<ReturnType<typeof fetchIntervalColumnStats>>;

// =========================================
// IntervalHistogram Class
// =========================================

/**
 * Histogram for DuckDB `interval` columns (durations). Displays bins by
 * duration unit (seconds, minutes, hours, days, ...) auto-selected from the
 * value range. Brush emits {@link RangeFilter} entries with
 * `valueType: 'interval'` so SQL generation prefixes the literals with
 * `INTERVAL`.
 */
export class IntervalHistogram extends SharedHistogramBase<IntervalHistogramData> {
  constructor(container: HTMLElement, column: ColumnSchema, options: VisualizationOptions) {
    super(container, column, options);
  }

  // =========================================
  // Data Fetching
  // =========================================

  /** @internal */
  protected fetchBars(filters: Filter[]): Promise<IntervalHistogramData> {
    const { tableName, bridge, maxBins } = this.options;
    return fetchIntervalHistogramData(tableName, this.column.name, filters, bridge, maxBins ?? 15);
  }

  /** @internal */
  protected async fetchAlignedForeground(
    unfiltered: IntervalHistogramData,
    filters: Filter[],
  ): Promise<Foreground<IntervalHistogramData>> {
    const { tableName, bridge } = this.options;
    const { name: col } = this.column;
    const { bins: bars, minSeconds, maxSeconds } = unfiltered;

    const [bins, rows] = await Promise.all([
      // Bars are laid out over a range, so there is one
      fetchIntervalNumericBins(
        tableName,
        col,
        bars.length,
        minSeconds!,
        maxSeconds!,
        filters,
        bridge,
      ),
      fetchIntervalColumnStats(tableName, col, filters, bridge),
    ]);

    const { count, nullCount, medianSeconds } = rows;
    return {
      data: { ...unfiltered, bins, nullCount, total: count + nullCount, medianSeconds },
      stats: this.typeStats(rows),
    };
  }

  /** @internal */
  protected typeStats(rows: IntervalHistogramData | IntervalStats): TypeStats<IntervalColumnStats> {
    return { kind: 'interval', ...intervalStatsText(rows) };
  }

  // =========================================
  // Axis Labels (interval-specific)
  // =========================================

  /**
   * Draw axis labels with compact interval notation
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
      const label = secondsToIntervalString(this.data.bins[0]!.binStartSeconds);
      const centerX = this.chartArea.x + this.chartArea.width / 2;
      ctx.fillText(label, centerX, labelY);
    } else if (this.data.bins.length > 0) {
      const firstBin = this.data.bins[0]!;
      const lastBin = this.data.bins[this.data.bins.length - 1]!;
      const minLabel = secondsToIntervalString(firstBin.binStartSeconds);
      const maxLabel = secondsToIntervalString(lastBin.binEndSeconds);
      this.drawMinMaxLabels(minLabel, maxLabel, maxX);
    }

    // Draw null symbol if nulls exist
    if (this.data.nullCount > 0) {
      this.drawNullSymbol();
    }
  }

  // =========================================
  // Bin/Brush Range Formatting (interval-specific)
  // =========================================

  /**
   * Format a single bin's range for hover/selection stats
   */
  protected formatBinRange(binIndex: number): string {
    if (!this.data) return '';
    const bin = this.data.bins[binIndex];
    if (!bin) return '';

    if (this.data.isSingleValue) {
      return secondsToIntervalString(bin.binStartSeconds);
    }

    return `${secondsToIntervalString(bin.binStartSeconds)} \u2013 ${secondsToIntervalString(bin.binEndSeconds)}`;
  }

  /**
   * Format a brush range spanning startIdx to endIdx
   */
  protected formatBrushRange(startIdx: number, endIdx: number): string {
    if (!this.data) return '';
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];
    if (!startBin || !endBin) return '';

    if (startIdx === endIdx) {
      return this.formatBinRange(startIdx);
    }

    return `${secondsToIntervalString(startBin.binStartSeconds)} \u2013 ${secondsToIntervalString(endBin.binEndSeconds)}`;
  }

  // =========================================
  // Filter Emission (interval-specific)
  // =========================================

  /**
   * Emit a range filter based on current brush bin indices: the filter
   * `intervalBrushFilter` writes from the unfiltered bars' values, which
   * matches exactly the brushed bars' rows (for a column mixing months with
   * days, as near as DuckDB's 30-day months allow). A brush over bars holding
   * no value writes none: the brush, and any filter it had, go.
   */
  protected emitBrushFilter(): void {
    const data = this.backgroundData ?? this.data;
    if (!data) return;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    if (!data.bins[startIdx] || !data.bins[endIdx]) return;

    const filter = intervalBrushFilter(this.column.name, data.bins, startIdx, endIdx);
    if (filter) {
      this.emitFilter(filter);
    } else {
      this.clearBrush();
    }
  }

  // =========================================
  // Filter → Visual State Sync (Interval-aware)
  // =========================================

  /** @internal */
  protected barsOfFilter(filter: Filter, data: IntervalHistogramData): [number, number] | null {
    // The bars holding values the filter's range meets: a brush's own
    // filter restores exactly its bars.
    return filter.type === 'range' ? intervalFilterBars(filter, data.bins) : null;
  }
}
