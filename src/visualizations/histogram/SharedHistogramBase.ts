/**
 * SharedHistogramBase - Abstract base class for all histogram visualizations
 *
 * Holds what Histogram, DateHistogram, TimeHistogram and IntervalHistogram
 * have in common: fetching the bars with and without filters, drawing them,
 * and the brush and the selection. Subclasses implement only:
 * - fetchBars(filters) — type-specific bars, laid out for the rows that pass
 * - fetchAlignedForeground(unfiltered, filters) — those rows in the unfiltered bars
 * - typeStats(rows) — type-specific part of the stats
 * - barsOfFilter(filter, data) — the bars a filter of the column selects
 * - drawAxisLabels() — type-specific label formatting
 * - emitBrushFilter() — type-specific filter emission
 * - formatBinRange(binIndex) — type-specific bin range string
 * - formatBrushRange(startIdx, endIdx) — type-specific brush range string
 */

import { DataTableError, QueryError } from '../../core/errors';
import type { ColumnSchema, Filter } from '../../core/types';
import type { BaseColumnStats, ColumnStatsData } from '../../statistics/ColumnStatsTypes';
import { BaseVisualization } from '../BaseVisualization';
import type { VisualizationOptions } from '../BaseVisualization';
import { resolveColor, resolveScope } from '../palette';
import { formatPercent, truncateText, findSlotAtX } from '../utils';

// =========================================
// Palette
// =========================================

/**
 * Palette descriptor resolved from `--dt-*` CSS custom properties at paint
 * time. Intentionally not exported from the public API surface; consumers
 * theme histograms via CSS variables, while the `colors` field on
 * {@link SharedHistogramBase} subclasses uses this shape internally.
 */
export interface HistogramColors {
  barFill: string;
  barHover: string;
  barFaded: string;
  nullFill: string;
  nullHover: string;
  nullFaded: string;
  axisText: string;
  axisTextHover: string;
  axisLine: string;
  chartBg: string;
  brushOverlay: string;
  brushBorder: string;
  selectionIndicator: string;
  nullSelectionIndicator: string;
  barFadedCrossfilter: string;
  nullFadedCrossfilter: string;
}

/**
 * Resolve the histogram palette from CSS custom properties. Called once per
 * `render()` so host-app theme overrides and dark-mode flips propagate on
 * the next paint. Fallback hex values match the pre-variable defaults.
 */
export function getHistogramColors(canvas: HTMLCanvasElement): HistogramColors {
  const scope = resolveScope(canvas);
  const r = (cssVar: string, fallback: string) => resolveColor(scope, cssVar, fallback);
  return {
    barFill: r('--dt-primary', '#3b82f6'),
    barHover: r('--dt-primary-hover', '#2563eb'),
    barFaded: r('--dt-primary-alpha-30', '#93c5fd'),
    nullFill: r('--dt-accent', '#f59e0b'),
    nullHover: r('--dt-accent-hover', '#d97706'),
    nullFaded: r('--dt-accent-soft', '#fcd34d'),
    axisText: r('--dt-text-secondary', '#64748b'),
    axisTextHover: r('--dt-text', '#334155'),
    axisLine: r('--dt-border', '#e2e8f0'),
    chartBg: 'transparent',
    brushOverlay: r('--dt-primary-alpha-20', 'rgba(37, 99, 235, 0.2)'),
    brushBorder: r('--dt-primary-alpha-50', 'rgba(37, 99, 235, 0.6)'),
    selectionIndicator: r('--dt-primary-hover', '#2563eb'),
    nullSelectionIndicator: r('--dt-accent-hover', '#d97706'),
    barFadedCrossfilter: r('--dt-primary-alpha-20', 'rgba(59, 130, 246, 0.25)'),
    nullFadedCrossfilter: r('--dt-accent-soft', 'rgba(245, 158, 11, 0.25)'),
  };
}

/** Typography settings */
export const FONTS = {
  axis: '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
};

/** Layout padding */
export const PADDING = {
  top: 3,
  right: 4,
  bottom: 22, // Increased to accommodate selection indicator (18 + 2 gap + 2 indicator)
  left: 4,
};

/** Spacing and sizing constants */
export const LAYOUT = {
  nullBarGap: 4, // Gap between histogram and null bar
  barGap: 1, // Gap between histogram bars
  barRadius: 2, // Rounded corner radius
  minBarHeight: 2, // Minimum visible bar height
  selectionIndicatorHeight: 2, // Height of selection indicator line
  selectionIndicatorGap: 2, // Gap between x-axis and indicator
};

/** Adaptive spacing for histograms with few bins */
const FEW_BINS_THRESHOLD = 5;
const FEW_BINS_GAP_RATIO = 0.15; // 15% of bar width as gap

/** Double-click detection constants */
const DOUBLE_CLICK_THRESHOLD = 300; // ms
const DOUBLE_CLICK_DISTANCE = 20; // pixels

/** How far a press moves before it is a drag and not a click of an unsteady hand, in pixels */
const DRAG_DISTANCE = 3;

// Re-export shared utilities for backward compatibility
export { formatCount, formatPercent } from '../utils';

// =========================================
// Common Interfaces
// =========================================

/** Base bin interface — all histogram bin types must have at least a count */
export interface BaseBin {
  count: number;
}

/** Base histogram data interface — all histogram data types must have these fields */
export interface BaseHistogramData {
  bins: BaseBin[];
  nullCount: number;
  total: number;
  isSingleValue: boolean;
}

/** The rows that pass the filters, in the bars of all rows. */
export interface Foreground<TData> {
  data: TData;
  /**
   * The stats of the rows that pass. Those of `data` would be wrong: its range
   * is that of all rows, which the axis is drawn from.
   */
  stats: TypeStats;
}

/** The stats of one column type without the row counts, which every type has. */
export type TypeStats<T extends ColumnStatsData = ColumnStatsData> = T extends ColumnStatsData
  ? Omit<T, keyof BaseColumnStats>
  : never;

// =========================================
// SharedHistogramBase Class
// =========================================

export abstract class SharedHistogramBase<
  TData extends BaseHistogramData,
> extends BaseVisualization {
  // Data
  protected data: TData | null = null;
  protected backgroundData: TData | null = null;

  // The latest unfiltered data, drawn behind the filtered bars
  private initialData: TData | null = null;
  // The bridge's `dataVersion` as `initialData` was asked for
  private initialDataVersion: number | undefined;
  // In-flight fetch of `initialData`, which overlapping fetches share
  private initialDataPromise: Promise<void> | null = null;

  /**
   * Whether the latest fetch to settle failed. Read only while there is no
   * data, which a fetch that settles leaves only by failing.
   */
  protected fetchFailed = false;

  /** A histogram reports its stats each time a fetch lands. */
  override readonly reportsDefaultStats: boolean = true;

  // Fetch sequence counter for stale result protection
  protected fetchSequence = 0;

  // Interaction state
  protected hoveredBin: number | null = null;
  protected hoveredNull = false;

  // Selection state (single bar click-to-select)
  protected selectedBin: number | null = null;
  protected selectedNull = false;

  // All-null state (when all data is null)
  protected isAllNullState = false;
  protected allNullHovered = false;

  // The filter this chart emitted last (null: it took its filter off), until
  // the table's filters, which hold it, reach the chart. That can take as
  // long as the queries ahead of it, and a result may land first.
  private emittedFilter: Filter | null | undefined;

  // A result landed during a slide, and the filter may ask for other bars
  private syncDue = false;

  // The bars as the other columns' filters leave them, as far as the chart has
  // them: which bars a click can select
  private clickable: { others: Filter[]; data: TData } | null = null;

  // The press did something itself, so the click that ends it does nothing
  protected clickConsumedByMouseDown = false;

  // Brush state for range selection
  protected brushState = {
    active: false, // True while creating new brush (dragging)
    replaces: null as 'brush' | 'selection' | null, // What the new brush is drawn over, its filter still in force
    committed: false, // True after mouseup, brush stays visible
    sliding: false, // True while sliding existing brush
    slideFromBinIndex: -1, // First bin of the brush as the slide started
    slideMoved: false, // True once the slide's press has become a drag
    slideStartX: 0, // X position where slide started
    slideVisualOffset: 0, // Pixel offset for smooth visual during slide
    slideClickOffset: 0, // Offset from click position to brush left edge
    startX: 0, // Pixel position where brush started
    currentX: 0, // Current pixel position (for smooth animation)
    startBinIndex: -1, // First bin fully within brush
    endBinIndex: -1, // Last bin fully within brush
    lastClickTime: 0, // For double-click detection
    lastClickX: 0,
    lastClickY: 0,
  };

  // Palette resolved from CSS custom properties at the top of each render().
  // Do not read before render() has run at least once.
  protected colors!: HistogramColors;

  // Computed layout (updated on render)
  protected chartArea = { x: 0, y: 0, width: 0, height: 0 };
  protected nullBarArea = { x: 0, y: 0, width: 0, height: 0 };
  protected barPositions: { x: number; width: number; binIndex: number }[] = [];

  constructor(container: HTMLElement, column: ColumnSchema, options: VisualizationOptions) {
    super(container, column, options);

    // Fetch data immediately and store the promise
    this.dataPromise = this.fetchData();
  }

  /** Take the table's filters, which hold what this chart emitted. */
  public override async updateFilters(filters: Filter[]): Promise<void> {
    this.emittedFilter = undefined;
    await super.updateFilters(filters);
  }

  /** Make `filter` this column's filter, or take the column's filter off. */
  protected emitFilter(filter: Filter | null): void {
    this.emittedFilter = filter;
    this.options.onFilterChange?.(filter);
  }

  /** This column's active filter, if any: what this chart emitted last, until it comes back. */
  protected ownFilter(): Filter | undefined {
    if (this.emittedFilter !== undefined) return this.emittedFilter ?? undefined;
    return this.options.filters.find((f) => f.column === this.column.name);
  }

  // =========================================
  // Abstract Methods - Subclasses Must Implement
  // =========================================

  /**
   * Fetch the bars of the rows that pass `filters`, laid out for those rows.
   *
   * @param unfiltered - The unfiltered data, when it has no bars: what it says
   *   of the column can spare the query a test
   * @internal
   */
  protected abstract fetchBars(filters: Filter[], unfiltered?: TData): Promise<TData>;

  /**
   * Count the rows that pass `filters` in the bars of `unfiltered`, so that
   * the two line up, and fetch their stats.
   *
   * @internal
   */
  protected abstract fetchAlignedForeground(
    unfiltered: TData,
    filters: Filter[],
  ): Promise<Foreground<TData>>;

  /**
   * What the stats say of the values of some rows, such as their range.
   *
   * @internal
   */
  protected abstract typeStats(rows: TData): TypeStats;

  /**
   * The bars that show `filter`, one on this column's values: the first and
   * the last of a run to brush, or a single bar to select. Null when it keeps
   * the rows of none, or when no run of bars says what it keeps.
   *
   * @internal
   */
  protected abstract barsOfFilter(
    filter: Filter,
    data: TData,
  ): readonly [first: number, last: number] | number | null;

  /** Draw type-specific axis labels */
  protected abstract drawAxisLabels(): void;

  /** Emit type-specific filter for current brush state */
  protected abstract emitBrushFilter(): void;

  /** Format a single bin's range string for hover/selection stats */
  protected abstract formatBinRange(binIndex: number): string;

  /** Format a brush range string spanning startIdx to endIdx */
  protected abstract formatBrushRange(startIdx: number, endIdx: number): string;

  // =========================================
  // Data Fetching
  // =========================================

  /**
   * Fetch the bars from DuckDB, and draw them.
   *
   * Two-branch crossfilter pattern:
   * A) No filters: simple fetch, cache as initialData
   * B) Any filter active: ghost = initialData, foreground = the rows that pass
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
      const { filters } = this.options;
      let stats: TypeStats;

      if (filters.length > 0) {
        // Any filter active → show ghost (initialData) behind filtered foreground
        if (!(await this.ensureInitialData(seq))) return;

        const foreground = await this.fetchForeground(filters, seq);
        if (!foreground) return;

        this.backgroundData = this.initialData;
        this.data = foreground.data;
        stats = foreground.stats;
      } else {
        // Branch A: no filters → draw the unfiltered data held from before
        // them, or simple fetch, cache initial
        const version = this.options.bridge.dataVersion;
        const fetched = await (this.heldData(this.initialData, this.initialDataVersion) ??
          this.fetchBars(filters));
        if (seq !== this.fetchSequence || this.destroyed) return;
        this.data = fetched;
        this.backgroundData = null;
        this.initialData = fetched;
        this.initialDataVersion = version;
        stats = this.typeStats(fetched);
      }

      // Emit column stats for default stats display
      this.emitDefaultStats(stats);

      // Draw this column's filter, however it was made, and its text
      this.settleSelection();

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
   * Ensure initialData is cached (unfiltered fetch).
   * Returns immediately if already cached. Deduplicates concurrent calls.
   * False when a newer fetch has started meanwhile.
   */
  private async ensureInitialData(seq: number): Promise<boolean> {
    if (this.initialData) return true;

    if (!this.initialDataPromise) {
      const version = this.options.bridge.dataVersion;

      this.initialDataPromise = this.fetchBars([])
        .then((data) => {
          this.initialData = data;
          this.initialDataVersion = version;
        })
        .finally(() => {
          this.initialDataPromise = null;
        });
    }

    await this.initialDataPromise;
    return seq === this.fetchSequence && !this.destroyed;
  }

  /**
   * Fetch the rows that pass `filters` in the unfiltered bars. Null when a
   * newer fetch has started meanwhile.
   */
  private async fetchForeground(filters: Filter[], seq: number): Promise<Foreground<TData> | null> {
    const unfiltered = this.initialData!;

    // Handle edge cases: no bins in initial data
    if (unfiltered.bins.length === 0) {
      const data = await this.fetchBars(filters, unfiltered);
      return { data, stats: this.typeStats(data) };
    }

    const foreground = await this.fetchAlignedForeground(unfiltered, filters);
    return seq === this.fetchSequence && !this.destroyed ? foreground : null;
  }

  /**
   * Emit computed column stats via onDefaultStatsChange callback: of the rows
   * that pass the filters, out of all the rows there are.
   */
  private emitDefaultStats(stats: TypeStats): void {
    if (!this.data || !this.options.onDefaultStatsChange) return;

    const { total, nullCount } = this.data;
    const bgTotal = this.backgroundData?.total ?? null;
    this.options.onDefaultStatsChange({
      totalRows: bgTotal ?? total,
      nonNullCount: total - nullCount,
      nullCount,
      filteredTotalRows: bgTotal !== null ? total : null,
      ...stats,
    });
  }

  // =========================================
  // Rendering
  // =========================================

  /**
   * Main render method - draws the complete histogram
   */
  render(): void {
    if (this.destroyed) return;
    // Tells a chart whose fetch failed from one whose first fetch is still
    // in flight, both of which draw no bars. The stats slot says it in text.
    this.canvas.toggleAttribute('data-fetch-failed', !this.data && this.fetchFailed);
    if (this.width === 0 || this.height === 0) return;

    this.clear();

    // Resolve palette fresh so host-app --dt-* overrides and dark-mode
    // flips propagate on the next render cycle.
    this.colors = getHistogramColors(this.canvas);

    // Check for all-null state (bins empty but nulls exist)
    if (this.data && this.data.bins.length === 0 && this.data.nullCount > 0) {
      this.isAllNullState = true;
      this.clearLayout();
      this.drawAllNullState();
      return;
    }

    this.isAllNullState = false;

    // No bars before the first fetch lands, or after one fails. The resize
    // observer renders a new chart before its data arrives, and "No data"
    // there would say the column is empty.
    if (!this.data) {
      this.clearLayout();
      return;
    }

    // A fetch returned no values, and no nulls.
    if (this.data.bins.length === 0) {
      this.clearLayout();
      this.drawEmptyState();
      return;
    }

    // Calculate layout
    this.calculateLayout();

    // Draw components
    this.drawAxisLine();
    this.drawBars();
    this.drawNullBar();
    this.drawSelectionIndicators();
    this.drawAxisLabels();

    // Draw brush overlay if active or committed
    if (this.brushState.active || this.brushState.committed) {
      this.drawBrushOverlay();
    }
  }

  /**
   * Drop the hit-testable geometry left behind by the previous data.
   * The early-return paths in render() never reach calculateLayout(), and
   * nearest-slot hit-testing would otherwise resolve x to bars that are no
   * longer drawn. calculateLayout() only ever writes nullBarArea, so it has
   * to be zeroed here rather than left for the next full render.
   */
  private clearLayout(): void {
    this.barPositions = [];
    this.nullBarArea = { x: 0, y: 0, width: 0, height: 0 };
  }

  /**
   * Calculate chart area and bar positions based on current dimensions
   */
  private calculateLayout(): void {
    if (!this.data) return;

    // Use background data for layout when available (it has the wider/equal distribution)
    const layoutData = this.backgroundData ?? this.data;
    const hasNulls = layoutData.nullCount > 0;
    const numBins = layoutData.bins.length;

    // First, estimate bar width to size null bar appropriately
    // Initial estimate without null bar space
    const estimatedChartWidth = this.width - PADDING.left - PADDING.right;
    const estimatedTotalGaps = numBins > 0 ? (numBins - 1) * LAYOUT.barGap : 0;
    const estimatedBarWidth =
      numBins > 0 ? Math.max(1, (estimatedChartWidth - estimatedTotalGaps) / numBins) : 8;

    // Null bar width: match histogram bar width (slightly wider, max 1.5x)
    const nullBarWidth = hasNulls
      ? Math.min(estimatedBarWidth * 1.2, estimatedBarWidth + 4, 16)
      : 0;
    const nullSpace = hasNulls ? nullBarWidth + LAYOUT.nullBarGap : 0;

    // Now calculate actual chart area
    this.chartArea = {
      x: PADDING.left,
      y: PADDING.top,
      width: this.width - PADDING.left - PADDING.right - nullSpace,
      height: this.height - PADDING.top - PADDING.bottom,
    };

    // Calculate null bar area (if nulls exist)
    if (hasNulls) {
      this.nullBarArea = {
        x: this.width - PADDING.right - nullBarWidth,
        y: PADDING.top,
        width: nullBarWidth,
        height: this.chartArea.height,
      };
    }

    // Calculate bar positions
    this.calculateBarPositions();
  }

  /**
   * Calculate x position and width for each bar
   * Uses adaptive spacing for histograms with few bins
   */
  private calculateBarPositions(): void {
    const layoutData = this.backgroundData ?? this.data;
    if (!layoutData) return;

    const numBins = layoutData.bins.length;
    if (numBins === 0) {
      this.barPositions = [];
      return;
    }

    // Special case: single value - use 40% width centered bar
    if (layoutData.isSingleValue && numBins === 1) {
      const singleBarWidth = Math.min(this.chartArea.width * 0.4, 60);
      const barX = this.chartArea.x + (this.chartArea.width - singleBarWidth) / 2;
      this.barPositions = [
        {
          x: barX,
          width: singleBarWidth,
          binIndex: 0,
        },
      ];
      return;
    }

    // Use adaptive spacing for few bins to create visual separation
    // Bars extend edge-to-edge with gaps only between bars (not on sides)
    if (numBins <= FEW_BINS_THRESHOLD) {
      // Solve: numBins * barWidth + (numBins - 1) * gap = chartWidth
      //        gap = FEW_BINS_GAP_RATIO * barWidth
      // => barWidth = chartWidth / (numBins + (numBins - 1) * FEW_BINS_GAP_RATIO)
      const barWidth = this.chartArea.width / (numBins + (numBins - 1) * FEW_BINS_GAP_RATIO);
      const gap = barWidth * FEW_BINS_GAP_RATIO;

      this.barPositions = layoutData.bins.map((_, index) => ({
        x: this.chartArea.x + index * (barWidth + gap),
        width: barWidth,
        binIndex: index,
      }));
      return;
    }

    // Original logic for many bins (unchanged)
    const totalGaps = (numBins - 1) * LAYOUT.barGap;
    const availableWidth = this.chartArea.width - totalGaps;
    const barWidth = Math.max(1, availableWidth / numBins);

    this.barPositions = layoutData.bins.map((_, index) => ({
      x: this.chartArea.x + index * (barWidth + LAYOUT.barGap),
      width: barWidth,
      binIndex: index,
    }));
  }

  /**
   * Draw a thin x-axis line at the bottom of the chart area
   */
  private drawAxisLine(): void {
    const ctx = this.ctx;
    const y = this.chartArea.y + this.chartArea.height;

    ctx.strokeStyle = this.colors.axisLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.chartArea.x, y);
    ctx.lineTo(this.chartArea.x + this.chartArea.width, y);
    ctx.stroke();
  }

  /**
   * Draw histogram bars with rounded top corners.
   * When backgroundData is present, renders "glass partially full" effect:
   * full bar in faded color (background), then overdraw bottom portion in bright color (foreground).
   */
  private drawBars(): void {
    if (!this.data || this.data.bins.length === 0) return;

    const ctx = this.ctx;
    const layoutData = this.backgroundData ?? this.data;
    const maxCount = Math.max(...layoutData.bins.map((b) => b.count), 1);
    const chartBottom = this.chartArea.y + this.chartArea.height;
    const hasCrossfilter = this.backgroundData !== null;

    // Check if any bar is hovered
    const isAnyHovered = this.hoveredBin !== null || this.hoveredNull;

    // Check if a bar is selected (single-click selection)
    const hasSelection = this.selectedBin !== null || this.selectedNull;

    // Check if brush is active or committed
    const hasBrush = this.brushState.active || this.brushState.committed;
    let brushStartIdx = -1;
    let brushEndIdx = -1;

    if (hasBrush && this.brushState.startBinIndex !== -1) {
      brushStartIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
      brushEndIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    }

    for (let i = 0; i < layoutData.bins.length; i++) {
      const bgBin = layoutData.bins[i]!;
      const fgBin = this.data.bins[i];
      const pos = this.barPositions[i];

      if (!pos) continue;

      // Determine color based on hover, selection, and brush state
      const isThisHovered = this.hoveredBin === i;
      const isThisSelected = this.selectedBin === i;
      const isInsideBrush = hasBrush && i >= brushStartIdx && i <= brushEndIdx;

      let fillColor: string;
      if (isThisHovered) {
        fillColor = this.colors.barHover;
      } else if (isThisSelected) {
        fillColor = this.colors.barHover;
      } else if (hasBrush && isInsideBrush) {
        fillColor = this.colors.barHover;
      } else if (hasSelection || hasBrush || isAnyHovered) {
        fillColor = this.colors.barFaded;
      } else {
        fillColor = this.colors.barFill;
      }

      if (hasCrossfilter) {
        // "Glass partially full" rendering
        // 1. Draw FULL bar (background height) in faded crossfilter color
        const bgHeightRatio = bgBin.count / maxCount;
        const bgBarHeight = Math.max(
          bgBin.count > 0 ? LAYOUT.minBarHeight : 0,
          bgHeightRatio * this.chartArea.height,
        );

        if (bgBarHeight > 0) {
          this.drawRoundedBar(
            ctx,
            pos.x,
            chartBottom - bgBarHeight,
            pos.width,
            bgBarHeight,
            LAYOUT.barRadius,
            this.colors.barFadedCrossfilter,
          );
        }

        // 2. Overdraw BOTTOM portion (foreground height) in bright color
        const fgCount = fgBin ? fgBin.count : 0;
        const fgHeightRatio = fgCount / maxCount;
        const fgBarHeight = Math.max(
          fgCount > 0 ? LAYOUT.minBarHeight : 0,
          fgHeightRatio * this.chartArea.height,
        );

        if (fgBarHeight > 0) {
          this.drawRoundedBar(
            ctx,
            pos.x,
            chartBottom - fgBarHeight,
            pos.width,
            fgBarHeight,
            LAYOUT.barRadius,
            fillColor,
          );
        }
      } else {
        // Normal rendering (no crossfilter)
        const fgCount = fgBin ? fgBin.count : 0;
        const heightRatio = fgCount / maxCount;
        const barHeight = Math.max(
          fgCount > 0 ? LAYOUT.minBarHeight : 0,
          heightRatio * this.chartArea.height,
        );

        this.drawRoundedBar(
          ctx,
          pos.x,
          chartBottom - barHeight,
          pos.width,
          barHeight,
          LAYOUT.barRadius,
          fillColor,
        );
      }
    }
  }

  /**
   * Draw a single bar with rounded top corners
   */
  protected drawRoundedBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    color: string,
  ): void {
    if (height <= 0) return;

    ctx.fillStyle = color;

    // If bar is too short for rounded corners, just draw a rectangle
    if (height < radius * 2 || width < radius * 2) {
      ctx.fillRect(x, y, width, height);
      return;
    }

    // Draw rounded rectangle (top corners only)
    ctx.beginPath();
    ctx.moveTo(x, y + height); // Bottom left
    ctx.lineTo(x, y + radius); // Left edge up to corner
    ctx.quadraticCurveTo(x, y, x + radius, y); // Top left corner
    ctx.lineTo(x + width - radius, y); // Top edge
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius); // Top right corner
    ctx.lineTo(x + width, y + height); // Right edge down
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Draw the null bar (if nulls exist).
   * When backgroundData is present, renders "glass partially full" effect.
   */
  private drawNullBar(): void {
    const layoutData = this.backgroundData ?? this.data;
    if (!this.data || !layoutData || layoutData.nullCount === 0) return;

    const ctx = this.ctx;
    const hasCrossfilter = this.backgroundData !== null;
    const maxCount = Math.max(...layoutData.bins.map((b) => b.count), layoutData.nullCount, 1);
    const chartBottom = this.nullBarArea.y + this.nullBarArea.height;

    // Determine color: hover > selected > (selection|brush|hover) faded > normal
    const isAnyHovered = this.hoveredBin !== null || this.hoveredNull;
    const hasSelection = this.selectedBin !== null || this.selectedNull;
    const hasBrush = this.brushState.active || this.brushState.committed;

    let fillColor: string;
    if (this.hoveredNull) {
      fillColor = this.colors.nullHover;
    } else if (this.selectedNull) {
      fillColor = this.colors.nullHover;
    } else if (hasSelection || hasBrush || isAnyHovered) {
      fillColor = this.colors.nullFaded;
    } else {
      fillColor = this.colors.nullFill;
    }

    if (hasCrossfilter) {
      // "Glass partially full" for null bar
      const bgHeightRatio = layoutData.nullCount / maxCount;
      const bgBarHeight = Math.max(LAYOUT.minBarHeight, bgHeightRatio * this.nullBarArea.height);

      this.drawRoundedBar(
        ctx,
        this.nullBarArea.x,
        chartBottom - bgBarHeight,
        this.nullBarArea.width,
        bgBarHeight,
        LAYOUT.barRadius,
        this.colors.nullFadedCrossfilter,
      );

      const fgHeightRatio = this.data.nullCount / maxCount;
      const fgBarHeight = Math.max(
        this.data.nullCount > 0 ? LAYOUT.minBarHeight : 0,
        fgHeightRatio * this.nullBarArea.height,
      );

      if (fgBarHeight > 0) {
        this.drawRoundedBar(
          ctx,
          this.nullBarArea.x,
          chartBottom - fgBarHeight,
          this.nullBarArea.width,
          fgBarHeight,
          LAYOUT.barRadius,
          fillColor,
        );
      }
    } else {
      const heightRatio = this.data.nullCount / maxCount;
      const barHeight = Math.max(LAYOUT.minBarHeight, heightRatio * this.nullBarArea.height);

      this.drawRoundedBar(
        ctx,
        this.nullBarArea.x,
        chartBottom - barHeight,
        this.nullBarArea.width,
        barHeight,
        LAYOUT.barRadius,
        fillColor,
      );
    }
  }

  /**
   * Draw underline indicators below selected/brushed bars
   */
  private drawSelectionIndicators(): void {
    if (!this.data) return;

    const ctx = this.ctx;
    const indicatorY = this.chartArea.y + this.chartArea.height + LAYOUT.selectionIndicatorGap;
    const indicatorHeight = LAYOUT.selectionIndicatorHeight;

    // Check for brush selection
    const hasBrush = this.brushState.active || this.brushState.committed;
    let brushStartIdx = -1;
    let brushEndIdx = -1;

    if (hasBrush && this.brushState.startBinIndex !== -1) {
      brushStartIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
      brushEndIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    }

    // Draw indicators for histogram bars
    for (let i = 0; i < this.data.bins.length; i++) {
      const pos = this.barPositions[i];
      if (!pos) continue;

      const isSelected = this.selectedBin === i;
      const isInsideBrush = hasBrush && i >= brushStartIdx && i <= brushEndIdx;

      if (isSelected || isInsideBrush) {
        ctx.fillStyle = this.colors.selectionIndicator;
        ctx.fillRect(pos.x, indicatorY, pos.width, indicatorHeight);
      }
    }

    // Draw indicator for null bar if selected
    if (this.selectedNull && this.data.nullCount > 0) {
      ctx.fillStyle = this.colors.nullSelectionIndicator;
      ctx.fillRect(this.nullBarArea.x, indicatorY, this.nullBarArea.width, indicatorHeight);
    }
  }

  /**
   * Draw the empty set symbol (∅) below the null bar
   */
  protected drawNullSymbol(): void {
    if (!this.data || this.data.nullCount === 0) return;

    const ctx = this.ctx;
    const centerX = this.nullBarArea.x + this.nullBarArea.width / 2;
    const labelY = this.height - 3;

    ctx.fillStyle = this.colors.nullFill; // Amber color
    ctx.font = FONTS.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('∅', centerX, labelY);
  }

  /**
   * Draw min/max axis labels with overlap detection and truncation.
   * If both labels fit, renders as-is; otherwise adaptively allocates
   * space and truncates the longer label with ellipsis.
   */
  protected drawMinMaxLabels(minLabel: string, maxLabel: string, maxX: number): void {
    const ctx = this.ctx;
    const labelY = this.height - 3;
    const MIN_GAP = 6;

    ctx.font = FONTS.axis;
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = this.colors.axisText;

    const minWidth = ctx.measureText(minLabel).width;
    const maxWidth = ctx.measureText(maxLabel).width;
    const availableWidth = maxX - PADDING.left;

    if (minWidth + maxWidth + MIN_GAP <= availableWidth) {
      // No overlap — render as-is
      ctx.textAlign = 'left';
      ctx.fillText(minLabel, PADDING.left, labelY);
      ctx.textAlign = 'right';
      ctx.fillText(maxLabel, maxX, labelY);
    } else {
      // Adaptive allocation: short label keeps its width, long one gets remainder
      const totalBudget = availableWidth - MIN_GAP;
      const halfBudget = totalBudget / 2;

      let minBudget: number, maxBudget: number;
      if (minWidth <= halfBudget) {
        minBudget = minWidth;
        maxBudget = totalBudget - minWidth;
      } else if (maxWidth <= halfBudget) {
        maxBudget = maxWidth;
        minBudget = totalBudget - maxWidth;
      } else {
        minBudget = halfBudget;
        maxBudget = halfBudget;
      }

      ctx.textAlign = 'left';
      ctx.fillText(truncateText(ctx, minLabel, minBudget), PADDING.left, labelY);
      ctx.textAlign = 'right';
      ctx.fillText(truncateText(ctx, maxLabel, maxBudget), maxX, labelY);
    }
  }

  /**
   * Draw empty state when no data available
   */
  private drawEmptyState(): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.colors.axisText;
    ctx.font = FONTS.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.statsMessages.noData, this.width / 2, this.height / 2);
  }

  /**
   * Show a fetch that failed, once the error is reported: no bars, and so
   * nothing hovered and no detail describing a bar, a brush or a selection.
   * The brush and the selection stay, as the column's filter does, and their
   * detail comes back with the next fetch that lands.
   */
  protected showFetchFailed(): void {
    this.data = null;
    this.backgroundData = null;
    this.fetchFailed = true;
    this.hoveredBin = null;
    this.hoveredNull = false;
    this.allNullHovered = false;
    this.canvas.style.cursor = 'default';
    this.emitRestingStats();
    this.render();
  }

  /**
   * Draw all-null state - full-width amber bar when all values are null
   */
  private drawAllNullState(): void {
    if (!this.data) return;

    const ctx = this.ctx;
    const barX = PADDING.left;
    const barY = PADDING.top;
    const barWidth = this.width - PADDING.left - PADDING.right;
    const barHeight = this.height - PADDING.top - PADDING.bottom;

    // Determine color based on hover state
    const fillColor = this.allNullHovered ? this.colors.nullHover : this.colors.nullFill;

    // Draw full-width amber bar with rounded top corners
    this.drawRoundedBar(ctx, barX, barY, barWidth, barHeight, LAYOUT.barRadius, fillColor);

    // Draw axis line at bottom
    const axisY = barY + barHeight;
    ctx.strokeStyle = this.colors.axisLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(barX, axisY);
    ctx.lineTo(barX + barWidth, axisY);
    ctx.stroke();

    // Draw centered ∅ label below bar
    const labelY = this.height - 3;
    ctx.fillStyle = this.colors.nullFill;
    ctx.font = FONTS.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('∅', this.width / 2, labelY);
  }

  // =========================================
  // Stats Formatting Helpers
  // =========================================

  /**
   * Sum the reference (unfiltered) counts over a bin range or the null bar.
   * Foreground bins are boundary-aligned to the background, so an index
   * addresses the same value range in both.
   */
  private sumRefCounts(ref: TData, sel: { start: number; end: number } | 'null'): number {
    if (sel === 'null') return ref.nullCount;
    let count = 0;
    for (let i = sel.start; i <= sel.end; i++) {
      count += ref.bins[i]?.count ?? 0;
    }
    return count;
  }

  /**
   * Count line for a committed selection: how many rows this column's filter
   * alone matches, out of the full dataset. Measured on the unfiltered
   * background (or the current data before any filter exists), so the text
   * is stable when other columns' filters change.
   */
  protected formatSelectionCountLine(sel: { start: number; end: number } | 'null'): string {
    const ref = this.backgroundData ?? this.data;
    if (!ref || ref.total === 0) {
      return this.statsMessages.selectionRowCount(0, formatPercent(0));
    }
    const count = this.sumRefCounts(ref, sel);
    return this.statsMessages.selectionRowCount(count, formatPercent(count / ref.total));
  }

  /**
   * Count line for a transient hover: the hovered bin's unfiltered size out
   * of the full dataset, plus — when filters are active — how many of its
   * rows pass all current filters.
   */
  protected formatHoverCountLine(sel: { start: number; end: number } | 'null'): string {
    const ref = this.backgroundData ?? this.data;
    if (!ref || ref.total === 0) {
      return this.statsMessages.selectionRowCount(0, formatPercent(0));
    }
    const bgCount = this.sumRefCounts(ref, sel);
    let line = this.statsMessages.selectionRowCount(bgCount, formatPercent(bgCount / ref.total));
    if (this.backgroundData && this.data) {
      const fgCount = this.sumRefCounts(this.data, sel);
      line += `${this.statsMessages.separator}${this.statsMessages.matchCount(fgCount)}`;
    }
    return line;
  }

  // =========================================
  // Mouse Interaction
  // =========================================

  /**
   * Resolve an x-coordinate to the slot that owns it.
   *
   * Every x inside the plot's horizontal extent belongs to exactly one slot,
   * and the gap between two neighbouring slots splits at its midpoint (x at or
   * left of the boundary belongs to the left slot). The null bar is a slot too,
   * so `LAYOUT.nullBarGap` splits rather than falling wholly to the last bar.
   * x outside the extent belongs to nothing, which is what keeps "click the
   * padding to clear a selection" working.
   */
  private hitTestX(x: number): { kind: 'bar'; binIndex: number } | { kind: 'null' } | null {
    let barsMaxX = this.chartArea.x + this.chartArea.width;

    // Whether a null slot exists follows the same expression the layout uses,
    // so the drawn geometry and the hit region never disagree: a null bar
    // crossfiltered to zero is still drawn, and stays hoverable like a ghost
    // bar rather than becoming a hole in the middle of the extent.
    const hasNullSlot = ((this.backgroundData ?? this.data)?.nullCount ?? 0) > 0;

    if (hasNullSlot) {
      // Resolved arithmetically instead of by appending the null bar to a
      // combined slot array, so the mousemove path builds nothing per event.
      if (x > this.nullBarArea.x + this.nullBarArea.width) return null;
      const lastBar = this.barPositions[this.barPositions.length - 1];
      barsMaxX = lastBar
        ? (lastBar.x + lastBar.width + this.nullBarArea.x) / 2
        : this.nullBarArea.x;
      if (x > barsMaxX) return { kind: 'null' };
    }

    const index = findSlotAtX(this.barPositions, x, this.chartArea.x, barsMaxX);
    return index === null ? null : { kind: 'bar', binIndex: this.barPositions[index]!.binIndex };
  }

  /**
   * Handle mouse movement - detect which bar is under cursor and update stats
   */
  protected handleMouseMove(x: number, y: number): void {
    // Handle all-null state specially
    if (this.isAllNullState && this.data) {
      const barX = PADDING.left;
      const barWidth = this.width - PADDING.left - PADDING.right;
      const inBar =
        y >= PADDING.top && y <= this.height - PADDING.bottom && x >= barX && x <= barX + barWidth;

      const prevHovered = this.allNullHovered;
      this.allNullHovered = inBar;
      this.canvas.style.cursor = inBar ? 'pointer' : 'default';

      if (this.allNullHovered !== prevHovered) {
        this.render();
        // Hover-exit goes through the same resting path as every other
        // branch. Today that is equivalent to clearing — an all-null column
        // has `bins.length === 0`, so `syncVisualStateFromFilter` forces
        // `selectedNull = false` and there is never a committed detail here —
        // but routing it through `emitRestingStats()` keeps this branch
        // correct if that guard is ever relaxed.
        if (!this.emitHoverStats()) this.emitRestingStats();
      }
      return;
    }

    // If sliding a committed brush
    if (this.brushState.sliding) {
      if (!this.brushState.slideMoved && this.isDrag(x, y)) {
        this.brushState.slideMoved = true;
        // The bar that was under the pointer: the text is the brush's now.
        this.hoveredBin = null;
        this.updateBrushStats();
      }
      if (this.brushState.slideMoved) this.slideBrush(x);
      return;
    }

    // A press outside the brush draws a new one, once it is a drag
    if (this.brushState.startX !== 0) {
      if (!this.brushState.active && this.isDrag(x, y)) this.startBrush();
      if (this.brushState.active) {
        this.updateBrush(x);
        return; // No hover while brushing
      }
    }

    // If brush is committed, set cursor based on position but still allow hover
    if (this.brushState.committed) {
      // Cursor: grab inside brush, pointer on bars outside, default elsewhere
      if (this.isInsideBrush(x, y)) {
        this.canvas.style.cursor = 'grab';
      }
      // Don't return - fall through to hover detection
    }

    // --- Hover detection (always runs, even during selection/brush) ---
    const prevHoveredBin = this.hoveredBin;
    const prevHoveredNull = this.hoveredNull;

    // Reset hover states
    this.hoveredBin = null;
    this.hoveredNull = false;

    // Check if in chart area (vertically)
    if (y >= PADDING.top && y <= this.height - PADDING.bottom) {
      // Gaps map to the nearest slot to avoid interaction dead zones
      const hit = this.hitTestX(x);
      if (hit?.kind === 'null') {
        this.hoveredNull = true;
      } else if (hit) {
        this.hoveredBin = hit.binIndex;
      }
    }

    // Update cursor (unless brush committed already set it to 'grab')
    if (!this.brushState.committed || !this.isInsideBrush(x, y)) {
      const isHoveringBar = this.hoveredBin !== null || this.hoveredNull;
      this.canvas.style.cursor = isHoveringBar ? 'pointer' : 'default';
    }

    // Handle hover state changes
    const hoverChanged = this.hoveredBin !== prevHoveredBin || this.hoveredNull !== prevHoveredNull;

    if (hoverChanged) {
      // Re-render for bar highlighting
      this.render();

      // Hover detail, else restore the committed detail (or clear it).
      // `emitRestingStats` branches on exactly `hasBrushOrSelection`.
      if (!this.emitHoverStats()) this.emitRestingStats();
    }
  }

  /** Whether the pointer, now at (x, y), is far enough from its press for a drag. */
  private isDrag(x: number, y: number): boolean {
    const { lastClickX, lastClickY } = this.brushState;
    return Math.hypot(x - lastClickX, y - lastClickY) >= DRAG_DISTANCE;
  }

  /**
   * Check if a point is inside the committed brush area.
   *
   * Uses the same slot ownership as hover and click, so the half-gaps just
   * outside the brush edges count as inside. Without that, a press one pixel
   * past an edge cleared the brush and immediately re-created a one-bin one,
   * emitting two filter changes for what reads as a slide.
   */
  private isInsideBrush(x: number, y: number): boolean {
    if (!this.brushState.committed) return false;
    if (y < PADDING.top || y > this.height - PADDING.bottom) return false;

    const hit = this.hitTestX(x);
    if (hit?.kind !== 'bar') return false;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    return hit.binIndex >= startIdx && hit.binIndex <= endIdx;
  }

  /**
   * Handle click - select the bar or the null bar, as the one change of the
   * column's filter, or clear the selection when there is none to select.
   *
   * A press changes nothing by itself: what it was for is known only when it
   * ends, here or in a drag. A click on a bar is a one-bin brush.
   */
  protected handleClick(x: number, y: number, _event?: MouseEvent): void {
    // The press was a drag, a slide or a double click
    if (this.clickConsumedByMouseDown) {
      this.clickConsumedByMouseDown = false;
      return;
    }

    if (!this.data) return;

    // Handle all-null state - clicking creates null filter
    if (this.isAllNullState) {
      const barX = PADDING.left;
      const barWidth = this.width - PADDING.left - PADDING.right;
      const inBar =
        y >= PADDING.top && y <= this.height - PADDING.bottom && x >= barX && x <= barX + barWidth;

      if (inBar) {
        this.emitFilter({
          column: this.column.name,
          type: 'null',
        });
      }
      return;
    }

    if (this.brushState.active || this.isInsideBrush(x, y)) return;

    // Gaps map to the nearest slot for consistency with hover
    const inChart = y >= PADDING.top && y <= this.height - PADDING.bottom;
    const hit = inChart ? this.hitTestX(x) : null;

    // A bar that the other columns' filters left without rows is hoverable but
    // inert, the null bar like any other.
    const { bins, nullCount } = this.clickable?.data ?? this.data;
    if (hit?.kind === 'null') {
      if (this.selectedNull) {
        // Already selected -> toggle off
        this.clearSelection();
        return;
      }
      if (nullCount > 0) {
        this.selectNull();
        return;
      }
    } else if (hit) {
      // Selected already, by a filter on one of its values
      if (hit.binIndex === this.selectedBin) return;
      if ((bins[hit.binIndex]?.count ?? 0) > 0) {
        this.selectBar(hit.binIndex);
        return;
      }
    }

    // Nothing to select there -> clear any selection
    if (this.brushState.committed) {
      this.clearBrush();
    } else if (this.selectedNull || this.selectedBin !== null) {
      this.clearSelection();
    }
  }

  /** Select the null bar, in place of any other selection. */
  private selectNull(): void {
    if (this.brushState.committed) {
      this.clearBrushStateOnly();
      this.options.onBrushClear?.(this.column.name);
    }
    this.selectedBin = null;
    this.selectedNull = true;
    this.hoveredBin = null;
    this.hoveredNull = false;
    this.render();
    this.updateSelectedStats();
    this.options.onSelectionChange?.(this.column.name, true);
    this.emitFilter({ column: this.column.name, type: 'null' });
  }

  /** Select one bar with a one-bin brush, in place of any other selection. */
  private selectBar(binIndex: number): void {
    this.brushState.startBinIndex = binIndex;
    this.brushState.endBinIndex = binIndex;
    this.commitBrush();
  }

  /** Commit the brush over the bars it has, and filter by them. */
  private commitBrush(): void {
    const overSelection =
      this.brushState.replaces === 'selection' || this.selectedNull || this.selectedBin !== null;
    this.brushState.active = false;
    this.brushState.replaces = null;
    this.brushState.committed = true;
    this.selectedBin = null;
    this.selectedNull = false;
    // Clear any hover state so bars render uniformly within brush
    this.hoveredBin = null;
    this.hoveredNull = false;
    this.render();
    this.canvas.style.cursor = 'grab';
    this.updateBrushStats();
    if (overSelection) this.options.onSelectionChange?.(this.column.name, false);
    this.options.onBrushCommit?.(this.column.name);
    this.emitBrushFilter();
  }

  /**
   * Update stats line to show selected bar info
   */
  private updateSelectedStats(): void {
    if (!this.data) return;

    if (this.selectedBin !== null) {
      const bin = this.data.bins[this.selectedBin];
      if (bin) {
        const rangeStr = this.formatBinRange(this.selectedBin);
        this.options.onStatsChange?.(
          `<span class="stats-label">${this.statsMessages.binLabel}</span> ${rangeStr}<br>` +
            this.formatSelectionCountLine({ start: this.selectedBin, end: this.selectedBin }),
        );
      }
    } else if (this.selectedNull) {
      this.options.onStatsChange?.(
        `<span class="stats-label">${this.statsMessages.binLabel}</span> ${this.statsMessages.nullBinLabel}<br>` +
          this.formatSelectionCountLine('null'),
      );
    }
  }

  /**
   * Clear single bar selection (public for LIFO handling)
   */
  public clearSelection(): void {
    // Under a new brush that is being drawn: that ends too.
    if (this.brushState.replaces === 'selection') {
      this.clearBrush();
      return;
    }
    const hadSelection = this.selectedBin !== null || this.selectedNull;
    this.selectedBin = null;
    this.selectedNull = false;
    this.options.onStatsChange?.(null);
    this.render();
    if (hadSelection) {
      this.options.onSelectionChange?.(this.column.name, false);
      // Signal filter removal
      this.emitFilter(null);
    }
  }

  /**
   * Handle mouse leave - clear hover states
   */
  protected handleMouseLeave(): void {
    this.canvas.style.cursor = 'default';

    // Handle all-null state
    if (this.isAllNullState) {
      if (this.allNullHovered) {
        this.allNullHovered = false;
        // Same resting path as every other hover-exit; see handleMouseMove.
        this.emitRestingStats();
        this.render();
      }
      return;
    }

    // Clear hover and restore appropriate stats
    const hadHover = this.hoveredBin !== null || this.hoveredNull;
    this.hoveredBin = null;
    this.hoveredNull = false;

    this.emitRestingStats();

    if (hadHover) {
      this.render();
    }
  }

  // =========================================
  // Brush Selection
  // =========================================

  /**
   * Handle mouse down - start potential brush selection or start sliding
   */
  protected handleMouseDown(x: number, y: number): void {
    // A press let go outside the chart had no click to say so to.
    this.clickConsumedByMouseDown = false;
    if (!this.data || this.data.bins.length === 0) return;

    // A context menu or another window can take the release of a press.
    if (this.brushState.active || this.brushState.sliding) this.drawOwnFilter();

    const now = Date.now();

    // Check for double-click inside committed brush to clear it
    if (this.isInsideBrush(x, y)) {
      const timeSinceLastClick = now - this.brushState.lastClickTime;
      const distance = Math.hypot(x - this.brushState.lastClickX, y - this.brushState.lastClickY);

      if (timeSinceLastClick < DOUBLE_CLICK_THRESHOLD && distance < DOUBLE_CLICK_DISTANCE) {
        // Double-click detected - clear brush
        this.resetBrush();
        this.render();
        this.clickConsumedByMouseDown = true; // Prevent bar selection
        return;
      }

      // Not a double-click, start sliding
      this.clickConsumedByMouseDown = true;
      this.brushState.sliding = true;
      this.brushState.slideStartX = x;
      this.brushState.lastClickTime = now;
      this.brushState.lastClickX = x;
      this.brushState.lastClickY = y;

      // Calculate offset from click position to brush left edge for cursor sync
      const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
      const startPos = this.barPositions[startIdx];
      if (startPos) {
        this.brushState.slideClickOffset = x - startPos.x;
      }
      this.brushState.slideFromBinIndex = this.brushState.startBinIndex;
      this.brushState.slideMoved = false;

      this.canvas.style.cursor = 'grabbing';
      return;
    }

    // Where a drag would start. The time stays out: the second click of a
    // double click on a bar that was not selected does not clear it again.
    this.brushState.lastClickTime = 0;
    this.brushState.lastClickX = x;
    this.brushState.lastClickY = y;

    // Only start brush in chart area (not on the null slot or outside). Gaps
    // map to the nearest slot, so a press between bars starts one too.
    if (y < PADDING.top || y > this.height - PADDING.bottom) return;
    if (this.hitTestX(x)?.kind !== 'bar') return;

    // `startX` doubles as the "a brush may start" sentinel, so it must never
    // be 0. A bar hit implies x >= chartArea.x (= PADDING.left).
    this.brushState.startX = x;
    this.brushState.currentX = x;
    // Immediate cursor feedback for brush creation
    this.canvas.style.cursor = 'crosshair';
  }

  /**
   * The press outside the brush has become a drag: draw a new brush. What was
   * selected is no longer drawn, but its filter stays in force until the new
   * brush's takes its place.
   */
  private startBrush(): void {
    const { committed } = this.brushState;
    const selected = this.selectedNull || this.selectedBin !== null;
    this.brushState.replaces = committed ? 'brush' : selected ? 'selection' : null;
    this.brushState.active = true;
    this.brushState.committed = false;
    this.selectedBin = null;
    this.selectedNull = false;
    this.clickConsumedByMouseDown = true;
    this.canvas.style.cursor = 'crosshair';
  }

  /**
   * Handle mouse up - stop sliding or commit brush
   */
  protected handleMouseUp(_x: number, _y: number): void {
    // Stop sliding
    if (this.brushState.sliding) {
      this.brushState.sliding = false;
      this.brushState.slideVisualOffset = 0; // Reset visual offset to snap to bin
      this.canvas.style.cursor = 'grab';
      // The filter changes only with the bars: a click, or a slide that came
      // back, would otherwise write a range typed by hand, or a "not null",
      // over with the bounds of the bars it lights.
      const moved = this.brushState.startBinIndex !== this.brushState.slideFromBinIndex;
      if (!moved && this.syncDue) {
        this.syncVisualStateFromFilter();
        this.emitCommittedStats();
      }
      this.render(); // Re-render to show snapped position
      if (moved) this.emitBrushFilter();
      return;
    }

    // Every chart hears of every release, also of a press it had no part in.
    if (this.brushState.startX === 0) return;
    this.brushState.startX = 0;
    this.canvas.style.cursor = 'default';
    if (!this.brushState.active) return; // A click: handleClick follows

    if (this.brushState.startBinIndex !== -1 && this.brushState.endBinIndex !== -1) {
      this.commitBrush();
      return;
    }

    // A drag within the gap between two bars has none to select. What was
    // selected is again, and the click takes the nearest bar.
    this.clickConsumedByMouseDown = false;
    this.drawOwnFilter();
  }

  /** Put the selection back to what this column's filter says, ending a drag or a slide. */
  private drawOwnFilter(): void {
    this.clearBrushStateOnly();
    this.syncVisualStateFromFilter();
    this.emitCommittedStats();
    this.render();
  }

  /**
   * Handle keyboard events
   * Note: Escape is handled by InteractionManager for LIFO behavior across columns
   */
  protected handleKeyDown(_key: string): void {
    // Escape handling moved to global handler for LIFO behavior
    // Other keys can be handled here if needed
  }

  /**
   * Update brush selection during mouse move
   */
  private updateBrush(x: number): void {
    // Update current position for smooth overlay
    this.brushState.currentX = x;

    // Calculate which bins overlap with the brush range
    const minX = Math.min(this.brushState.startX, x);
    const maxX = Math.max(this.brushState.startX, x);

    // Find bins that have ANY overlap with the brush
    let newStartIdx = -1;
    let newEndIdx = -1;

    for (const pos of this.barPositions) {
      const barLeft = pos.x;
      const barRight = pos.x + pos.width;

      // A bin is selected if ANY part of it overlaps with [minX, maxX]
      // Overlap exists when: barLeft < maxX AND barRight > minX
      if (barLeft < maxX && barRight > minX) {
        if (newStartIdx === -1) {
          newStartIdx = pos.binIndex;
        }
        newEndIdx = pos.binIndex;
      }
    }

    // Update indices
    this.brushState.startBinIndex = newStartIdx;
    this.brushState.endBinIndex = newEndIdx;

    // Always re-render to show smooth overlay animation
    this.render();
  }

  /**
   * Reset brush state
   */
  protected resetBrush(): void {
    const { committed, replaces } = this.brushState; // Check BEFORE clearing

    this.brushState = {
      active: false,
      replaces: null,
      committed: false,
      sliding: false,
      slideFromBinIndex: -1,
      slideMoved: false,
      slideStartX: 0,
      slideVisualOffset: 0,
      slideClickOffset: 0,
      startX: 0,
      currentX: 0,
      startBinIndex: -1,
      endBinIndex: -1,
      lastClickTime: 0,
      lastClickX: 0,
      lastClickY: 0,
    };
    this.canvas.style.cursor = 'default';
    this.options.onStatsChange?.(null); // Restore default stats

    // Notify callback if a filter goes with it: the brush's own, or that of
    // the selection a new brush was being drawn over
    if ((committed || replaces) && !this.destroyed) {
      if (replaces === 'selection') this.options.onSelectionChange?.(this.column.name, false);
      else this.options.onBrushClear?.(this.column.name);
      // Signal filter removal
      this.emitFilter(null);
    }
  }

  /**
   * Clear brush visual state without triggering filter removal.
   * Used by syncVisualStateFromFilter() when transitioning from a brush
   * to a non-brush visual state (e.g., point/set filter → selectedBin).
   * Unlike resetBrush(), this does NOT call onFilterChange(null) or onBrushClear.
   */
  protected clearBrushStateOnly(): void {
    this.brushState = {
      active: false,
      replaces: null,
      committed: false,
      sliding: false,
      slideFromBinIndex: -1,
      slideMoved: false,
      slideStartX: 0,
      slideVisualOffset: 0,
      slideClickOffset: 0,
      startX: 0,
      currentX: 0,
      startBinIndex: -1,
      endBinIndex: -1,
      lastClickTime: 0,
      lastClickX: 0,
      lastClickY: 0,
    };
    this.canvas.style.cursor = 'default';
    this.options.onStatsChange?.(null);
  }

  /**
   * Slide the brush horizontally
   */
  private slideBrush(x: number): void {
    if (!this.brushState.sliding || !this.data) return;

    // Calculate where brush left edge should be based on cursor position and click offset
    const brushLeftX = x - this.brushState.slideClickOffset;

    // Derive the bar pitch from the laid-out positions: histograms with few
    // bins space bars by a fraction of their width rather than LAYOUT.barGap,
    // so a step built from the constant would drift the brush off its bins.
    const firstPos = this.barPositions[0];
    const secondPos = this.barPositions[1];
    const binStep = secondPos ? secondPos.x - firstPos!.x : (firstPos?.width ?? 0) + LAYOUT.barGap;
    const chartLeft = this.chartArea.x;

    // Calculate which bin the brush left edge should snap to
    const targetBinFloat = (brushLeftX - chartLeft) / binStep;
    const targetBinIndex = Math.round(targetBinFloat);

    // Calculate bin shift from current position
    const currentStartIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const binShift = targetBinIndex - currentStartIdx;

    // Calculate visual offset for smooth rendering (difference from snapped position)
    const snappedBrushLeft = chartLeft + targetBinIndex * binStep;
    this.brushState.slideVisualOffset = brushLeftX - snappedBrushLeft;

    if (binShift !== 0) {
      // Calculate new indices
      const brushSize = Math.abs(this.brushState.endBinIndex - this.brushState.startBinIndex);
      let newStart = this.brushState.startBinIndex + binShift;
      let newEnd = this.brushState.endBinIndex + binShift;

      // Clamp to valid range
      const maxBin = this.data.bins.length - 1;
      if (newStart < 0) {
        newStart = 0;
        newEnd = brushSize;
      }
      if (newEnd > maxBin) {
        newEnd = maxBin;
        newStart = maxBin - brushSize;
      }

      // Only update indices if we actually moved (prevents drift when clamped)
      const actualShift = newStart - this.brushState.startBinIndex;
      if (actualShift !== 0) {
        this.brushState.startBinIndex = newStart;
        this.brushState.endBinIndex = newEnd;
        // Recalculate visual offset after index change
        const newSnappedLeft = chartLeft + newStart * binStep;
        this.brushState.slideVisualOffset = brushLeftX - newSnappedLeft;
        this.updateBrushStats();
      }
    }

    // Always re-render for smooth visual (even if bin indices haven't changed)
    this.render();
  }

  /**
   * Update stats line to show current brush selection
   */
  private updateBrushStats(): void {
    if (!this.data) return;

    const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);
    const startBin = this.data.bins[startIdx];
    const endBin = this.data.bins[endIdx];

    if (startBin && endBin) {
      const rangeStr = this.formatBrushRange(startIdx, endIdx);
      this.options.onStatsChange?.(
        `<span class="stats-label">${this.statsMessages.binLabel}</span> ${rangeStr}<br>` +
          this.formatSelectionCountLine({ start: startIdx, end: endIdx }),
      );
    }
  }

  /**
   * Emit the detail for the bar currently under the pointer. Returns false
   * when nothing is hovered, so callers can fall through to the resting
   * (committed) detail.
   */
  private emitHoverStats(): boolean {
    if (!this.data) return false;

    if (this.isAllNullState) {
      if (!this.allNullHovered) return false;
      this.options.onStatsChange?.(
        `<span class="stats-label">${this.statsMessages.binLabel}</span> ${this.statsMessages.nullBinLabel}<br>` +
          this.formatHoverCountLine('null'),
      );
      return true;
    }

    if (this.hoveredBin !== null) {
      if (!this.data.bins[this.hoveredBin]) return false;
      this.options.onStatsChange?.(
        `<span class="stats-label">${this.statsMessages.binLabel}</span> ${this.formatBinRange(this.hoveredBin)}<br>` +
          this.formatHoverCountLine({ start: this.hoveredBin, end: this.hoveredBin }),
      );
      return true;
    }

    if (this.hoveredNull) {
      this.options.onStatsChange?.(
        `<span class="stats-label">${this.statsMessages.binLabel}</span> ${this.statsMessages.nullBinLabel}<br>` +
          this.formatHoverCountLine('null'),
      );
      return true;
    }

    return false;
  }

  /**
   * Emit this column's committed-selection detail, or clear the detail
   * region when it has no selection. The resting state of the slot.
   */
  private emitRestingStats(): void {
    // Without data nothing is drawn, so no detail describes it.
    if (!this.data) {
      this.options.onStatsChange?.(null);
    } else if (this.brushState.committed) {
      this.updateBrushStats();
    } else if (this.selectedBin !== null || this.selectedNull) {
      this.updateSelectedStats();
    } else {
      this.options.onStatsChange?.(null);
    }
  }

  /**
   * Note which bars a click can select, from the bars that just arrived.
   *
   * Under this column's own filter every bar outside it is empty, which says
   * nothing: a click there replaces that filter. What counts is what the other
   * columns' filters leave, known from the last result without the own one.
   * When they have changed since, every bar that has rows at all can be
   * selected.
   */
  private noteClickable(): void {
    const { filters } = this.options;
    const others = filters.filter((f) => f.column !== this.column.name);
    if (others.length < filters.length) {
      const known = this.clickable?.others;
      if (known?.length === others.length && known.every((f, i) => f === others[i])) return;
    }
    const data = others.length < filters.length ? (this.backgroundData ?? this.data) : this.data;
    this.clickable = data && { others, data };
  }

  /**
   * Show this column's filter on the bars that just arrived: as the brush or
   * the selected bar, and as the detail text.
   *
   * A slide goes on where the pointer has it, and so does a new brush. The
   * result can be of any column's filter, and drawing this column's own would
   * put the brush back to where the slide started; it is drawn once the slide
   * ends, unless that changes it.
   */
  protected settleSelection(): void {
    this.noteClickable();
    this.syncDue = this.brushState.sliding || this.brushState.active;
    if (!this.syncDue && (this.isFilterUpdate || this.options.filters.length > 0)) {
      this.syncVisualStateFromFilter();
    }
    this.emitCommittedStats();
  }

  /**
   * Emit the committed-selection detail text — or clear it — so the stats
   * slot always reflects this column's own filter, regardless of how the
   * filter was created (brush, panel, API, preset, session restore, undo)
   * or which other column's filter just changed.
   *
   * A refetch can land while the pointer is resting on a bar — any other
   * column's filter change fans out to every registered viz — so a live
   * hover takes precedence. Overwriting it would blank a readout still
   * under the cursor, and `handleMouseMove` re-emits only when the hovered
   * bin *changes*, so moving within the same bar would not bring it back.
   * Re-emitting the hover here also refreshes it against the data that just
   * arrived, which the previous behaviour did not do.
   */
  protected emitCommittedStats(): void {
    if (this.destroyed) return;
    if (this.emitHoverStats()) return;
    this.emitRestingStats();
  }

  /**
   * Draw brush selection overlay
   */
  private drawBrushOverlay(): void {
    if ((!this.brushState.active && !this.brushState.committed) || !this.data) {
      return;
    }

    const ctx = this.ctx;
    const y = this.chartArea.y;
    const height = this.chartArea.height;

    // For active brush (being created): use pixel positions for smooth animation
    // For committed brush: use bar positions for precise alignment
    let x: number;
    let width: number;

    if (this.brushState.committed) {
      // Committed brush: calculate base position from bar positions
      const startIdx = Math.min(this.brushState.startBinIndex, this.brushState.endBinIndex);
      const endIdx = Math.max(this.brushState.startBinIndex, this.brushState.endBinIndex);

      const startPos = this.barPositions[startIdx];
      const endPos = this.barPositions[endIdx];

      if (!startPos || !endPos) return;

      x = startPos.x;
      width = endPos.x + endPos.width - startPos.x;

      // Apply visual offset during sliding for smooth animation
      if (this.brushState.sliding) {
        x += this.brushState.slideVisualOffset;

        // Clamp to chart area bounds
        const chartLeft = this.chartArea.x;
        const chartRight = this.chartArea.x + this.chartArea.width;

        if (x < chartLeft) {
          x = chartLeft;
        }
        if (x + width > chartRight) {
          x = chartRight - width;
        }
      }
    } else {
      // Active brush: use pixel positions for smooth animation
      x = Math.min(this.brushState.startX, this.brushState.currentX);
      width = Math.abs(this.brushState.currentX - this.brushState.startX);

      // Clamp to chart area
      const chartRight = this.chartArea.x + this.chartArea.width;
      if (x < this.chartArea.x) {
        width -= this.chartArea.x - x;
        x = this.chartArea.x;
      }
      if (x + width > chartRight) {
        width = chartRight - x;
      }
    }

    if (width <= 0) return;

    // Draw semi-transparent overlay
    ctx.fillStyle = this.colors.brushOverlay;
    ctx.fillRect(x, y, width, height);

    // Draw border
    ctx.strokeStyle = this.colors.brushBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, width, height);
  }

  // =========================================
  // Public State Getters/Setters
  // =========================================

  /**
   * Get the current brush state for persistence
   * Returns null if no brush is committed
   */
  public getBrushState(): { startBinIndex: number; endBinIndex: number } | null {
    if (!this.brushState.committed) return null;
    return {
      startBinIndex: this.brushState.startBinIndex,
      endBinIndex: this.brushState.endBinIndex,
    };
  }

  /**
   * Restore brush state from saved state
   * Call after data is loaded (fetchData completed)
   */
  public setBrushState(state: { startBinIndex: number; endBinIndex: number } | null): void {
    if (!state || !this.data) {
      return;
    }
    // Validate indices are within bounds
    const maxBin = this.data.bins.length - 1;
    if (state.startBinIndex < 0 || state.endBinIndex > maxBin) {
      return;
    }

    this.brushState.committed = true;
    this.brushState.startBinIndex = state.startBinIndex;
    this.brushState.endBinIndex = state.endBinIndex;
    this.canvas.style.cursor = 'grab';
    this.render();
    this.updateBrushStats();
  }

  /**
   * Get the current selection state for persistence
   */
  public getSelectionState(): {
    selectedBin: number | null;
    selectedNull: boolean;
  } {
    return {
      selectedBin: this.selectedBin,
      selectedNull: this.selectedNull,
    };
  }

  /**
   * Restore selection state from saved state
   * Call after data is loaded (fetchData completed)
   */
  public setSelectionState(state: { selectedBin: number | null; selectedNull: boolean }): void {
    if (!this.data) return;

    // Validate selectedBin is within bounds
    if (
      state.selectedBin !== null &&
      (state.selectedBin < 0 || state.selectedBin >= this.data.bins.length)
    ) {
      return;
    }

    this.selectedBin = state.selectedBin;
    this.selectedNull = state.selectedNull;
    this.render();
    if (this.selectedBin !== null || this.selectedNull) {
      this.updateSelectedStats();
    }
  }

  // =========================================
  // Filter → Visual State Sync
  // =========================================

  /**
   * Sync brush/selection visual state from the current column's filter.
   *
   * When a filter is created via the filter panel (or any external source),
   * this method maps it to the appropriate visual indicator (brush overlay,
   * selected bin, or selected null bar) so the histogram visually reflects
   * the active filter.
   *
   * This is idempotent: when a brush creates a filter and the filter propagates
   * back, re-syncing produces the same brush state.
   */
  protected syncVisualStateFromFilter(): void {
    const ownFilter = this.ownFilter();
    const data = this.backgroundData ?? this.data;

    if (!ownFilter || !data || data.bins.length === 0) {
      // No filter for this column, or no bars — clear visual state
      this.drawBrushOver(null);
      return;
    }

    switch (ownFilter.type) {
      case 'null':
        this.clearBrushStateOnly();
        this.selectedBin = null;
        this.selectedNull = true;
        break;
      case 'not-null':
        this.drawBrushOver([0, data.bins.length - 1]);
        break;
      default: {
        const bars = this.barsOfFilter(ownFilter, data);
        this.drawBrushOver(typeof bars === 'number' ? null : bars);
        if (typeof bars === 'number') this.selectedBin = bars;
      }
    }
  }

  /**
   * Helper: draw the brush over `bars`, the first and the last, or no
   * selection for null.
   */
  protected drawBrushOver(bars: readonly [first: number, last: number] | null): void {
    if (bars) {
      this.setBrushFromBinRange(bars[0], bars[1]);
      return;
    }
    if (this.brushState.committed) this.clearBrushStateOnly();
    this.selectedBin = null;
    this.selectedNull = false;
  }

  /**
   * Helper: set brush state to span bins [startIdx, endIdx].
   */
  protected setBrushFromBinRange(startIdx: number, endIdx: number): void {
    this.selectedBin = null;
    this.selectedNull = false;
    this.brushState.committed = true;
    this.brushState.active = false;
    this.brushState.sliding = false;
    this.brushState.startBinIndex = startIdx;
    this.brushState.endBinIndex = endIdx;
  }

  /**
   * Clear the brush (public method for external LIFO handling)
   */
  public clearBrush(): void {
    this.resetBrush(); // This now calls onBrushClear if brush was committed
    this.render();
  }
}
