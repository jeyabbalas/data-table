/**
 * @vitest-environment jsdom
 *
 * The bars of a column of whole numbers, against real DuckDB-WASM: each holds
 * as many numbers as the others, so that data without peaks shows none.
 */
import { describe, expect, it } from 'vitest';

import { drawChart, harness, wrongBars, type Chart } from '../../helpers/everyBar';

/** The chart of every whole number from `first` to `last`, each `times` times. */
async function drawEach(
  first: number,
  last: number,
  {
    times = 100,
    type = 'INTEGER',
    maxBins,
  }: { times?: number; type?: string; maxBins?: number } = {},
): Promise<Chart['chart'] & { labels: string[]; counts: number[] }> {
  await harness.conn.query(`CREATE OR REPLACE TABLE t AS
    SELECT CAST(n AS ${type}) AS v FROM range(${first}, ${last + 1}) a(n), range(${times})`);
  const { chart } = await drawChart(maxBins);
  chart.destroy();
  return Object.assign(chart, {
    labels: chart.data.bins.map((_, i) => chart.formatBinRange(i)),
    counts: chart.data.bins.map((bin) => bin.count),
  });
}

describe('bars of whole numbers', () => {
  it.each([
    ['a rating', 1, 10],
    ['a month', 1, 12],
    ['the hour of the day', 0, 23],
    ['the minute of the hour', 0, 59],
    ['a day of the month', 1, 31],
    ['an age', 18, 65],
    ['percent', 0, 100],
    ['a year', 1990, 2024],
    ['numbers on both sides of zero', -20, 20],
  ])('%s, each number as often: no bar but the last is lower', async (_name, first, last) => {
    for (const type of ['INTEGER', 'DECIMAL(9,0)']) {
      const { counts } = await drawEach(first, last, { type });
      expect(counts.length).toBeGreaterThanOrEqual(5);
      expect(counts.length).toBeLessThanOrEqual(15);
      expect(new Set(counts.slice(0, -1)).size).toBe(1);
      // The last one ends at the column's maximum.
      expect(counts.at(-1)!).toBeLessThanOrEqual(counts[0]!);
      expect(counts.at(-1)!).toBeGreaterThan(0);
      expect(counts.reduce((sum, count) => sum + count)).toBe((last - first + 1) * 100);
    }
  });

  it('are called by the numbers they hold', async () => {
    expect((await drawEach(1, 7)).labels).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    const { labels } = await drawEach(0, 23, { times: 1000 });
    expect(labels.slice(0, 2)).toEqual(['0 – 1', '2 – 3']);
    expect(labels.at(-1)).toBe('22 – 23');
  });

  it('a few rows of a narrow range still have a bar for each number', async () => {
    await harness.conn.query(
      `CREATE OR REPLACE TABLE t AS SELECT unnest([1, 2, 2, 5, 6, 8, 9, 9, 9])::INTEGER AS v`,
    );
    const { chart } = await drawChart();
    chart.destroy();
    expect(chart.data.bins.map((bin) => bin.count)).toEqual([1, 2, 0, 0, 1, 1, 0, 1, 3]);
  });

  it('filter by the first and the last number they hold, both kept', async () => {
    await harness.conn.query(`CREATE OR REPLACE TABLE t AS
      SELECT (i % 24)::INTEGER AS v FROM range(24000) r(i)`);
    const { chart, emitted } = await drawChart();
    const select = (from: number, to: number): unknown => {
      emitted.length = 0;
      chart.brushState.startBinIndex = from;
      chart.brushState.endBinIndex = to;
      chart.emitBrushFilter();
      return emitted[0];
    };
    expect(select(1, 2)).toEqual({
      column: 'v',
      type: 'range',
      min: 2,
      max: 5,
      maxInclusive: true,
    });
    chart.destroy();

    await harness.conn.query(`CREATE OR REPLACE TABLE t AS
      SELECT (i % 10)::INTEGER AS v FROM range(1000) r(i)`);
    const ten = await drawChart();
    ten.chart.brushState.startBinIndex = ten.chart.brushState.endBinIndex = 3;
    ten.chart.emitBrushFilter();
    ten.chart.destroy();
    expect(ten.emitted).toEqual([{ column: 'v', type: 'point', value: 3 }]);
  });

  it('light up under a filter saved when a bar left its end out', async () => {
    await harness.conn.query(`CREATE OR REPLACE TABLE t AS
      SELECT (i % 24)::INTEGER AS v FROM range(24000) r(i)`);
    const { chart } = await drawChart();
    await chart.updateFilters([{ type: 'range', column: 'v', min: 2, max: 6 }]);
    expect(chart.brushState).toMatchObject({ committed: true, startBinIndex: 1, endBinIndex: 2 });
    chart.destroy();
  });

  it.each(['TINYINT', 'UTINYINT', 'SMALLINT', 'BIGINT', 'UBIGINT', 'HUGEINT', 'DECIMAL(38,0)'])(
    'keep the rows they show: %s',
    async (type) => {
      for (const last of [9, 14, 15, 16, 47, 120]) {
        expect(
          await wrongBars(
            `SELECT CAST(hash(i) % ${last + 1} AS ${type}) AS v FROM range(300) r(i)`,
          ),
        ).toEqual([]);
      }
    },
  );

  it('the whole of BIGINT and of UHUGEINT', async () => {
    for (const [type, least, greatest] of [
      ['BIGINT', -(2n ** 63n), 2n ** 63n - 1n],
      ['UHUGEINT', 0n, 2n ** 128n - 1n],
    ] as const) {
      const values = [least, greatest, 1, 2, 3, 4, 5, 6, 7].map((v) => `('${v}')`).join(', ');
      expect(
        await wrongBars(`SELECT CAST(s AS ${type}) AS v FROM (VALUES ${values}) x(s), range(5)`),
      ).toEqual([]);
    }
  });

  it('keep to `maxBins`, and take an endless one for the default', async () => {
    expect((await drawEach(0, 99, { maxBins: 7 })).counts.length).toBeLessThanOrEqual(7);
    expect((await drawEach(0, 99_999, { times: 1, maxBins: Infinity })).counts.length).toBeLessThan(
      200,
    );
  });
});
