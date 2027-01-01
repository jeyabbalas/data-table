/**
 * @vitest-environment jsdom
 *
 * A selection of bars of a time-of-day or interval column's chart keeps the
 * rows the bars show.
 */
import { describe, expect, it } from 'vitest';

import { harness, labels, wrongBars } from '../../helpers/everyBar';

/** SQL for 400 times of day over `seconds` from `start`, both ends among them. */
const timesOfDaySQL = (type: string, start: number, seconds: number): string =>
  `SELECT CAST(s AS ${type}) AS v FROM (
     SELECT CAST(make_time(us // 3600000000, (us // 60000000) % 60, (us % 60000000) / 1000000.0) AS VARCHAR)
       ${type === 'TIMETZ' ? `|| ['+00', '+05:30', '-08'][1 + i % 3]` : ''} AS s
     FROM (
       SELECT i, ${start} * 1000000::BIGINT + CASE i WHEN 0 THEN 0 WHEN 1 THEN ${seconds} * 1000000::BIGINT
         ELSE (hash(i) % (${seconds} * 1000000::BIGINT))::BIGINT END AS us
       FROM range(400) r(i)))`;

/** [what, the first second of the day, the seconds from it to the last]. */
const SPANS: readonly (readonly [string, number, number])[] = [
  ['8 seconds', 34_567, 8],
  ['45 seconds', 34_567, 45],
  ['8 minutes', 34_567, 480],
  ['45 minutes', 34_567, 2700],
  ['3 hours', 34_567, 3 * 3600],
  ['12 hours', 34_567, 12 * 3600],
  ['20 hours', 3_599, 20 * 3600],
  ['a whole day', 0, 86_399],
  ['the last 20 minutes of the day', 85_200, 1_199],
];

describe('times of day: a selection of bars keeps the rows the bars show', () => {
  it.each(['TIME', 'TIMETZ', 'TIME_NS'])('%s, over seconds to a day', async (type) => {
    await harness.conn.query(`SET TimeZone = 'America/New_York'`);
    const wrong: string[] = [];
    for (const [span, start, seconds] of SPANS) {
      for (const maxBins of [15, 2]) {
        const found = await wrongBars(timesOfDaySQL(type, start, seconds), maxBins);
        wrong.push(...found.map((text) => `${span}, ${maxBins} bars: ${text}`));
      }
    }
    expect(wrong).toEqual([]);
  });

  it('24:00:00 is in the last bar', async () => {
    const day = `SELECT CAST(s AS TIME) AS v
      FROM (VALUES ('00:30:00'), ('09:00:00'), ('23:15:00'), ('24:00:00')) x(s), range(5)`;
    expect(await wrongBars(day)).toEqual([]);
    expect((await labels(day)).at(-1)).toBe('10pm - 12am');
  });
});

describe('intervals: a selection of bars keeps the rows the bars show', () => {
  it.each([
    ['seconds', 'to_microseconds((hash(i) % 90000000)::BIGINT)'],
    ['hours', 'to_seconds((hash(i) % 400000)::BIGINT)'],
    ['months', 'to_months((hash(i) % 40)::INTEGER)'],
    ['minutes', 'to_minutes((hash(i) % 90)::INTEGER)'],
  ])('%s', async (_name, value) => {
    expect(await wrongBars(`SELECT ${value} AS v FROM range(400) r(i)`)).toEqual([]);
  });
});
