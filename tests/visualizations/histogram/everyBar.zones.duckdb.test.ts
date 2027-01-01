/**
 * @vitest-environment jsdom
 *
 * The bars of a TIMESTAMP WITH TIME ZONE column, which are those of the
 * session's time zone: what they hold, what they are called, and that a
 * selection keeps the rows they show.
 */
import { describe, expect, it } from 'vitest';

import {
  bridge,
  drawChart,
  harness,
  labels,
  SPANS,
  timesSQL,
  wrongBars,
  type Inside,
} from '../../helpers/everyBar';

// Half hours from Greenwich, clocks that change at 2:00 and at midnight, and
// (Lord Howe) by half an hour.
const ZONES = [
  'UTC',
  'Asia/Tokyo',
  'Asia/Kolkata',
  'America/New_York',
  'Africa/Cairo',
  'America/Sao_Paulo',
  'America/Havana',
  'Australia/Lord_Howe',
];

describe('the bars of a TIMESTAMP WITH TIME ZONE column', () => {
  const firstHalfOf2024 = `SELECT TIMESTAMPTZ '2024-01-01 00:00:00+09' + to_hours(CAST(i AS INTEGER)) AS v
    FROM range(24 * 182) r(i)`;

  it.each(ZONES)('keep the rows they show when selected, in %s', async (zone) => {
    await harness.conn.query(`SET TimeZone = '${zone}'`);
    const wrong: string[] = [];
    for (const [span, seconds] of SPANS) {
      for (const start of ['2018-10-28 03:10:00', '2024-03-09 20:30:00']) {
        const found = await wrongBars(timesSQL('TIMESTAMPTZ', `${start}`, seconds, 999_999));
        wrong.push(...found.map((text) => `${span} from ${start}: ${text}`));
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(ZONES)('hold the days, weeks and months of the clocks in %s', async (zone) => {
    await harness.conn.query(`SET TimeZone = '${zone}'`);
    // Over the nights in 2018 and 2024 when one of these clocks changes.
    for (const [start, days] of [
      ['2018-10-25 01:00:00', 13],
      ['2018-11-01 01:00:00', 13],
      ['2024-03-05 01:00:00', 13],
      ['2024-04-22 01:00:00', 13],
      ['2024-03-05 01:00:00', 90],
      ['2024-01-05 01:00:00', 360],
    ] as const) {
      await harness.conn.query(`CREATE OR REPLACE TABLE t AS
        SELECT TIMESTAMPTZ '${start}+00' + to_minutes(CAST(i * 30 AS INTEGER)) AS v
        FROM range(48 * ${days}) r(i)`);
      const { chart } = await drawChart();
      const { bins, interval } = chart.data as Inside['data'] & { interval: string };
      chart.destroy();
      const byClock = await bridge.query<{ n: number }>(`
        SELECT COUNT(*) AS n FROM t
        GROUP BY DATE_TRUNC('${interval}', CAST(v AS TIMESTAMP)) ORDER BY MIN(v)`);
      expect(bins.map((bin) => bin.count)).toEqual(byClock.map(({ n }) => Number(n)));
    }
  });

  it('are named by the session’s zone', async () => {
    await harness.conn.query(`SET TimeZone = 'Asia/Tokyo'`);
    expect(await labels(firstHalfOf2024)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    expect(
      await labels(
        `SELECT TIMESTAMPTZ '2024-05-01 09:00:00+09' + to_minutes(CAST(i AS INTEGER)) AS v
         FROM range(600) r(i)`,
      ),
    ).toEqual(
      ['9am', '10am', '11am', '12pm', '1pm', '2pm', '3pm', '4pm', '5pm', '6pm'].map(
        (hour, i, hours) => `${hour} - ${hours[i + 1] ?? '7pm'}`,
      ),
    );
  });

  it('stay as they are when another table’s load changes the zone', async () => {
    await harness.conn.query(`SET TimeZone = 'Asia/Tokyo'`);
    await harness.conn.query(`CREATE OR REPLACE TABLE t AS ${firstHalfOf2024}`);
    const { chart } = await drawChart();
    const before = chart.data.bins.map((bin) => bin.count);

    await harness.conn.query(`SET TimeZone = 'UTC'`);
    await chart.updateFilters([
      { type: 'raw-sql', column: '__raw_sql_1__', id: '1', sql: 'v IS NOT NULL' },
    ]);

    expect(before).toHaveLength(6);
    expect(chart.data.bins.map((bin) => bin.count)).toEqual(before);
    expect(chart.formatBinRange(0)).toBe('Jan');
    chart.destroy();
  });
});
