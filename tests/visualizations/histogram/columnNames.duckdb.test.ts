/**
 * The bin queries of a table whose columns are named as the queries name
 * their own results. DuckDB takes a column of the table before an alias in
 * GROUP BY, and the alias before the column in ORDER BY.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { fetchDateHistogramData } from '@/visualizations/histogram/DateHistogramData';
import { fetchHistogramData } from '@/visualizations/histogram/HistogramData';
import { fetchIntervalHistogramData } from '@/visualizations/histogram/IntervalHistogramData';
import { fetchTimeHistogramData } from '@/visualizations/histogram/TimeHistogramData';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

const ROWS = 2000;

/** 2,000 rows whose first column, 20 values of 100 rows each, has the given name. */
async function tableWith(name: string): Promise<string> {
  const table = `names_${name}`;
  await harness.conn.query(`
    CREATE OR REPLACE TABLE "${table}" AS SELECT
      (i % 20)::INTEGER AS "${name}",
      i::INTEGER AS id,
      (i * 7919 % 991) / 4 AS price,
      TIMESTAMP '1990-01-01' + INTERVAL 1 DAY * i * 10 AS seen,
      TIME '00:00:00' + INTERVAL 1 SECOND * (i * 7919 % 86400) AS at,
      INTERVAL 1 MINUTE * (i * 7919 % 5000) AS took
    FROM range(${ROWS}) r(i)
  `);
  return table;
}

/** The bars' counts of every chart of the table, the named column's first. */
async function bars(name: string): Promise<number[][]> {
  const table = await tableWith(name);
  const charts = await Promise.all([
    fetchHistogramData(table, name, 15, [], bridge),
    fetchHistogramData(table, 'id', 15, [], bridge),
    fetchHistogramData(table, 'price', 15, [], bridge),
    // 55 years, past what calendar bars cover, so equal-width ones.
    fetchDateHistogramData(table, 'seen', [], bridge, 15),
    fetchTimeHistogramData(table, 'at', [], bridge, 15, 'TIME'),
    fetchIntervalHistogramData(table, 'took', [], bridge, 15),
  ]);
  return charts.map((chart) => chart.bins.map((bin) => bin.count));
}

describe('a column named as the bin queries name their results', () => {
  it.each(['bin_idx', 'BIN_IDX', 'count', 'value', 'min_value', '__dt_f'])(
    '%s: every chart of the table draws the bars it has under another name',
    async (name) => {
      const expected = await bars('plain');
      for (const counts of expected) {
        expect(counts.reduce((sum, count) => sum + count, 0)).toBe(ROWS);
      }
      expect(await bars(name)).toEqual(expected);
    },
  );

  it.each(['plain', 'count'])(
    'a number column named %s with few values has its bars in the order of the values',
    async (name) => {
      await harness.conn.query(`
        CREATE OR REPLACE TABLE few_values AS
        SELECT v::INTEGER AS "${name}" FROM (VALUES (1), (1), (1), (2), (3), (3)) t(v)
      `);
      const { bins } = await fetchHistogramData('few_values', name, 15, [], bridge);
      expect(bins.map(({ x0, count }) => [x0, count])).toEqual([
        [1, 3],
        [2, 1],
        [3, 2],
      ]);
    },
  );
});
