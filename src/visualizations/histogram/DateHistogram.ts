/**
 * DateHistogram - Canvas-based histogram visualization for date/timestamp columns
 *
 * Extends SharedHistogramBase with date-specific:
 * - Data fetching (interval detection, DATE_TRUNC/numeric binning)
 * - Axis label formatting (context-aware date labels)
 * - Filter emission (ISO date string range filters)
 * - Bin range formatting
 */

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
  DAY_MS,
  dateBrushFilter,
  fetchDateHistogramData,
  fetchDateStats,
  fetchDateHistogramBins,
  fetchDateNumericBins,
  isDateType,
} from './DateHistogramData';
import type { DateHistogramBin, DateHistogramData } from './DateHistogramData';
import { barsInRange } from './rangeBars';
import { SharedHistogramBase, FONTS, PADDING, LAYOUT } from './SharedHistogramBase';
import type { Foreground, TypeStats } from './SharedHistogramBase';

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
 * year 1 − Y, as ISO 8601 counts a year 0. A time without an offset, as the
 * filter panel writes it for a TIMESTAMP column, is UTC, as the bars are.
 * `new Date()` would read it in the browser's time zone.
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
    text
      .replace(/^(\d{5,6})-/, (_, year: string) => `+${year.padStart(6, '0')}-`)
      .replace(/[T ](\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)$/, 'T$1Z'),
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

/**
 * What the unfiltered fetch found: whether every value of the column can
 * be drawn. Then the bins test no value, and the stats only MIN and MAX;
 * a column with values left out has its stats test each value at once.
 */
function isAllChartable({ nonFiniteCount }: DateHistogramData): boolean | undefined {
  return nonFiniteCount === undefined ? undefined : nonFiniteCount === 0;
}

/** The stats of some rows: their smallest and largest date, or nulls when the chart can draw none. */
type DateStats = Awaited<ReturnType<typeof fetchDateStats>>;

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
  constructor(container: HTMLElement, column: ColumnSchema, options: VisualizationOptions) {
    super(container, column, options);
  }

  /** Date format context computed from data range, or null without bars */
  private get formatContext(): DateFormatContext | null {
    const data = this.backgroundData ?? this.data;
    return data && formatContextOf(data);
  }

  // =========================================
  // Data Fetching
  // =========================================

  /** @internal */
  protected fetchBars(
    filters: Filter[],
    unfiltered?: DateHistogramData,
  ): Promise<DateHistogramData> {
    const { tableName, bridge, maxBins } = this.options;
    return fetchDateHistogramData(
      tableName,
      this.column.name,
      filters,
      bridge,
      maxBins ?? 15,
      unfiltered && isAllChartable(unfiltered),
      this.column.originalType,
    );
  }

  /** @internal */
  protected async fetchAlignedForeground(
    unfiltered: DateHistogramData,
    filters: Filter[],
  ): Promise<Foreground<DateHistogramData>> {
    const { tableName, bridge } = this.options;
    const { name: col, originalType } = this.column;
    const { bins: bars, min, max, isNumericBinning } = unfiltered;
    const allChartable = isAllChartable(unfiltered);

    const [bins, rows] = await Promise.all([
      isNumericBinning && min && max
        ? fetchDateNumericBins(
            tableName,
            col,
            bars.length,
            min.getTime(),
            max.getTime(),
            filters,
            bridge,
            allChartable,
            isDateType(originalType),
          )
        : fetchDateHistogramBins(tableName, col, bars, filters, bridge, allChartable),
      fetchDateStats(tableName, col, filters, bridge, allChartable),
    ]);

    const { count, nullCount, nonFiniteCount } = rows;
    return {
      data: { ...unfiltered, bins, nullCount, total: count + nullCount, nonFiniteCount },
      stats: this.typeStats(rows),
    };
  }

  /** @internal */
  protected typeStats(rows: DateHistogramData | DateStats): TypeStats<TemporalColumnStats> {
    const { min, max, nonFiniteCount = 0 } = rows;
    return {
      kind: 'temporal',
      min: min ? min.toISOString() : null,
      max: max ? max.toISOString() : null,
      nonFiniteCount,
    };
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
    if (filter) this.emitFilter(filter);
  }

  // =========================================
  // Filter → Visual State Sync (Date-aware)
  // =========================================

  /** @internal */
  protected barsOfFilter(
    filter: Filter,
    data: DateHistogramData,
  ): readonly [number, number] | number | null {
    switch (filter.type) {
      case 'range':
        return this.barsOfRange(filter, data);
      case 'point': {
        const { value } = filter;
        const only = { min: value as string, max: value as string, maxInclusive: true };
        return this.barsOfRange(only, data)?.[0] ?? null;
      }
      default:
        return null;
    }
  }

  /** The bars of the dates `range` keeps, or null for none. */
  private barsOfRange(
    range: Pick<RangeFilter, 'min' | 'max' | 'minExclusive' | 'maxInclusive'>,
    { bins, isNumericBinning }: DateHistogramData,
  ): [number, number] | null {
    // Bounds can be a Date, text, or a number (Infinity for open-ended).
    const minIsOpen = typeof range.min === 'number' && !Number.isFinite(range.min);
    const maxIsOpen = typeof range.max === 'number' && !Number.isFinite(range.max);

    // A DATE column holds whole days: a bar ends with its last one, and
    // DuckDB reads a bound beside it without its time of day.
    const wholeDays = this.column.type === 'date';
    const boundMs = (value: unknown): number => {
      const ms = filterBoundMs(value);
      return wholeDays ? Math.floor(ms / DAY_MS) * DAY_MS : ms;
    };

    return barsInRange(
      bins.length,
      (i) => {
        const { binStart, binEnd } = bins[i]!;
        const to = binEnd.getTime();
        // Equal-width bars end at the column's maximum, which the last holds.
        const closed = isNumericBinning && i === bins.length - 1;
        return {
          from: binStart.getTime(),
          to: wholeDays && !closed ? to - DAY_MS : to,
          closed: closed || wholeDays,
        };
      },
      minIsOpen ? -Infinity : boundMs(range.min),
      maxIsOpen ? Infinity : boundMs(range.max),
      range,
      (a, b) => a - b,
    );
  }
}
