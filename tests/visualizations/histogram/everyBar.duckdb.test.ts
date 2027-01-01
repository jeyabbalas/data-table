/**
 * @vitest-environment jsdom
 *
 * The rule every chart bar follows, against real DuckDB-WASM: the filter a
 * selection of bars makes keeps exactly the rows those bars show, and the
 * chart drawn under that filter selects the same bars again.
 *
 * Each case builds a column, draws its chart, and selects each bar, each pair
 * of neighbours and all bars.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ColumnSchema, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import { filterToSQL } from '@/filters/FilterSQL';
import type { BaseVisualization } from '@/visualizations/BaseVisualization';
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

/** What the charts keep to themselves, and the tests read. */
interface Inside {
  data: { bins: { count: number }[]; nullCount: number; nonFiniteCount?: number };
  brushState: { committed: boolean; startBinIndex: number; endBinIndex: number };
  emitBrushFilter(): void;
  formatBinRange(index: number): string;
}

interface Chart {
  chart: BaseVisualization & Inside;
  emitted: (Filter | null)[];
  errors: unknown[];
}

/** The chart of the column `v` of the table `t`. */
async function drawChart(maxBins?: number): Promise<Chart> {
  const [described] = await bridge.query<{ column_type: string }>('DESCRIBE t');
  const originalType = described!.column_type;
  const type = mapDuckDBType(originalType);
  const column: ColumnSchema = { name: 'v', type, nullable: true, originalType };
  const emitted: (Filter | null)[] = [];
  const errors: unknown[] = [];
  const chart = new Histogram(document.createElement('div'), column, {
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

async function countRows(where: string): Promise<number> {
  const [row] = await bridge.query<{ n: number }>(`SELECT COUNT(*) AS n FROM t WHERE ${where}`);
  return Number(row!.n);
}

/**
 * Everything that is wrong with the bars of the chart of `select`'s column
 * `v`: rows that no bar shows, a selection whose filter keeps other rows than
 * its bars show, or one that comes back as other bars.
 */
async function wrongBars(select: string, maxBins?: number): Promise<string[]> {
  await harness.conn.query(`CREATE OR REPLACE TABLE t AS ${select}`);
  const { chart, emitted, errors } = await drawChart(maxBins);
  if (errors.length > 0) return [`no chart: ${String(errors[0])}`];
  const wrong: string[] = [];
  const { bins, nullCount, nonFiniteCount = 0 } = chart.data;
  const counts = bins.map((bin) => bin.count);
  const sum = (from: number, to: number): number =>
    counts.slice(from, to + 1).reduce((total, count) => total + count, 0);

  const rows = await countRows('TRUE');
  if (sum(0, counts.length) + nullCount + nonFiniteCount !== rows) {
    wrong.push(`the bars show ${sum(0, counts.length)} of ${rows - nullCount} rows`);
  }

  const selectBars = async (from: number, to: number): Promise<void> => {
    emitted.length = 0;
    chart.brushState.startBinIndex = from;
    chart.brushState.endBinIndex = to;
    chart.emitBrushFilter();
    const filter = emitted[0];
    const shown = sum(from, to);
    const name = `bars ${from}–${to} of ${counts.length} (${chart.formatBinRange(from)})`;
    if (!filter) {
      if (shown > 0) wrong.push(`${name}: no filter`);
      return;
    }
    const sql = filterToSQL(filter);
    let kept: number | string;
    try {
      kept = await countRows(sql);
    } catch (error) {
      kept = String(error).slice(0, 120);
    }
    if (kept !== shown) wrong.push(`${name}: shows ${shown}, ${sql} keeps ${kept}`);
    if (shown === 0 || typeof kept === 'string') return;

    await chart.updateFilters([filter]);
    const { committed, startBinIndex, endBinIndex } = chart.brushState;
    if (!committed || startBinIndex !== from || endBinIndex !== to) {
      const selected = committed ? `bars ${startBinIndex}–${endBinIndex}` : 'none';
      wrong.push(`${name}: ${sql} comes back as ${selected}`);
    }
    const drawn = chart.data.bins.map((bin) => bin.count);
    const expected = counts.map((count, i) => (i >= from && i <= to ? count : 0));
    if (String(drawn) !== String(expected)) {
      wrong.push(`${name}: under ${sql} the bars show ${String(drawn)}`);
    }
    await chart.updateFilters([]);
  };

  for (let i = 0; i < counts.length; i++) {
    await selectBars(i, i);
    if (i > 0) await selectBars(i - 1, i);
  }
  if (counts.length > 2) await selectBars(0, counts.length - 1);
  chart.destroy();
  return wrong;
}

/** SQL for a table `v` of `type` holding each of `values` `times` times. */
const valuesSQL = (type: string, values: readonly (string | number)[], times = 1): string =>
  `SELECT CAST(s AS ${type}) AS v FROM (VALUES ${values.map((v) => `('${v}')`).join(', ')}) x(s), range(${times})`;

/** SQL for 400 numbers in [0, 1), the same ones for the same seed. */
const randomSQL = (seed: number, value: string): string =>
  `SELECT ${value} AS v FROM (SELECT hash(i * 1000 + ${seed}) AS h FROM range(400) r(i))`;

const SEEDS = Array.from({ length: 8 }, (_, seed) => seed + 1);

describe('numbers: a selection of bars keeps the rows the bars show', () => {
  it.each([
    ['ids of 19 digits', `(1728000000000000000 + h % 1000000000000000)::BIGINT`],
    ['nanoseconds since 1970', `(1700000000000000000 + h % 86400000000000)::BIGINT`],
    ['64-bit hashes', 'h::UBIGINT'],
    ['signed 64-bit hashes', '(h::HUGEINT - 9223372036854775808)::BIGINT'],
    ['128-bit ids', '(h::HUGEINT * (h % 4611686018427387904)::HUGEINT)::HUGEINT'],
    ['unsigned 128-bit ids', '(h::UHUGEINT * 18446744073709551615::UHUGEINT)::UHUGEINT'],
    ['whole numbers near 2^53', '(9007199254740992 - 500 + h % 1000)::BIGINT'],
    ['counts', '(h % 1000000)::INTEGER'],
    ['scores', 'h / 18446744073709551616.0::DOUBLE'],
    ['single-precision scores', '(h / 18446744073709551616.0::DOUBLE)::FLOAT'],
    ['doubles with one decimal', '(h % 1000) / 10::DOUBLE'],
    ['floats with one decimal', '((h % 1000) / 10::DOUBLE)::FLOAT'],
    ['decimals with one decimal', '((h % 1000) / 10::DOUBLE)::DECIMAL(4,1)'],
    ['prices', '((h % 1000000) / 100::DOUBLE)::DECIMAL(10,2)'],
    ['decimals of 24 digits', `(CAST(h AS DECIMAL(20,0)) * 0.0000000000000001)::DECIMAL(38,16)`],
  ])('%s', async (_name, value) => {
    const wrong: string[] = [];
    for (const seed of SEEDS) wrong.push(...(await wrongBars(randomSQL(seed, value))));
    expect(wrong).toEqual([]);
  });

  it('scores: the lowest one is in the first bar', async () => {
    // DuckDB read the minimum in the query's text one step too high in about
    // one column in eight, and the row that holds it was in no bar.
    const lost: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      await harness.conn.query(
        `CREATE OR REPLACE TABLE t AS ${randomSQL(seed, 'h / 18446744073709551616.0::DOUBLE')}`,
      );
      const { chart } = await drawChart();
      const shown = chart.data.bins.reduce((total, bin) => total + bin.count, 0);
      if (shown !== 400) lost.push(seed);
      chart.destroy();
    }
    expect(lost).toEqual([]);
  });

  it.each([
    ['ids of 19 digits', 'BIGINT', ['1790000000000000350', '1790000000000000351', '7']],
    ['one id of 19 digits', 'BIGINT', ['1790000000000000350']],
    ['the ends of BIGINT', 'BIGINT', ['-9223372036854775808', '0', '9223372036854775807']],
    ['the ends of UBIGINT', 'UBIGINT', ['0', '1', '18446744073709551615']],
    ['the ends of UHUGEINT', 'UHUGEINT', ['0', '1', '340282366920938463463374607431768211455']],
    ['the largest UHUGEINT', 'UHUGEINT', ['340282366920938463463374607431768211455']],
    [
      'decimals of 38 digits',
      'DECIMAL(38,20)',
      ['64.95865087295948712345', '64.95865087295948712346', '1.5'],
    ],
  ] as const)('few values: %s', async (_name, type, values) => {
    expect(await wrongBars(valuesSQL(type, values, 20))).toEqual([]);
  });

  it('labels the largest UHUGEINT as the number it is', async () => {
    await harness.conn.query(
      `CREATE OR REPLACE TABLE t AS ${valuesSQL('UHUGEINT', ['5', `${2n ** 128n - 1n}`])}`,
    );
    const { chart } = await drawChart();
    expect(chart.data.bins.map((_, index) => chart.formatBinRange(index))).toEqual([
      '5',
      '3.40e+38',
    ]);
    chart.destroy();
  });

  it.each([
    ['the ends of BIGINT', 'BIGINT', ['-9223372036854775808', '9223372036854775807']],
    ['the ends of UBIGINT', 'UBIGINT', ['0', '18446744073709551615']],
    ['the ends of HUGEINT', 'HUGEINT', [`-${2n ** 127n}`, `${2n ** 127n - 1n}`]],
    ['the ends of UHUGEINT', 'UHUGEINT', ['0', `${2n ** 128n - 1n}`]],
  ] as const)('%s with values between them', async (_name, type, ends) => {
    expect(await wrongBars(valuesSQL(type, [...ends, 5, 6, 7, 8, 9]))).toEqual([]);
  });
});
