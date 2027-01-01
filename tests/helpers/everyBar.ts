/**
 * The rule every chart bar follows, against real DuckDB-WASM: the filter a
 * selection of bars makes keeps exactly the rows those bars show, and the
 * chart drawn under that filter selects the same bars again.
 *
 * `wrongBars` builds a column, draws its chart, and selects each bar, each
 * pair of neighbours and all bars. The `everyBar.*.duckdb.test.ts` files of
 * `tests/visualizations/histogram/` use it, one file for each kind of column
 * so that they run side by side. They need jsdom.
 */
import { afterAll, beforeAll, vi } from 'vitest';

import type { ColumnSchema, DataType, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import { filterToSQL } from '@/filters/FilterSQL';
import type { BaseVisualization } from '@/visualizations/BaseVisualization';
import { DateHistogram } from '@/visualizations/histogram/DateHistogram';
import { Histogram } from '@/visualizations/histogram/Histogram';
import { IntervalHistogram } from '@/visualizations/histogram/IntervalHistogram';
import { TimeHistogram } from '@/visualizations/histogram/TimeHistogram';

import { createNodeDuckDB, type NodeDuckDBHarness } from './duckdbNode';
import { makeNodeBridge } from './nodeBridge';

// A test draws some twenty charts: seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

export let harness: NodeDuckDBHarness;
export let bridge: ReturnType<typeof makeNodeBridge>;

beforeAll(async () => {
  const context = new Proxy(
    { measureText: () => ({ width: 30 }) },
    {
      get: (target, key) => (key in target ? target[key as 'measureText'] : () => undefined),
      set: () => true,
    },
  );
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(context);
  global.ResizeObserver = class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  } as unknown as typeof ResizeObserver;
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

/** What the charts keep to themselves, and the tests read. */
export interface Inside {
  data: { bins: { count: number }[]; nullCount: number; nonFiniteCount?: number };
  brushState: { committed: boolean; startBinIndex: number; endBinIndex: number };
  emitBrushFilter(): void;
  formatBinRange(index: number): string;
}

export interface Chart {
  chart: BaseVisualization & Inside;
  emitted: (Filter | null)[];
  errors: unknown[];
}

const CHARTS: Partial<
  Record<
    DataType,
    typeof Histogram | typeof DateHistogram | typeof TimeHistogram | typeof IntervalHistogram
  >
> = {
  date: DateHistogram,
  timestamp: DateHistogram,
  time: TimeHistogram,
  interval: IntervalHistogram,
};

/** The chart of the column `v` of the table `t`. */
export async function drawChart(maxBins?: number): Promise<Chart> {
  const [described] = await bridge.query<{ column_type: string }>('DESCRIBE t');
  const originalType = described!.column_type;
  const type = mapDuckDBType(originalType);
  const column: ColumnSchema = { name: 'v', type, nullable: true, originalType };
  const emitted: (Filter | null)[] = [];
  const errors: unknown[] = [];
  const Chart = CHARTS[type] ?? Histogram;
  const chart = new Chart(document.createElement('div'), column, {
    tableName: 't',
    bridge,
    filters: [],
    ...(maxBins !== undefined && { maxBins }),
    onFilterChange: (filter) => emitted.push(filter),
    onError: (error) => errors.push(error),
  });
  await chart.waitForData();
  return { chart: chart as unknown as Chart['chart'], emitted, errors };
}

/**
 * How many rows of `t` each of `wheres` keeps, in one query, or the error of
 * the ones DuckDB refuses.
 */
async function countRows(wheres: readonly string[]): Promise<(number | string)[]> {
  const counts = wheres.map((where, i) => `COUNT(*) FILTER (WHERE ${where}) AS n${i}`);
  try {
    const [row] = await bridge.query<Record<string, number>>(`SELECT ${counts.join(', ')} FROM t`);
    return wheres.map((_, i) => Number(row![`n${i}`]));
  } catch (error) {
    if (wheres.length === 1) return [String(error).slice(0, 120)];
    const each: (number | string)[] = [];
    for (const where of wheres) each.push(...(await countRows([where])));
    return each;
  }
}

/**
 * Everything that is wrong with the bars of the chart of `select`'s column
 * `v`: rows that no bar shows, a selection whose filter keeps other rows than
 * its bars show, or one that comes back as other bars.
 */
export async function wrongBars(select: string, maxBins?: number): Promise<string[]> {
  await harness.conn.query(`CREATE OR REPLACE TABLE t AS ${select}`);
  const { chart, emitted, errors } = await drawChart(maxBins);
  if (errors.length > 0) return [`no chart: ${String(errors[0])}`];
  const wrong: string[] = [];
  const { bins, nullCount, nonFiniteCount = 0 } = chart.data;
  const counts = bins.map((bin) => bin.count);
  const last = counts.length - 1;
  const sum = (from: number, to: number): number =>
    counts.slice(from, to + 1).reduce((total, count) => total + count, 0);

  // Each bar, each pair of neighbours, and all bars.
  const pairs = counts.slice(1).map((_, i): [number, number] => [i, i + 1]);
  const selections = counts.map((_, i): [number, number] => [i, i]).concat(pairs);
  if (last > 1) selections.push([0, last]);

  const made: { from: number; to: number; shown: number; name: string; filter: Filter }[] = [];
  for (const [from, to] of selections) {
    emitted.length = 0;
    chart.brushState.startBinIndex = from;
    chart.brushState.endBinIndex = to;
    chart.emitBrushFilter();
    const name = `bars ${from}–${to} of ${counts.length} (${chart.formatBinRange(from)})`;
    const [filter] = emitted;
    if (filter) made.push({ from, to, shown: sum(from, to), name, filter });
    else if (sum(from, to) > 0) wrong.push(`${name}: no filter`);
  }

  const [rows, ...kept] = await countRows(['TRUE', ...made.map((one) => filterToSQL(one.filter))]);
  if (sum(0, last) + nullCount + nonFiniteCount !== rows) {
    wrong.push(`the bars show ${sum(0, last)} of ${Number(rows) - nullCount} rows`);
  }

  for (const [i, { from, to, shown, name, filter }] of made.entries()) {
    const sql = filterToSQL(filter);
    if (kept[i] !== shown) wrong.push(`${name}: shows ${shown}, ${sql} keeps ${kept[i]}`);
    if (shown === 0 || typeof kept[i] === 'string') continue;
    // Drawn again for each bar, all bars, and the pairs at either end.
    if (to === from + 1 && from > 0 && to < last) continue;

    await chart.updateFilters([filter]);
    const { committed, startBinIndex, endBinIndex } = chart.brushState;
    if (!committed || startBinIndex !== from || endBinIndex !== to) {
      const selected = committed ? `bars ${startBinIndex}–${endBinIndex}` : 'none';
      wrong.push(`${name}: ${sql} comes back as ${selected}`);
    }
    const drawn = chart.data.bins.map((bin) => bin.count);
    const expected = counts.map((count, j) => (j >= from && j <= to ? count : 0));
    if (String(drawn) !== String(expected)) {
      wrong.push(`${name}: under ${sql} the bars show ${String(drawn)}`);
    }
    await chart.updateFilters([]);
  }
  chart.destroy();
  return wrong;
}

/** Draw the chart of `select`'s column `v`, and give what each bar is called. */
export async function labels(select: string): Promise<string[]> {
  await harness.conn.query(`CREATE OR REPLACE TABLE t AS ${select}`);
  const { chart } = await drawChart();
  chart.destroy();
  return chart.data.bins.map((_, index) => chart.formatBinRange(index));
}

/** SQL for 400 times over `seconds` from `start`, both ends among them. */
export const timesSQL = (type: string, start: string, seconds: number, micros = 0): string =>
  `SELECT CAST(TIMESTAMP '${start}' + to_microseconds(CASE i WHEN 0 THEN 0 WHEN 1 THEN ${seconds} * 1000000::BIGINT
     ELSE (hash(i) % ${seconds})::BIGINT * 1000000 + (hash(i * 7) % ${micros + 1})::BIGINT END) AS ${type}) AS v
   FROM range(400) r(i)`;

const DAY = 86_400;
/** How long a column of dates runs for: one for each unit its bars can have. */
export const SPANS: readonly (readonly [string, number])[] = [
  ['8 seconds', 8],
  ['10 minutes', 600],
  ['12 hours', DAY / 2],
  ['10 days', 10 * DAY],
  ['80 days', 80 * DAY],
  ['a year', 364 * DAY],
  ['3 years', 3 * 365 * DAY],
  ['12 years', 12 * 365 * DAY],
  ['20 years', 20 * 365 * DAY],
  ['90 years', 90 * 365 * DAY],
];
