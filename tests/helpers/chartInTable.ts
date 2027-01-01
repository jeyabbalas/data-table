/**
 * A header chart with a size, over real DuckDB-WASM, wired to a list of
 * filters as the table wires it: what the chart emits replaces the column's
 * filter, and every change of the filters goes back to the chart, which
 * reads its bars again. For tests of what a press, a drag and a tap do.
 *
 * `hold()` keeps the chart's queries back until the function it returns is
 * called, as a large table does: what happens in between, happens before the
 * bars for the latest filters are there.
 *
 * Builds on `everyBar.ts`, which starts DuckDB. Needs jsdom.
 */
import { vi } from 'vitest';

import type { ColumnSchema, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import { filterToSQL } from '@/filters/FilterSQL';
import type { ColumnStatsData } from '@/statistics/ColumnStatsTypes';
import type { BaseVisualization } from '@/visualizations/BaseVisualization';
import { DateHistogram } from '@/visualizations/histogram/DateHistogram';
import { Histogram } from '@/visualizations/histogram/Histogram';
import { IntervalHistogram } from '@/visualizations/histogram/IntervalHistogram';
import { TimeHistogram } from '@/visualizations/histogram/TimeHistogram';
import { ValueCounts } from '@/visualizations/valuecounts/ValueCounts';

import { bridge, harness } from './everyBar';

const WIDTH = 240;
const HEIGHT = 60;
/** A y inside the bars, and one in the axis labels beneath them. */
const IN_BARS = 20;
export const ON_LABELS = HEIGHT - 4;

/** What a chart keeps to itself, and the tests read. */
interface Inside {
  data: { bins: { count: number }[]; nullCount: number } | null;
  backgroundData: { bins: { count: number }[] } | null;
  barPositions: { x: number; width: number }[];
  /** The bars of a category chart, its nulls and "Other" among them. */
  segmentPositions?: { x: number; width: number }[];
  nullBarArea: { x: number; width: number };
  brushState: {
    active: boolean;
    committed: boolean;
    sliding: boolean;
    startBinIndex: number;
    endBinIndex: number;
  };
  selectedBin: number | null;
  selectedNull: boolean;
  clearBrush(): void;
  clearSelection(): void;
  clearSelection(): void;
}

/** One column for each kind of chart: 1,500 rows, and as many nulls as `nulls` says. */
export const COLUMNS = {
  number: '(i % 100)::INTEGER',
  'few numbers': '(1 + i % 4)::INTEGER',
  price: '(i % 1000) / 7.0',
  date: `DATE '2024-01-01' + (i % 10)::INTEGER`,
  time: `TIME '08:00:00' + to_minutes(i % 600)`,
  interval: 'to_hours(i % 100)',
} as const;

const CHARTS = {
  date: DateHistogram,
  timestamp: DateHistogram,
  time: TimeHistogram,
  interval: IntervalHistogram,
  string: ValueCounts,
  boolean: ValueCounts,
};

export class ChartInTable {
  /** The filters in force. */
  filters: Filter[] = [];
  /** The column's own filter after each change, as `filterChange` events would tell; null for none. */
  readonly changes: (Filter | null)[] = [];
  /** What the chart told the Escape stack. */
  readonly told: string[] = [];
  /** The detail the stats slot shows, without its markup. */
  detail: string | null = null;
  chart!: BaseVisualization & Inside;
  private held: Promise<void> | null = null;
  private filtersHeld = false;
  private readonly updates: Promise<void>[] = [];
  /** What the chart worked out about its column, last. */
  stats: ColumnStatsData | null = null;
  private canvas!: HTMLCanvasElement;
  private now = 1_700_000_000_000;

  /** Draw the chart of `value`, a SQL expression of `i`, beside `other`, `i % 7`. */
  static async draw(
    value: string,
    { nulls = false, rows = 1500, where = 'TRUE', width = WIDTH } = {},
  ): Promise<ChartInTable> {
    const v = nulls ? `CASE WHEN i % 10 = 9 THEN NULL ELSE ${value} END` : value;
    await harness.conn.query(
      `CREATE OR REPLACE TABLE t AS SELECT ${v} AS v, i % 7 AS other FROM range(${rows}) r(i) WHERE ${where}`,
    );
    const table = new ChartInTable();
    await table.mount(width);
    return table;
  }

  private async mount(width: number): Promise<void> {
    vi.spyOn(Date, 'now').mockImplementation(() => this.now);
    const container = document.createElement('div');
    container.getBoundingClientRect = () =>
      ({ width, height: HEIGHT, top: 0, left: 0, right: width, bottom: HEIGHT }) as DOMRect;
    document.body.replaceChildren(container);
    const [described] = await bridge.query<{ column_type: string }>('DESCRIBE t');
    const originalType = described!.column_type;
    const type = mapDuckDBType(originalType);
    const column: ColumnSchema = { name: 'v', type, nullable: true, originalType };
    const Chart = CHARTS[type as keyof typeof CHARTS] ?? Histogram;
    const query = async (...args: Parameters<typeof bridge.query>): Promise<unknown> => {
      await this.held;
      return bridge.query(...args);
    };
    this.chart = new Chart(container, column, {
      tableName: 't',
      bridge: { query } as unknown as typeof bridge,
      filters: this.filters,
      onFilterChange: (filter) => this.setOwn(filter),
      onStatsChange: (html) => {
        this.detail = html === null ? null : html.replace(/<br>/g, ' | ').replace(/<[^>]*>/g, '');
      },
      onDefaultStatsChange: (stats) => {
        this.stats = stats;
      },
      onBrushCommit: () => this.told.push('brush'),
      onBrushClear: () => this.told.push('no brush'),
      onSelectionChange: (_, has) => this.told.push(has ? 'selection' : 'no selection'),
      onError: (error) => {
        throw error;
      },
    }) as unknown as ChartInTable['chart'];
    await this.chart.waitForData();
    this.canvas = container.querySelector('canvas')!;
  }

  /** Replace the column's own filter, or take it off. */
  setOwn(filter: Filter | null): void {
    const at = this.filters.findIndex((f) => f.column === 'v');
    if (!filter && at === -1) return;
    if (!filter) this.filters = this.filters.filter((f) => f.column !== 'v');
    else if (at === -1) this.filters = [...this.filters, filter];
    else this.filters = this.filters.map((f, i) => (i === at ? filter : f));
    this.changes.push(filter);
    this.deliver();
  }

  /** Filter the other column to `i % 7 < below`, or not at all. */
  setOther(below: number | null): void {
    this.filters = this.filters.filter((f) => f.column !== 'other');
    if (below !== null) {
      this.filters = [...this.filters, { type: 'range', column: 'other', min: 0, max: below }];
    }
    this.deliver();
  }

  /** Give the chart the filters in force: now, or once `holdFilters` lets go. */
  private deliver(): void {
    if (!this.filtersHeld) this.updates.push(this.chart.updateFilters(this.filters));
  }

  /** Until the chart has drawn the filters in force. */
  async settle(): Promise<void> {
    while (this.updates.length > 0) await this.updates.shift();
  }

  /** Keep the chart's queries back until the function returned is called. */
  hold(): () => Promise<void> {
    let release!: () => void;
    this.held = new Promise((resolve) => {
      release = resolve;
    });
    return async () => {
      release();
      await this.settle();
    };
  }

  /**
   * Keep the filters from the chart until the function returned is called, as
   * the table does while charts ahead of it read their bars.
   */
  holdFilters(): () => Promise<void> {
    this.filtersHeld = true;
    return async () => {
      this.filtersHeld = false;
      this.deliver();
      await this.settle();
    };
  }

  get cursor(): string {
    return this.canvas.style.cursor;
  }

  get own(): Filter | null {
    return this.filters.find((f) => f.column === 'v') ?? null;
  }

  /** The rows a filter keeps, all of them without one. */
  async rowsOf(filter: Filter | null): Promise<number> {
    const where = filter ? filterToSQL(filter) : 'TRUE';
    const [row] = await bridge.query<{ n: number }>(`SELECT COUNT(*) AS n FROM t WHERE ${where}`);
    return Number(row!.n);
  }

  /** The bars selected, from the first to the last, or `'nulls'`, or null for none. */
  get selected(): [number, number] | 'nulls' | null {
    const { brushState, selectedBin, selectedNull } = this.chart;
    if (selectedNull) return 'nulls';
    if (brushState.committed || brushState.active) {
      return [brushState.startBinIndex, brushState.endBinIndex];
    }
    return selectedBin === null ? null : [selectedBin, selectedBin];
  }

  /** The bars' counts under the filters in force. */
  get counts(): number[] {
    return this.chart.data!.bins.map((bin) => bin.count);
  }

  /** The middle of a bar, or of the null bar. */
  x(bar: number | 'nulls'): number {
    const { barPositions, segmentPositions = barPositions, nullBarArea } = this.chart;
    const { x, width } = bar === 'nulls' ? nullBarArea : segmentPositions.at(bar)!;
    return x + width / 2;
  }

  press(x: number, y = IN_BARS, later = 1000): void {
    this.now += later;
    this.canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y }));
  }

  move(x: number, y = IN_BARS): void {
    this.canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }));
  }

  /** Take the pointer off the chart. */
  leave(): void {
    this.canvas.dispatchEvent(new MouseEvent('mouseleave'));
  }

  /** Let go: over the chart a click follows, as in a browser. */
  release(x: number, y = IN_BARS, ctrlKey = false): void {
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: y }));
    if (x < 0 || x > WIDTH || y < 0 || y > HEIGHT) return;
    this.canvas.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, ctrlKey }));
  }

  /** Press a bar and let go, `later` milliseconds after the last press. */
  click(bar: number | 'nulls', later?: number, ctrlKey = false): void {
    const x = this.x(bar);
    this.move(x);
    this.press(x, IN_BARS, later);
    this.release(x, IN_BARS, ctrlKey);
  }

  /** Press one bar, pull to another in steps, and let go there unless `hold` is set. */
  drag(from: number, to: number, { release = true } = {}): void {
    const [a, b] = [this.x(from), this.x(to)];
    this.move(a);
    this.press(a);
    for (let k = 1; k <= 5; k++) this.move(a + ((b - a) * k) / 5);
    if (release) this.release(b);
  }

  /** Once nothing is being read, so that the next test can have the table. */
  async destroy(): Promise<void> {
    await this.settle();
    this.chart.destroy();
    vi.mocked(Date.now).mockRestore?.();
    document.body.replaceChildren();
  }
}
