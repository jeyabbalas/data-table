/**
 * @vitest-environment jsdom
 *
 * How long the bars of a date or time-of-day chart are, against real
 * DuckDB-WASM: a day, or 20 minutes, is not one bar, and a period without
 * rows is a bar of height 0.
 */
import { describe, expect, it } from 'vitest';

import { drawChart, harness, type Inside } from '../../helpers/everyBar';
import { shortestStep } from '@/visualizations/histogram/barSteps';

interface Drawn {
  bars: string;
  labels: string[];
  counts: number[];
  chart: Inside & { formatBrushRange(from: number, to: number): string };
}

async function draw(select: string): Promise<Drawn> {
  await harness.conn.query(`SET TimeZone = 'UTC'`);
  await harness.conn.query(`CREATE OR REPLACE TABLE t AS ${select}`);
  const { chart } = await drawChart();
  chart.destroy();
  const {
    bins,
    interval,
    step = 1,
    isNumericBinning,
  } = chart.data as Inside['data'] & {
    interval: string;
    step?: number;
    isNumericBinning: boolean;
  };
  return {
    bars: isNumericBinning ? 'equal' : `${bins.length} of ${step} ${interval}`,
    labels: bins.map((_, i) => chart.formatBinRange(i)),
    counts: bins.map((bin) => bin.count),
    chart: chart as unknown as Drawn['chart'],
  };
}

/** SQL for 1,000 evenly spread values over `seconds` from 9:20, the end left out. */
const spread = (type: string, seconds: number, start = '2024-03-04 09:20:00'): string =>
  `SELECT CAST(TIMESTAMP '${start}' + to_microseconds(i * ${seconds} * 1000) AS ${type}) AS v
   FROM range(1000) r(i)`;

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

describe('the length of the bars', () => {
  it.each([
    ['10 seconds', 10, '10 of 1 second'],
    ['20 seconds', 20, '10 of 2 second'],
    ['45 seconds', 45, '9 of 5 second'],
    ['5 minutes', 5 * MINUTE, '5 of 1 minute'],
    ['20 minutes', 20 * MINUTE, '10 of 2 minute'],
    ['45 minutes', 45 * MINUTE, '9 of 5 minute'],
    ['3 hours', 3 * HOUR, '13 of 15 minute'],
    ['14 hours', 14 * HOUR, '15 of 1 hour'],
    ['20 hours', 20 * HOUR, '11 of 2 hour'],
    ['a day', DAY, '13 of 2 hour'],
    ['2 days', 2 * DAY, '9 of 6 hour'],
    ['3 days', 3 * DAY, '13 of 6 hour'],
    ['7 days', 7 * DAY, '8 of 1 day'],
    ['20 days', 20 * DAY, '11 of 2 day'],
    ['31 days', 31 * DAY, '5 of 1 week'],
    ['a year', 365 * DAY, '13 of 1 month'],
  ])('a TIMESTAMP over %s', async (_span, seconds, bars) => {
    const drawn = await draw(spread('TIMESTAMP', seconds));
    expect(drawn.bars).toBe(bars);
    expect(drawn.counts.reduce((sum, count) => sum + count)).toBe(1000);
  });

  it.each([
    ['20 seconds', 20, '10 of 2 second'],
    ['45 minutes', 45 * MINUTE, '9 of 5 minute'],
    ['3 hours', 3 * HOUR, '13 of 15 minute'],
  ])('a TIME over %s', async (_span, seconds, bars) => {
    expect((await draw(spread('TIME', seconds))).bars).toBe(bars);
  });

  it('a TIME over the whole day', async () => {
    const drawn = await draw(spread('TIME', DAY, '2024-03-04 00:00:00'));
    expect(drawn.bars).toBe('12 of 2 hour');
    expect(Math.max(...drawn.counts) - Math.min(...drawn.counts)).toBeLessThanOrEqual(1);
  });

  it('keeps the unit of values that lie on it', async () => {
    const days = (type: string, n: number, by: string): string =>
      `SELECT CAST(TIMESTAMP '2024-03-04' + i * INTERVAL '${by}' AS ${type}) AS v
       FROM range(${n}) a(i), range(10)`;
    expect((await draw(days('TIMESTAMP', 3, '1 day'))).bars).toBe('3 of 1 day');
    expect((await draw(days('DATE', 3, '1 day'))).bars).toBe('3 of 1 day');
    expect((await draw(days('TIMESTAMP', 4, '7 days'))).bars).toBe('4 of 1 week');
    expect((await draw(days('TIMESTAMP', 4, '1 hour'))).bars).toBe('4 of 1 hour');
    expect((await draw(days('TIME', 4, '1 hour'))).bars).toBe('4 of 1 hour');
    expect((await draw(days('DATE', 20, '1 day'))).bars).toBe('10 of 2 day');
  });

  it('draws no more bars than `maxBins`', () => {
    for (let seconds = 1; seconds < 27 * DAY; seconds = Math.ceil(seconds * 1.07)) {
      const step = shortestStep(seconds, 15)!;
      // Where the range starts within a bar decides if it meets one more.
      expect(Math.floor((seconds + step.seconds - 1) / step.seconds) + 1).toBeLessThanOrEqual(15);
      expect(seconds / step.seconds).toBeGreaterThan(step.seconds === 1 ? 0 : 5);
    }
    expect(shortestStep(28 * DAY, 15)).toBeUndefined();
  });
});

describe('what bars of several hours, minutes or days are called', () => {
  it('hours of one day', async () => {
    const { labels, chart } = await draw(spread('TIMESTAMP', 14 * HOUR, '2024-03-04 02:10:00'));
    expect(labels.slice(0, 2)).toEqual(['2am - 3am', '3am - 4am']);
    expect(chart.formatBrushRange(0, 1)).toBe('2am – 3am');

    const two = await draw(spread('TIMESTAMP', 20 * HOUR, '2024-03-04 02:10:00'));
    expect(two.labels.slice(0, 2)).toEqual(['2am - 4am', '4am - 6am']);
    expect(two.labels.at(-1)).toBe('10pm - 12am');
    expect(two.chart.formatBrushRange(0, 1)).toBe('2am - 6am');
  });

  it('hours over a night, into a new year too', async () => {
    const { labels } = await draw(spread('TIMESTAMP', 20 * HOUR, '2023-12-31 14:00:00'));
    expect(labels.slice(0, 2)).toEqual(['Dec 31, 2pm - 4pm', 'Dec 31, 4pm - 6pm']);
    expect(labels.at(-1)).toBe('Jan 1, 8am - 10am');
  });

  it('days', async () => {
    const { labels, chart } = await draw(spread('DATE', 20 * DAY));
    expect(labels.slice(0, 2)).toEqual(['Mar 4 - Mar 5', 'Mar 6 - Mar 7']);
    expect(chart.formatBrushRange(0, 2)).toBe('Mar 4 - Mar 9');
  });

  it('a time of day', async () => {
    const { labels, chart } = await draw(spread('TIME', 45 * MINUTE));
    expect(labels.slice(0, 2)).toEqual(['09:20 - 09:25', '09:25 - 09:30']);
    expect(chart.formatBrushRange(0, 2)).toBe('09:20 - 09:35');
  });
});

describe('a period without rows', () => {
  it('is a bar of height 0 on a time-of-day chart', async () => {
    const { counts } = await draw(`SELECT make_time(1 + i // 60, i % 60, 0) AS v
      FROM range(840) r(i) WHERE i // 60 NOT BETWEEN 4 AND 9`);
    expect(counts).toEqual([60, 60, 60, 60, 0, 0, 0, 0, 0, 0, 60, 60, 60, 60]);
  });

  it('is one of several hours too', async () => {
    const { counts } =
      await draw(`SELECT TIMESTAMP '2024-03-04 00:00:30' + to_minutes(i::INTEGER) AS v
      FROM range(1440) r(i) WHERE i // 60 NOT BETWEEN 4 AND 9`);
    expect(counts).toEqual([120, 120, 0, 0, 0, 120, 120, 120, 120, 120, 120, 120]);
  });
});
