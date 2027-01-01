/**
 * DateHistogram - Canvas-based histogram visualization for date/timestamp columns
 *
 * Extends SharedHistogramBase with date-specific:
 * - Data fetching (interval detection, DATE_TRUNC/numeric binning)
 * - Axis label formatting (context-aware date labels)
 * - Filter emission (ISO date string range filters)
 * - Bin range formatting
 */

import { DataTableError, QueryError } from '../../core/errors';
import type { ColumnSchema, Filter } from '../../core/types';
import type { RangeFilter } from '../../filters/FilterTypes';
import type { TemporalColumnStats } from '../../statistics/ColumnStatsTypes';
import type { VisualizationOptions } from '../BaseVisualization';
import {
  analyzeDateContext,
  formatDateLabel,
  formatDateRange,
  formatDateForType,
  formatDateRangeForType,
} from './DateFormatters';
import type { DateFormatContext } from './DateFormatters';
import {
  dateBrushFilter,
  fetchDateHistogramData,
  fetchDateStats,
  fetchDateHistogramBins,
  fetchDateNumericBins,
  isDateType,
} from './DateHistogramData';
import type { DateHistogramBin, DateHistogramData } from './DateHistogramData';
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';

/**
 * DuckDB's text for a date before year 1, `0044-03-15 (BC)`: a TIMESTAMP's
 * time, and a TIMESTAMP WITH TIME ZONE's offset (`+00`, `+05:30`), follow
 * the `(BC)`.
 */
const DUCKDB_BC_DATE =
  /^(\d{4,})-(\d{2})-(\d{2}) \(BC\)(?: (\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:([+-]\d{2})(?::?(\d{2}))?)?)?$/;

/** An astronomical year as ISO 8601 writes it: `2024`, `0000`, `-000043`, `+012000`. */
function isoYear(year: number): string {
  return year >= 0 && year <= 9999
    ? String(year).padStart(4, '0')
    : `${year < 0 ? '-' : '+'}${String(Math.abs(year)).padStart(6, '0')}`;
}

/**
 * Epoch milliseconds of a date filter's bound: a `Date`, or text such as the
 * brush or DuckDB writes. `new Date()` reads ISO 8601 text, so two of
 * DuckDB's forms are rewritten into it first. A year past 9999, written as
 * DuckDB reads it (`12000-01-01T00:00:00.000Z`), takes the sign and six
 * digits `toISOString` writes (`+012000-…`). A date before year 1,
 * `0044-03-15 (BC) 10:00:00`, becomes `-000043-03-15T10:00:00Z`: year Y BC is
 * year 1 − Y, as ISO 8601 counts a year 0, and a time without an offset is
 * UTC, as the bars are.
 */
function filterBoundMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const text = String(value);
  const bc = DUCKDB_BC_DATE.exec(text);
  if (bc) {
    const [, year, month, day, time = '00:00:00', offsetHours, offsetMinutes = '00'] = bc;
    const offset = offsetHours ? `${offsetHours}:${offsetMinutes}` : 'Z';
    return new Date(`${isoYear(1 - Number(year))}-${month}-${day}T${time}${offset}`).getTime();
  }
  return new Date(
    text.replace(/^(\d{5,6})-/, (_, year: string) => `+${year.padStart(6, '0')}-`),
  ).getTime();
}

/** What the clock shows at a bar's start, for its label. */
function clockStart(bin: DateHistogramBin): Date {
  return bin.clockStart ?? bin.binStart;
}

/** What the clock shows at a bar's end, for its label. */
function clockEnd(bin: DateHistogramBin): Date {
  return bin.clockEnd ?? bin.binEnd;
}

/**
 * What the labels can leave out, such as the year: from the first and last
 * value, by the clock that the first and last bar are named by.
 */
function formatContextOf({
  min,
  max,
  bins,
  interval,
}: DateHistogramData): DateFormatContext | null {
  const [first, last] = [bins[0], bins[bins.length - 1]];
  if (!min || !max || !first || !last) return null;
  const onClock = (date: Date, bin: DateHistogramBin): Date =>
    new Date(date.getTime() + clockStart(bin).getTime() - bin.binStart.getTime());
  const context = analyzeDateContext(onClock(min, first), onClock(max, last));
  // Hours run over a few days at most, which are clear without their year,
  // and with it a label has no hour: "Dec 31 '24" for every bar of a night.
  return interval === 'hour' ? { ...context, sameYear: true } : context;
}

/** The smallest and largest date of some rows, or nulls when the chart can draw none. */
type ValueRange = Pick<DateHistogramData, 'min' | 'max'>;

// =========================================
// DateHistogram Class
// =========================================

/**
 * Calendar-aware histogram for `date` and `timestamp` columns. Picks an
 * appropriate bin granularity (year / month / day / hour / minute) from the
 * value range and renders ticks as readable date labels. Same brush /
 * crossfilter contract as {@link Histogram}.
 */
export class DateHistogram extends SharedHistogramBase<DateHistogramData> {
  /** Date format context computed from data range */
  private formatContext: DateFormatContext | null = null;

  /** Cached initial (unfiltered) data for ghost background */
  private initialData: DateHistogramData | null = null;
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
      const col = this.column.name;

      this.initialDataPromise = fetchDateHistogramData(
        tableName,
        col,
        [],
        bridge,
        maxBins,
        undefined,
        this.column.originalType,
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
  ): Promise<{ data: DateHistogramData; rows?: ValueRange } | null> {
    const initial = this.initialData!;
    const { tableName, bridge } = this.options;
    const col = this.column.name;
    // What the unfiltered fetch found: whether every value of the column can
    // be drawn. Then the bins test no value, and the stats only MIN and MAX;
    // a column with values left out has its stats test each value at once.
    const allChartable =
      initial.nonFiniteCount === undefined ? undefined : initial.nonFiniteCount === 0;

    if (initial.bins.length === 0) {
      const maxBins = this.options.maxBins ?? 15;
      return {
        data: await fetchDateHistogramData(
          tableName,
          col,
          filters,
          bridge,
          maxBins,
          allChartable,
          this.column.originalType,
        ),
      };
    }

    if (initial.isNumericBinning && initial.min && initial.max) {
      const minMs = initial.min.getTime();
      const maxMs = initial.max.getTime();

      const [fgBins, fgStats] = await Promise.all([
        fetchDateNumericBins(
          tableName,
          col,
          initial.bins.length,
          minMs,
          maxMs,
          filters,
          bridge,
          allChartable,
          isDateType(this.column.originalType),
        ),
        fetchDateStats(tableName, col, filters, bridge, allChartable),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      return {
        data: {
          bins: fgBins,
          nullCount: fgStats.nullCount,
          min: initial.min,
          max: initial.max,
          total: fgStats.count + fgStats.nullCount,
          interval: initial.interval,
          isSingleValue: initial.isSingleValue,
          isNumericBinning: true,
          nonFiniteCount: fgStats.nonFiniteCount,
        },
        rows: fgStats,
      };
    } else {
      const [fgBins, fgStats] = await Promise.all([
        fetchDateHistogramBins(tableName, col, initial.bins, filters, bridge, allChartable),
        fetchDateStats(tableName, col, filters, bridge, allChartable),
      ]);
      if (seq !== this.fetchSequence || this.destroyed) return null;

      return {
        data: {
          bins: fgBins,
          nullCount: fgStats.nullCount,
          min: initial.min,
          max: initial.max,
          total: fgStats.count + fgStats.nullCount,
          interval: initial.interval,
          step: initial.step,
          isSingleValue: initial.isSingleValue,
          isNumericBinning: false,
          nonFiniteCount: fgStats.nonFiniteCount,
        },
        rows: fgStats,
      };
    }
  }

  /**
   * Fetch date histogram data from DuckDB.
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
          fetchDateHistogramData(
            this.options.tableName,
            this.column.name,
            allFilters,
            this.options.bridge,
            maxBins,
            undefined,
            this.column.originalType,
          ));
        if (seq !== this.fetchSequence || this.destroyed) return;
        this.data = fetched;
        this.backgroundData = null;
        this.initialData = this.data;
        this.initialDataVersion = version;
      }

      const layoutData = this.backgroundData ?? this.data;
      this.formatContext = layoutData && formatContextOf(layoutData);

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
      this.formatContext = null;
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
    const { min, max } = rows ?? this.data;
    const stats: TemporalColumnStats = {
      kind: 'temporal',
      totalRows: bgTotal ?? this.data.total,
      nonNullCount: this.data.total - this.data.nullCount,
      nullCount: this.data.nullCount,
      filteredTotalRows: bgTotal !== null ? this.data.total : null,
      min: min ? min.toISOString() : null,
      max: max ? max.toISOString() : null,
      nonFiniteCount: this.data.nonFiniteCount ?? 0,
    };
    this.options.onDefaultStatsChange(stats);
  }

  // =========================================
  // Axis Labels (date-specific)
  // =========================================

  /**
   * Draw axis labels with human-readable date format
   */
  protected drawAxisLabels(): void {
    if (!this.data || !this.formatContext) return;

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
      const label = this.formatBinLabel(this.data.bins[0]!);
      const centerX = this.chartArea.x + this.chartArea.width / 2;
      ctx.fillText(label, centerX, labelY);
    } else if (this.data.bins.length > 0 && this.data.min && this.data.max) {
      const firstBin = this.data.bins[0]!;
      const lastBin = this.data.bins[this.data.bins.length - 1]!;

      const minLabel = this.data.isNumericBinning
        ? formatDateForType(this.data.min, this.column.type)
        : this.formatBinLabel(firstBin);
      const maxLabel = this.data.isNumericBinning
        ? formatDateForType(this.data.max, this.column.type)
        : this.formatBinLabel(lastBin);
      this.drawMinMaxLabels(minLabel, maxLabel, maxX);
    }

    // Draw null symbol if nulls exist
    if (this.data.nullCount > 0) {
      this.drawNullSymbol();
    }
  }

  // =========================================
  // Bin/Brush Range Formatting (date-specific)
  // =========================================

  /**
   * Name a calendar bar by its start. The only bar of a column of one date is
   * named by that date in full, as no other label says its year.
   */
  private formatBinLabel(bin: DateHistogramBin): string {
    if (!this.data || !this.formatContext) return '';
    return this.data.isSingleValue && this.data.interval === 'day'
      ? formatDateForType(clockStart(bin), 'date')
      : formatDateLabel(clockStart(bin), this.data.interval, this.formatContext);
  }

  /**
   * Format a single bin's range for hover/selection stats
   */
  protected formatBinRange(binIndex: number): string {
    if (!this.data || !this.formatContext) return '';
    const bin = this.data.bins[binIndex];
    if (!bin) return '';

    if (this.data.isNumericBinning) {
      return formatDateRangeForType(bin.binStart, bin.binEnd, this.column.type);
    }
    return this.data.isSingleValue && this.data.interval === 'day'
      ? this.formatBinLabel(bin)
      : formatDateRange(clockStart(bin), clockEnd(bin), this.data.interval, this.formatContext);
  }

  /**
   * Format a brush range spanning startIdx to endIdx
   */
  protected formatBrushRange(startIdx: number, endIdx: number): string {
    if (!this.data || !this.formatContext) return '';
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];
    if (!startBin || !endBin) return '';

    if (startIdx === endIdx) return this.formatBinRange(startIdx);
    if (this.data.isNumericBinning) {
      return formatDateRangeForType(startBin.binStart, endBin.binEnd, this.column.type);
    }
    // Bars of a unit are named by it, "Jan – Mar". Those of several are not,
    // so the range ends where the last one does: "10am - 2pm".
    const { interval, step = 1 } = this.data;
    return step > 1 && this.formatContext
      ? formatDateRange(clockStart(startBin), clockEnd(endBin), interval, this.formatContext)
      : `${this.formatBinLabel(startBin)} – ${this.formatBinLabel(endBin)}`;
  }

  // =========================================
  // Filter Emission (date-specific)
  // =========================================

  /**
   * Emit a range filter based on current brush bin indices: bounds that
   * DuckDB reads and the column's type holds (see `dateBrushFilter`).
   */
  protected emitBrushFilter(): void {
    if (!this.data) return;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const filter = dateBrushFilter(
      this.column.name,
      this.column.originalType,
      this.data,
      startIdx,
      endIdx,
    );
    if (filter) this.options.onFilterChange?.(filter);
  }

  // =========================================
  // Filter → Visual State Sync (Date-aware)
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
        this.syncBrushFromDateRangeFilter(ownFilter, data.bins);
        break;
      case 'point': {
        const targetMs = filterBoundMs(ownFilter.value);
        if (this.brushState.committed) this.clearBrushStateOnly();
        this.selectedNull = false;
        this.selectedBin = null;
        for (let i = 0; i < data.bins.length; i++) {
          const bin = data.bins[i]!;
          if (targetMs >= bin.binStart.getTime() && targetMs < bin.binEnd.getTime()) {
            this.selectedBin = i;
            break;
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

  private syncBrushFromDateRangeFilter(
    filter: RangeFilter,
    bins: { binStart: Date; binEnd: Date }[],
  ): void {
    // Parse filter bounds — can be Date, string, or number (Infinity for open-ended)
    const minIsOpen = typeof filter.min === 'number' && !Number.isFinite(filter.min);
    const maxIsOpen = typeof filter.max === 'number' && !Number.isFinite(filter.max);

    const filterMinMs = minIsOpen ? -Infinity : filterBoundMs(filter.min);
    const filterMaxMs = maxIsOpen ? Infinity : filterBoundMs(filter.max);

    let startIdx = -1;
    let endIdx = -1;

    for (let i = 0; i < bins.length; i++) {
      const binStartMs = bins[i]!.binStart.getTime();
      const binEndMs = bins[i]!.binEnd.getTime();

      // Bin overlaps filter if: binEnd > filterMin AND binStart < filterMax
      if (binEndMs > filterMinMs && binStartMs < filterMaxMs) {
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
