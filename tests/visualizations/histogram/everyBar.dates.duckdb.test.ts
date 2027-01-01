/**
 * @vitest-environment jsdom
 *
 * A selection of bars of a date column's chart keeps the rows the bars show.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { drawChart, harness, labels, SPANS, timesSQL, wrongBars } from '../../helpers/everyBar';

beforeAll(async () => {
  await harness.conn.query(`SET TimeZone = 'UTC'`);
});

describe('dates: a selection of bars keeps the rows the bars show', () => {
  it.each(['DATE', 'TIMESTAMP', 'TIMESTAMP_S', 'TIMESTAMP_MS', 'TIMESTAMP_NS'])(
    '%s, over seconds to decades',
    async (type) => {
      const wrong: string[] = [];
      for (const [span, seconds] of SPANS) {
        for (const start of ['2001-02-27 09:41:07', '1968-12-31 23:59:58.5']) {
          const found = await wrongBars(timesSQL(type, start, seconds, 999_999));
          wrong.push(...found.map((text) => `${span} from ${start}: ${text}`));
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it.each([
    ['DATE', `DATE '2024-01-01'`, 'Jan 1, 2024'],
    ['TIMESTAMP', `TIMESTAMP '2024-01-01 12:34:56.789123'`, '12:34:56 - 12:34:57'],
    ['TIMESTAMP_NS', `'2024-01-01 12:34:56.789123456'::TIMESTAMP_NS`, '12:34:56 - 12:34:57'],
    ['TIMESTAMPTZ', `TIMESTAMPTZ '2024-01-01 12:34:56.789123+00'`, '12:34:56 - 12:34:57'],
  ])('one value, %s', async (_type, value, label) => {
    const select = `SELECT ${value} AS v FROM range(50)`;
    expect(await wrongBars(select)).toEqual([]);
    expect(await labels(select)).toEqual([label]);
  });

  it('a period without rows is a bar of height 0', async () => {
    // Ten days of hours, with none on March 4 to 6.
    await harness.conn.query(`CREATE OR REPLACE TABLE t AS
      SELECT TIMESTAMP '2024-03-01' + to_hours(CAST(i AS INTEGER)) AS v
      FROM range(240) r(i) WHERE i // 24 NOT BETWEEN 3 AND 5`);
    const { chart } = await drawChart();
    chart.destroy();
    expect(chart.data.bins.map((bin) => bin.count)).toEqual([24, 24, 24, 0, 0, 0, 24, 24, 24, 24]);
  });

  it('the bar of one date leaves the next day to the next bar', async () => {
    await wrongBars(`SELECT DATE '2024-01-01' AS v FROM range(50)`);
    const { chart, emitted } = await drawChart();
    chart.brushState.startBinIndex = chart.brushState.endBinIndex = 0;
    chart.emitBrushFilter();
    chart.destroy();
    expect(emitted).toEqual([
      {
        type: 'range',
        column: 'v',
        min: '2024-01-01T00:00:00.000Z',
        max: '2024-01-02T00:00:00.000Z',
      },
    ]);
  });
});
