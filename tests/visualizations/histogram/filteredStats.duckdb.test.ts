/**
 * @vitest-environment jsdom
 *
 * Under a filter, the stats a chart reports describe the rows that pass it,
 * the smallest and largest value included, while the chart keeps the whole
 * column's axis: its bars and labels are drawn from the unfiltered range.
 *
 * Every column of the fixture grows with `id`, so the rows 40 to 49 of 100
 * have neither the smallest nor the largest value of any of them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColumnSchema, DataType, Filter } from '@/core/types';
import type { ColumnStatsData } from '@/statistics/ColumnStatsTypes';
import type { BaseVisualization, VisualizationOptions } from '@/visualizations/BaseVisualization';
import { DateHistogram } from '@/visualizations/histogram/DateHistogram';
import { Histogram } from '@/visualizations/histogram/Histogram';
import { IntervalHistogram } from '@/visualizations/histogram/IntervalHistogram';
import { TimeHistogram } from '@/visualizations/histogram/TimeHistogram';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;
const fillText = vi.fn();

type ChartClass = new (
  container: HTMLElement,
  column: ColumnSchema,
  options: VisualizationOptions,
) => BaseVisualization;

beforeAll(async () => {
  const context = new Proxy({ fillText } as Record<string, unknown>, {
    get: (target, name: string) =>
      name === 'measureText'
        ? (text: string) => ({ width: text.length * 5 })
        : (target[name] ??= vi.fn()),
  });
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(context) as never;
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ width: 150, height: 60, top: 0, left: 0, bottom: 60, right: 150, x: 0, y: 0 }) as DOMRect;
  window.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;

  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
  await harness.conn.query(`
    CREATE TABLE filtered_stats AS SELECT
      i::INTEGER AS id,
      (i * 10)::INTEGER AS n_int,
      i * 1.5::DOUBLE AS n_dbl,
      (i * 0.5)::DECIMAL(10, 2) AS n_dec,
      (i // 30)::INTEGER AS n_few,
      CASE WHEN i = 45 THEN 'NaN'::DOUBLE ELSE i::DOUBLE END AS n_nan,
      DATE '2020-01-01' + i::INTEGER AS d,
      TIMESTAMP '2020-01-01 06:00:00' + INTERVAL 1 HOUR * i AS ts,
      TIME '00:00:00' + INTERVAL 10 MINUTE * i AS t,
      INTERVAL 1 HOUR * i AS iv
    FROM range(100) r(i)
  `);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

beforeEach(() => {
  fillText.mockClear();
});

/** The stats and the axis labels of one column's chart, before and under a filter. */
async function chart(
  Chart: ChartClass,
  name: string,
  type: DataType,
  originalType: string,
  filters: Filter[],
): Promise<{ whole: ColumnStatsData; stats: ColumnStatsData; labels: string[][] }> {
  const reported: ColumnStatsData[] = [];
  const viz = new Chart(
    document.createElement('div'),
    { name, type, nullable: true, originalType },
    {
      tableName: 'filtered_stats',
      bridge,
      filters: [],
      onDefaultStatsChange: (stats) => reported.push(stats),
      onError: (error) => {
        throw error;
      },
    },
  );
  const drawn = (): string[] => fillText.mock.calls.map(([text]) => String(text));
  await viz.fetchData();
  viz.render();
  fillText.mockClear();
  viz.render();
  const before = drawn();
  const whole = reported.at(-1)!;
  await viz.updateFilters(filters);
  fillText.mockClear();
  viz.render();
  const after = drawn();
  viz.destroy();
  return { whole, stats: reported.at(-1)!, labels: [before, after] };
}

const rows = (min: number, max: number): Filter[] => [
  { type: 'range', column: 'id', min, max, maxInclusive: true },
];

describe('the stats of a chart under a filter that drops the extremes', () => {
  it.each([
    ['an integer column', 'n_int', 'integer', 'INTEGER', [0, 990], [400, 490]],
    ['a double column', 'n_dbl', 'float', 'DOUBLE', [0, 148.5], [60, 73.5]],
    ['a decimal column', 'n_dec', 'decimal', 'DECIMAL(10,2)', [0, 49.5], [20, 24.5]],
    ['a column with a bar for each value', 'n_few', 'integer', 'INTEGER', [0, 3], [1, 1]],
    ['a column holding NaN', 'n_nan', 'float', 'DOUBLE', [0, 99], [40, 49]],
  ] as const)('%s', async (_what, name, type, originalType, whole, filtered) => {
    const result = await chart(Histogram, name, type, originalType, rows(40, 49));
    expect(result.whole).toMatchObject({ kind: 'numeric', min: whole[0], max: whole[1] });
    expect(result.stats).toMatchObject({
      kind: 'numeric',
      filteredTotalRows: 10,
      min: filtered[0],
      max: filtered[1],
    });
    expect(result.labels[0]!.length).toBeGreaterThan(0);
    expect(result.labels[1]).toEqual(result.labels[0]);
  });

  it.each([
    ['a date column', 'd', 'date', 'DATE', '2020-02-10T00:00:00.000Z', '2020-02-19T00:00:00.000Z'],
    [
      'a timestamp column',
      'ts',
      'timestamp',
      'TIMESTAMP',
      '2020-01-02T22:00:00.000Z',
      '2020-01-03T07:00:00.000Z',
    ],
  ] as const)('%s', async (_what, name, type, originalType, min, max) => {
    const result = await chart(DateHistogram, name, type, originalType, rows(40, 49));
    expect(result.whole).toMatchObject({ kind: 'temporal' });
    expect(result.stats).toMatchObject({ kind: 'temporal', filteredTotalRows: 10, min, max });
    expect(result.labels[0]!.length).toBeGreaterThan(0);
    expect(result.labels[1]).toEqual(result.labels[0]);
  });

  it('a time column', async () => {
    const result = await chart(TimeHistogram, 't', 'time', 'TIME', rows(40, 49));
    expect(result.whole).toMatchObject({ kind: 'time', minSeconds: 0, maxSeconds: 99 * 600 });
    expect(result.stats).toMatchObject({
      kind: 'time',
      filteredTotalRows: 10,
      minSeconds: 40 * 600,
      maxSeconds: 49 * 600,
    });
    expect(result.labels[1]).toEqual(result.labels[0]);
  });

  it('an interval column', async () => {
    const result = await chart(IntervalHistogram, 'iv', 'interval', 'INTERVAL', rows(40, 49));
    expect(result.whole).toMatchObject({ kind: 'interval', minDisplay: '0s' });
    expect(result.stats).toMatchObject({
      kind: 'interval',
      filteredTotalRows: 10,
      minDisplay: '1d 16h',
      maxDisplay: '2d 1h',
    });
    expect(result.labels[1]).toEqual(result.labels[0]);
  });

  it('has no smallest or largest value when no row passes, or none that the chart can draw', async () => {
    const none = await chart(Histogram, 'n_int', 'integer', 'INTEGER', rows(500, 600));
    expect(none.stats).toMatchObject({ filteredTotalRows: 0, min: null, max: null });
    const nan = await chart(Histogram, 'n_nan', 'float', 'DOUBLE', rows(45, 45));
    expect(nan.stats).toMatchObject({
      filteredTotalRows: 1,
      min: null,
      max: null,
      nonFiniteCount: 1,
    });
    const dates = await chart(DateHistogram, 'd', 'date', 'DATE', rows(500, 600));
    expect(dates.stats).toMatchObject({ filteredTotalRows: 0, min: null, max: null });
  });
});
