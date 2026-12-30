/**
 * @vitest-environment jsdom
 *
 * A click on a numeric chart's bar keeps the rows the bar shows, against
 * real DuckDB-WASM. Each case clicks every bar with mouse events and counts
 * the rows the emitted filter keeps.
 *
 * Two readings of a number went wrong here. A DECIMAL reached the chart as
 * the bridge converts one, 19.99 as 19.990000000000002, and the filter looked
 * for that. And DuckDB reads a long fraction written plainly as a DECIMAL,
 * whose cast to DOUBLE or FLOAT can be the neighbouring number, so the top
 * bar lost the highest score.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ColumnSchema, DataType, Filter } from '@/core/types';
import { filtersToWhereClause } from '@/filters/FilterSQL';
import type { HistogramData } from '@/visualizations/histogram/HistogramData';
import { Histogram } from '@/visualizations/histogram/Histogram';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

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

/** Random numbers in [0, 1) with 53 random bits, the same for the same seed. */
function randomDoubles(seed: number): () => number {
  let a = seed;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  return () => ((next() >>> 5) * 67108864 + (next() >>> 6)) / 9007199254740992;
}

/** Make the table `t` with a column `v` of `originalType` holding `values`. */
async function makeTable(originalType: string, values: readonly (string | number)[]) {
  const rows = values.map((value) => `('${value}')`).join(', ');
  await harness.conn.query(
    `CREATE OR REPLACE TABLE t AS SELECT CAST(s AS ${originalType}) AS v FROM (VALUES ${rows}) x(s)`,
  );
}

async function countRows(where: string): Promise<number> {
  const [row] = await bridge.query<{ n: number }>(`SELECT COUNT(*) AS n FROM t WHERE ${where}`);
  return Number(row!.n);
}

interface Clickable {
  canvas: HTMLCanvasElement;
  data: HistogramData;
  barPositions: { x: number; width: number; binIndex: number }[];
}

async function makeChart(
  type: DataType,
  originalType: string,
  filters: Filter[] = [],
): Promise<{ chart: Histogram; emitted: Filter[] }> {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({ width: 300, height: 60, left: 0, top: 0 }) as DOMRect;
  document.body.appendChild(container);
  const emitted: Filter[] = [];
  const column: ColumnSchema = { name: 'v', type, nullable: true, originalType };
  const chart = new Histogram(container, column, {
    tableName: 't',
    bridge,
    filters,
    onFilterChange: (filter) => emitted.push(filter),
  });
  await chart.waitForData();
  return { chart, emitted };
}

/** Press on the middle of bar `from` and release on the middle of bar `to`. */
function drag(chart: Histogram, from: number, to: number): void {
  const { canvas, barPositions } = chart as unknown as Clickable;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 60 }) as DOMRect;
  const at = (index: number): MouseEventInit => {
    const bar = barPositions.find((position) => position.binIndex === index)!;
    return { clientX: bar.x + bar.width / 2, clientY: 25, bubbles: true };
  };
  canvas.dispatchEvent(new MouseEvent('mousedown', at(from)));
  if (from !== to) canvas.dispatchEvent(new MouseEvent('mousemove', at(to)));
  window.dispatchEvent(new MouseEvent('mouseup', at(to)));
  canvas.dispatchEvent(new MouseEvent('click', at(to)));
}

/** The rows each bar shows, and the rows its filter keeps when it is clicked. */
async function clickEveryBar(type: DataType, originalType: string) {
  const shown: number[] = [];
  const kept: number[] = [];
  const probe = await makeChart(type, originalType);
  const { bins } = (probe.chart as unknown as Clickable).data;
  probe.chart.destroy();
  for (let i = 0; i < bins.length; i++) {
    if (bins[i]!.count === 0) continue;
    const { chart, emitted } = await makeChart(type, originalType);
    drag(chart, i, i);
    chart.destroy();
    expect(emitted).toHaveLength(1);
    shown.push(bins[i]!.count);
    kept.push(await countRows(filtersToWhereClause(emitted)));
  }
  return { shown, kept };
}

const repeat = (values: readonly (string | number)[], times: number) =>
  Array.from({ length: times }, () => values).flat();

describe('a click on a bar of a column with few values', () => {
  it.each([
    ['prices', 'decimal', 'DECIMAL(10,2)', ['0.35', '5.00', '9.99', '19.99', '49.50']],
    ['one decimal', 'decimal', 'DECIMAL(4,1)', ['0.1', '0.3', '0.6', '0.7']],
    ['a wide decimal', 'decimal', 'DECIMAL(38,20)', ['0.35', '1.1', '4.35', '19.99', '0.07']],
    ['a single price', 'decimal', 'DECIMAL(10,2)', ['0.35']],
    ['floats', 'float', 'FLOAT', ['0.1', '0.3', '0.7', '2.5', '1234.56']],
    ['thirteenths', 'float', 'DOUBLE', [1 / 13, 2 / 13, 3 / 13, 4 / 13, 5 / 13]],
    ['whole numbers', 'integer', 'BIGINT', [-3, 0, 7, 12, 9007199254740991]],
  ] as const)('keeps its rows: %s', async (_name, type, originalType, values) => {
    await makeTable(originalType, repeat(values, 20));
    const { shown, kept } = await clickEveryBar(type, originalType);
    expect(shown).toEqual(values.map(() => 20));
    expect(kept).toEqual(shown);
  });

  it('keeps the rows of every bar a selection covers', async () => {
    await makeTable('DECIMAL(10,2)', repeat(['0.35', '5.00', '9.99', '19.99', '49.50'], 20));
    const { chart, emitted } = await makeChart('decimal', 'DECIMAL(10,2)');
    drag(chart, 0, 4);
    chart.destroy();
    expect(emitted).toEqual([{ type: 'set', column: 'v', values: [0.35, 5, 9.99, 19.99, 49.5] }]);
    expect(await countRows(filtersToWhereClause(emitted))).toBe(100);
  });

  it('counts the bars again under a filter, a single value included', async () => {
    const filters: Filter[] = [{ type: 'raw-sql', column: '__raw_sql_1__', id: '1', sql: 'true' }];
    for (const values of [['0.35'], ['0.35', '19.99']]) {
      await makeTable('DECIMAL(10,2)', repeat(values, 20));
      const { chart } = await makeChart('decimal', 'DECIMAL(10,2)', filters);
      const { bins } = (chart as unknown as Clickable).data;
      chart.destroy();
      expect(bins.map((bin) => bin.count)).toEqual(values.map(() => 20));
    }
  });

  it('reads the values of a column named like the query’s own columns', async () => {
    for (const name of ['value', 'count']) {
      await makeTable('DECIMAL(10,2)', repeat(['0.35', '19.99'], 20));
      await harness.conn.query(`ALTER TABLE t RENAME v TO "${name}"`);
      const container = document.createElement('div');
      const chart = new Histogram(
        container,
        { name, type: 'decimal', nullable: true, originalType: 'DECIMAL(10,2)' },
        { tableName: 't', bridge, filters: [] },
      );
      await chart.waitForData();
      const { bins } = (chart as unknown as Clickable).data;
      chart.destroy();
      expect(bins).toEqual([
        { x0: 0.35, x1: 0.35, count: 20 },
        { x0: 19.99, x1: 19.99, count: 20 },
      ]);
    }
  });
});

describe('the top bar of a column of scores', () => {
  it.each([
    ['float', 'DOUBLE'],
    ['float', 'FLOAT'],
    ['decimal', 'DECIMAL(18,16)'],
  ] as const)('keeps the highest score: %s, %s', async (type, originalType) => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 25; seed++) {
      await makeTable(originalType, Array.from({ length: 300 }, randomDoubles(seed)));
      const { chart, emitted } = await makeChart(type, originalType);
      const { bins } = (chart as unknown as Clickable).data;
      const last = bins.length - 1;
      drag(chart, last, last);
      chart.destroy();
      const where = filtersToWhereClause(emitted);
      if ((await countRows(`${where} AND v = (SELECT MAX(v) FROM t)`)) === 0) {
        wrong.push(`seed ${seed}: ${where}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
