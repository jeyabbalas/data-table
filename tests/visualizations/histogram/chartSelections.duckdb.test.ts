/**
 * @vitest-environment jsdom
 *
 * Changing the selection of a header chart gives the range the user picked,
 * on each of the four charts, and however long their queries take: the
 * filter changes only when the selection does, and then once.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Filter } from '@/core/types';

import { ChartInTable, COLUMNS } from '../../helpers/chartInTable';
import { harness } from '../../helpers/everyBar';

beforeAll(async () => {
  await harness.conn.query(`SET TimeZone = 'UTC'`);
});

let table: ChartInTable;
afterEach(() => table.destroy());

const range = (min: string | number, max: string | number, rest = {}): Filter => ({
  type: 'range',
  column: 'v',
  min,
  max,
  ...rest,
});

/** For each chart, a filter a user types whose bounds are not those of bars. */
const TYPED: [keyof typeof COLUMNS, Filter][] = [
  ['number', range(25, 37, { maxInclusive: true })],
  ['price', range(25, 37, { maxInclusive: true })],
  ['date', range('2024-01-02T06:00', '2024-01-04T18:00', { maxInclusive: true })],
  ['time', range('09:30', '13:10', { maxInclusive: true })],
  ['interval', range('15:30:00', '37:20:00', { valueType: 'interval', maxInclusive: true })],
];

describe('a press that changes no selection leaves the filter as it is', () => {
  it.each(TYPED)('a click inside the selection: %s', async (kind, typed) => {
    table = await ChartInTable.draw(COLUMNS[kind]);
    table.setOwn(typed);
    await table.settle();
    const bars = table.selected as [number, number];
    expect(bars[1]).toBeGreaterThan(bars[0]);

    table.click(bars[0]);
    table.click(bars[1]);
    await table.settle();
    expect(table.changes).toEqual([typed]);
    expect(table.selected).toEqual(bars);
  });

  it('a click inside a selection of every bar, whose filter keeps rows no bar shows', async () => {
    table = await ChartInTable.draw(
      `CASE WHEN i % 5 = 0 THEN 'nan'::DOUBLE ELSE (i * 1.1)::DOUBLE END`,
    );
    table.setOwn({ type: 'not-null', column: 'v' });
    await table.settle();
    table.click(5);
    expect(table.changes).toEqual([{ type: 'not-null', column: 'v' }]);
  });

  it('a hand that shakes, and a slide that comes back', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    const typed = range(25, 37, { maxInclusive: true });
    table.setOwn(typed);
    await table.settle();
    const [first] = table.selected as [number, number];
    const x = table.x(first);

    table.press(x);
    table.move(x + 1.5, 21);
    table.move(x - 2);
    table.release(x - 2);
    expect(table.changes).toEqual([typed]);

    table.press(x);
    table.move(table.x(first + 4));
    expect(table.selected).toEqual([first + 4, first + 6]);
    table.move(x);
    table.release(x);
    expect(table.selected).toEqual([first, first + 2]);
    expect(table.changes).toEqual([typed]);

    // Let go off the chart, where no click follows.
    table.press(x);
    table.release(x, 300);
    expect(table.changes).toEqual([typed]);
  });

  it('a click of a shaking hand on an empty bar is no drag over it', async () => {
    table = await ChartInTable.draw(COLUMNS.number, { where: 'i % 100 < 30 OR i % 100 > 70' });
    const empty = table.counts.indexOf(0);
    expect(empty).toBeGreaterThan(0);
    const x = table.x(empty);
    table.press(x);
    table.move(x + 1);
    table.release(x + 1);
    expect(table.changes).toEqual([]);

    table.press(x);
    table.move(x + 1);
    table.move(x + 4);
    table.release(x + 4);
    expect(table.selected).toEqual([empty, empty]);
  });

  it('a slide by one bar moves the selection by one bar', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(4);
    table.drag(4, 5);
    expect(table.selected).toEqual([5, 5]);
    expect(table.changes).toHaveLength(2);
    table.click(4);
    expect(table.selected).toEqual([4, 4]);
  });

  it('a double click clears, and the click after it selects, wherever the button was let go', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(3);
    table.click(3);
    table.click(3, 100);
    expect(table.own).toBeNull();
    table.click(3);
    expect(table.selected).toEqual([3, 3]);

    table.click(3);
    table.press(table.x(3), undefined, 100);
    table.release(table.x(3), 300);
    expect(table.own).toBeNull();
    await table.settle();
    table.click(3);
    expect(table.selected).toEqual([3, 3]);
  });
});

describe('a result that lands during a slide', () => {
  it.each(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[])(
    'leaves the brush under the pointer: %s',
    async (kind) => {
      table = await ChartInTable.draw(COLUMNS[kind]);
      table.click(0);
      await table.settle();
      table.drag(0, 2, { release: false });
      table.setOther(5);
      await table.settle();
      expect(table.selected).toEqual([2, 2]);
      expect(table.chart.brushState.sliding).toBe(true);
      expect(table.changes).toHaveLength(1);

      table.move(table.x(1));
      table.release(table.x(1));
      expect(table.selected).toEqual([1, 1]);
      expect(table.changes).toHaveLength(2);
      await table.settle();
      expect(table.selected).toEqual([1, 1]);
    },
  );

  it('keeps the text on the bars under the brush', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(0);
    await table.settle();
    table.drag(0, 2, { release: false });
    const detail = table.detail;
    table.setOther(5);
    await table.settle();
    expect(table.detail).toBe(detail);
    table.release(table.x(2));
    expect(table.detail).toBe(detail);
  });

  it('is drawn once the slide ends, when that changes nothing', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(2);
    await table.settle();
    table.press(table.x(2));
    table.move(table.x(4));
    // Undone, or changed in the filter panel of another window, meanwhile.
    table.setOwn({ type: 'range', column: 'v', min: 50, max: 90 });
    await table.settle();
    table.move(table.x(2));
    table.release(table.x(2));
    expect(table.changes).toHaveLength(2);
    expect(table.selected).toEqual([5, 9]);
  });
});

it.each(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[])(
  'a result for the filter before the last does not bring its bars back: %s',
  async (kind) => {
    table = await ChartInTable.draw(COLUMNS[kind]);
    table.click(0);
    await table.settle();
    const landed = table.hold();
    table.setOther(5);
    const delivered = table.holdFilters();
    table.drag(0, 2);
    expect(table.selected).toEqual([2, 2]);
    await landed();
    expect(table.selected).toEqual([2, 2]);
    await delivered();
    expect(table.selected).toEqual([2, 2]);
  },
);
