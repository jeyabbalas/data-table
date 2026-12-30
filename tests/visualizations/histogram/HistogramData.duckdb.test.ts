/**
 * Phase 6 — column-stats SQL correctness against real DuckDB-WASM.
 *
 * `HistogramData.fetchColumnStats` is the numeric-stats fetcher behind
 * `Histogram.fetchData` and `Histogram.emitDefaultStats`. It returns
 * MIN, MAX (cast to DOUBLE for consistent JS number types), COUNT(col)
 * (excludes NULLs by construction), COUNT(*) - COUNT(col) for
 * `nullCount`, APPROX_QUANTILE for q1/median/q3, and COUNT(DISTINCT col)
 * for `distinctCount`. AVG and STDDEV_POP are *not* part of this path —
 * they live in custom panels (`examples/13-custom-stats-panel/main.ts`).
 *
 * `DateHistogramData.fetchDateStats` returns `min` / `max` as `Date`
 * instances (not ISO strings), which is the contract consumers rely on.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { fetchColumnStats } from '@/visualizations/histogram/HistogramData';
import { fetchDateStats } from '@/visualizations/histogram/DateHistogramData';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

describe('column stats — NULL semantics, return types, distinct counts', () => {
  let harness: NodeDuckDBHarness;
  let bridge: ReturnType<typeof makeNodeBridge>;
  let counter = 0;
  const tableName = (suffix: string): string => `viz_stats_${suffix}_${++counter}`;

  beforeAll(async () => {
    harness = await createNodeDuckDB();
    bridge = makeNodeBridge(harness.conn);
  }, 30_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  describe('numeric — fetchColumnStats', () => {
    it('all-NULL column: count=0, nullCount=N, min/max/median = null, distinctCount=0', async () => {
      const t = tableName('all_null');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(NULL AS DOUBLE) AS v FROM range(8)`,
      );
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(stats.count).toBe(0);
      expect(stats.nullCount).toBe(8);
      expect(stats.min).toBeNull();
      expect(stats.max).toBeNull();
      expect(stats.median).toBeNull();
      expect(stats.distinctCount).toBe(0);
    });

    it('partial NULLs: COUNT(col) excludes NULLs; nullCount = COUNT(*) − COUNT(col)', async () => {
      const t = tableName('partial_null');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT v FROM (VALUES (1.0), (2.0), (NULL), (3.0), (NULL), (NULL), (4.0)) AS s(v)`,
      );
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(stats.count).toBe(4);
      expect(stats.nullCount).toBe(3);
      expect(stats.min).toBe(1);
      expect(stats.max).toBe(4);
      expect(stats.distinctCount).toBe(4);
      // Median of {1, 2, 3, 4} via APPROX_QUANTILE is between 2 and 3.
      expect(stats.median).not.toBeNull();
      expect(stats.median!).toBeGreaterThanOrEqual(2);
      expect(stats.median!).toBeLessThanOrEqual(3);
    });

    describe('the quartiles', () => {
      /** 5,000 values of a type, one in seven NULL, and their stats. */
      const statsOf = async (type: string, value: string) => {
        const t = tableName('quartiles');
        await harness.conn.query(
          `CREATE TABLE "${t}" AS
           SELECT CASE WHEN i % 7 = 0 THEN NULL ELSE CAST(${value} AS ${type}) END AS v
           FROM range(5000) r(i)`,
        );
        const checkFinite = type === 'FLOAT' || type === 'DOUBLE';
        const { q1, median, q3 } = await fetchColumnStats(t, 'v', [], bridge, checkFinite);
        return { table: t, quartiles: { q1, median, q3 } };
      };
      /** The same quartiles, each asked for by itself. */
      const oneByOne = async (table: string, value: string) => {
        const quantile = (q: number) => `CAST(APPROX_QUANTILE(${value}, ${q}) AS DOUBLE)`;
        const [row] = await bridge.query(`
          SELECT ${quantile(0.25)} AS q1, ${quantile(0.5)} AS median, ${quantile(0.75)} AS q3
          FROM "${table}" WHERE isfinite(CAST(v AS DOUBLE))`);
        return row as { q1: number; median: number; q3: number };
      };

      it.each([
        ['TINYINT', '(i * 37 % 240) - 120'],
        ['UTINYINT', 'i * 37 % 250'],
        ['INTEGER', '(i * 7919 % 100003) - 50000'],
        ['BIGINT', 'i * 7919 % 100003 + 1790000000000000000'],
        ['UBIGINT', '18446744073709551615::HUGEINT - i * 7919 % 100003'],
        ['HUGEINT', '(i * 7919 % 100003)::HUGEINT * 100000000000000000000'],
        ['UHUGEINT', '(i * 7919 % 100003)::HUGEINT * 100000000000000000000'],
        ['DOUBLE', "CASE WHEN i % 11 = 0 THEN 'NaN' ELSE (i * 7919 % 100003) / 7 END"],
      ])('%s: they are the ones DuckDB gives one by one', async (type, value) => {
        const { table, quartiles } = await statsOf(type, value);
        expect(quartiles).toEqual(await oneByOne(table, 'v'));
        expect(quartiles.q1!).toBeLessThan(quartiles.q3!);
      });

      it('FLOAT: they are those ones, as FLOATs', async () => {
        const { table, quartiles } = await statsOf('FLOAT', '(i * 7919 % 100003) / 7');
        const { q1, median, q3 } = await oneByOne(table, 'v');
        expect(quartiles).toEqual({
          q1: Math.fround(q1),
          median: Math.fround(median),
          q3: Math.fround(q3),
        });
      });

      it.each([
        ['DECIMAL(4,1)', '(i * 37 % 9000) / 10', 1],
        ['DECIMAL(10,2)', '(i * 7919 % 100003) / 100', 2],
        ['DECIMAL(18,4)', '(i * 7919 % 100003) / 100000', 4],
        ['DECIMAL(38,18)', '(i * 7919 % 100003) / 1000', 9],
      ])('%s: they keep their decimals', async (type, value, digits) => {
        const { table, quartiles } = await statsOf(type, value);
        // One by one, DuckDB rounds a DECIMAL's to whole numbers: 0 and 1
        // for a column of 0.0000 to 1.0000.
        const exact = await oneByOne(table, 'CAST(v AS DOUBLE)');
        const unit = 10 ** -digits;
        for (const name of ['q1', 'median', 'q3'] as const) {
          expect(Math.abs(quartiles[name]! - exact[name])).toBeLessThanOrEqual(unit);
        }
      });
    });

    it('integer columns are cast to DOUBLE: stats are JS numbers, not BigInt', async () => {
      const t = tableName('integer');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(range AS BIGINT) AS v FROM range(20)`,
      );
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(typeof stats.min).toBe('number');
      expect(typeof stats.max).toBe('number');
      expect(typeof stats.count).toBe('number');
      expect(typeof stats.distinctCount).toBe('number');
      expect(stats.min).toBe(0);
      expect(stats.max).toBe(19);
      expect(stats.count).toBe(20);
      expect(stats.distinctCount).toBe(20);
    });

    it('single-value column: min === max, distinctCount === 1', async () => {
      const t = tableName('single');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(7 AS DOUBLE) AS v FROM range(5)`,
      );
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(stats.min).toBe(7);
      expect(stats.max).toBe(7);
      expect(stats.count).toBe(5);
      expect(stats.distinctCount).toBe(1);
      expect(stats.median).toBe(7);
    });

    it('quantiles: q1 < median < q3 on a known distribution', async () => {
      const t = tableName('quantiles');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(range AS DOUBLE) AS v FROM range(101)`,
      );
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(stats.q1).not.toBeNull();
      expect(stats.median).not.toBeNull();
      expect(stats.q3).not.toBeNull();
      expect(stats.q1!).toBeLessThan(stats.median!);
      expect(stats.median!).toBeLessThan(stats.q3!);
      expect(stats.q1!).toBeGreaterThanOrEqual(0);
      expect(stats.q3!).toBeLessThanOrEqual(100);
    });

    it('range filter: stats reflect the filtered subset, not the full table', async () => {
      const t = tableName('filter_stats');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(range AS DOUBLE) AS v FROM range(100)`,
      );
      const stats = await fetchColumnStats(
        t,
        'v',
        [
          {
            type: 'range',
            column: 'v',
            min: 25,
            max: 75,
            maxInclusive: true,
          } as never,
        ],
        bridge,
      );
      expect(stats.count).toBe(51);
      expect(stats.min).toBe(25);
      expect(stats.max).toBe(75);
      expect(stats.distinctCount).toBe(51);
    });

    it('zero rows: count=0, nullCount=0, all min/max/median null, distinctCount=0', async () => {
      const t = tableName('empty');
      await harness.conn.query(`CREATE TABLE "${t}" (v DOUBLE)`);
      const stats = await fetchColumnStats(t, 'v', [], bridge);
      expect(stats.count).toBe(0);
      expect(stats.nullCount).toBe(0);
      expect(stats.min).toBeNull();
      expect(stats.max).toBeNull();
      expect(stats.distinctCount).toBe(0);
    });
  });

  describe('temporal — fetchDateStats returns Date instances', () => {
    it('TIMESTAMP column min/max are Date, not string (locks the consumer-visible type)', async () => {
      const t = tableName('date_types');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(ts AS TIMESTAMP) AS ts FROM (VALUES
          ('2024-01-01 00:00:00'),
          ('2024-06-15 12:00:00'),
          ('2024-12-31 23:59:59')
        ) AS s(ts)`,
      );
      const stats = await fetchDateStats(t, 'ts', [], bridge);
      expect(stats.min).toBeInstanceOf(Date);
      expect(stats.max).toBeInstanceOf(Date);
      expect(stats.count).toBe(3);
      expect(stats.nullCount).toBe(0);
      expect(stats.min!.getTime()).toBeLessThan(stats.max!.getTime());
    });

    it('DATE column round-trips through fetchDateStats as Date', async () => {
      const t = tableName('date_only');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(d AS DATE) AS d FROM (VALUES
          ('2024-01-01'),
          ('2024-12-31')
        ) AS s(d)`,
      );
      const stats = await fetchDateStats(t, 'd', [], bridge);
      expect(stats.min).toBeInstanceOf(Date);
      expect(stats.max).toBeInstanceOf(Date);
    });

    it('all-NULL date column: count=0, nullCount=N, min/max null', async () => {
      const t = tableName('date_null');
      await harness.conn.query(
        `CREATE TABLE "${t}" AS SELECT CAST(NULL AS TIMESTAMP) AS ts FROM range(4)`,
      );
      const stats = await fetchDateStats(t, 'ts', [], bridge);
      expect(stats.count).toBe(0);
      expect(stats.nullCount).toBe(4);
      expect(stats.min).toBeNull();
      expect(stats.max).toBeNull();
    });
  });
});
