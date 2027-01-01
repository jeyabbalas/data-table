/**
 * @vitest-environment jsdom
 *
 * Changing the selection of a header chart gives the range the user picked,
 * on each of the four charts, and however long their queries take: the
 * filter changes only when the selection does, and then once.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Filter } from '@/core/types';
import { filterToSQL } from '@/filters/FilterSQL';

import { ChartInTable, COLUMNS, ON_LABELS } from '../../helpers/chartInTable';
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
    const { detail } = table;
    table.setOther(null);
    await table.settle();
    expect(detail).toMatch(/^Bin: /);
    expect(detail).toBe(table.detail);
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

describe('a selection is moved in one change', () => {
  const KINDS = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];

  it.each(KINDS)('by a click on another bar: %s', async (kind) => {
    table = await ChartInTable.draw(COLUMNS[kind]);
    table.click(1);
    await table.settle();
    const first = table.own;
    table.click(3);
    expect(table.changes).toHaveLength(2);
    expect(table.changes[1]).not.toBeNull();
    expect(table.changes[1]).not.toEqual(first);
    expect(table.selected).toEqual([3, 3]);
    await table.settle();
    expect(table.selected).toEqual([3, 3]);
    expect(table.detail).toMatch(/^Bin: /);
  });

  it.each(KINDS)(
    'by a click while the bars of the first are still on their way: %s',
    async (kind) => {
      table = await ChartInTable.draw(COLUMNS[kind]);
      const release = table.hold();
      table.click(1);
      table.click(3);
      table.click(2);
      expect(table.changes).toHaveLength(3);
      expect(table.selected).toEqual([2, 2]);
      await release();
      expect(table.selected).toEqual([2, 2]);
      expect(table.changes).toHaveLength(3);
    },
  );

  it.each(KINDS)('by a drag over other bars: %s', async (kind) => {
    table = await ChartInTable.draw(COLUMNS[kind]);
    table.click(0);
    await table.settle();
    table.drag(1, 3, { release: false });
    // The old filter stays in force until the new one is there.
    expect(table.changes).toHaveLength(1);
    expect(table.selected).toEqual([1, 3]);
    table.release(table.x(3));
    expect(table.changes).toHaveLength(2);
    expect(table.selected).toEqual([1, 3]);
    await table.settle();
    expect(table.selected).toEqual([1, 3]);
  });

  it('to the null bar and back', async () => {
    table = await ChartInTable.draw(COLUMNS.number, { nulls: true });
    table.click(2);
    await table.settle();
    table.click('nulls');
    expect(table.changes.slice(1)).toEqual([{ type: 'null', column: 'v' }]);
    expect(table.selected).toBe('nulls');
    await table.settle();
    table.click(4);
    expect(table.changes).toHaveLength(3);
    expect(table.selected).toEqual([4, 4]);
    expect(table.told).toEqual(['brush', 'no brush', 'selection', 'no selection', 'brush']);

    await table.settle();
    table.click('nulls');
    await table.settle();
    table.drag(3, 6);
    expect(table.changes).toHaveLength(5);
    expect(table.selected).toEqual([3, 6]);
    expect(table.told.slice(-2)).toEqual(['no selection', 'brush']);

    await table.settle();
    table.click('nulls');
    await table.settle();
    table.click('nulls');
    expect(table.own).toBeNull();
    expect(table.selected).toBeNull();
  });

  it('by a click that follows Escape on a drag, as one that starts anew', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(1);
    await table.settle();
    table.drag(3, 6, { release: false });
    table.chart.clearBrush();
    expect(table.own).toBeNull();
    table.release(table.x(6));
    await table.settle();
    expect(table.selected).toBeNull();
  });

  it('to nothing by Escape on a drag over new bars, with the null bar selected', async () => {
    table = await ChartInTable.draw(COLUMNS.number, { nulls: true });
    table.click('nulls');
    await table.settle();
    table.drag(3, 6, { release: false });
    table.chart.clearSelection();
    expect(table.own).toBeNull();
    expect(table.changes).toHaveLength(2);
    expect(table.told).toEqual(['selection', 'no selection']);
    table.release(table.x(6));
    expect(table.own).toBeNull();
    expect(table.selected).toBeNull();
  });

  it('not by a press alone', async () => {
    table = await ChartInTable.draw(COLUMNS.number, { nulls: true });
    table.click(1);
    await table.settle();
    for (const from of [4, 'nulls'] as const) {
      table.press(table.x(from));
      expect(table.changes).toHaveLength(1);
      expect(table.selected).toEqual([1, 1]);
      table.release(table.x(from), 300);
      expect(table.changes).toHaveLength(1);
      expect(table.selected).toEqual([1, 1]);
    }
  });

  it('to nothing by a click on no bar: the sides, the labels', async () => {
    table = await ChartInTable.draw(COLUMNS.number, { nulls: true });
    for (const select of [1, 'nulls'] as const) {
      for (const [x, y] of [
        [1, 20],
        [table.x(3), ON_LABELS],
      ] as const) {
        table.click(select);
        await table.settle();
        const before = table.changes.length;
        table.press(x, y);
        table.release(x, y);
        expect(table.changes.slice(before)).toEqual([null]);
        expect(table.selected).toBeNull();
        await table.settle();
        expect(table.detail).toBeNull();
      }
    }
  });
});

describe('a bar without rows', () => {
  // A tenth of the numbers, 40 to 49, only where `other` is 6.
  const GAP = { where: 'i % 100 NOT BETWEEN 40 AND 49 OR i % 7 = 6', nulls: true };
  let emptied: number;
  const draw = async (): Promise<void> => {
    table = await ChartInTable.draw(COLUMNS.number, GAP);
    table.setOther(5);
    await table.settle();
    emptied = table.counts.indexOf(0);
    expect(emptied).toBeGreaterThan(0);
  };

  it('that another filter emptied takes no click', async () => {
    await draw();
    table.click(emptied);
    expect(table.changes).toEqual([]);
    expect(table.selected).toBeNull();
  });

  it('takes none when it is the null bar, and still shows what it is', async () => {
    table = await ChartInTable.draw(`CASE WHEN i % 7 < 6 THEN i % 100 END`);
    table.setOther(5);
    await table.settle();
    expect(table.chart.data!.nullCount).toBe(0);
    table.move(table.x('nulls'));
    const detail = table.detail;
    expect(detail).toMatch(/^Bin: null/i);
    table.click('nulls');
    expect(table.changes).toEqual([]);
    expect(table.detail).toBe(detail);

    // Selected before the other filter emptied it, it can be taken off.
    table.setOther(null);
    await table.settle();
    table.click('nulls');
    table.setOther(5);
    await table.settle();
    table.click('nulls');
    expect(table.own).toBeNull();
  });

  it('under this chart’s filter alone takes one beside another filter, before its rows are counted again', async () => {
    await draw();
    table.click(1);
    await table.settle();
    expect(table.counts[3]).toBe(0);
    table.click(3);
    expect(table.selected).toEqual([3, 3]);
    expect(table.changes).toHaveLength(2);
  });

  it('that another filter emptied takes none either once this chart has a selection', async () => {
    await draw();
    table.click(1);
    await table.settle();
    // Not the bar's own count, 0 under this chart's filter as every bar's is.
    table.click(emptied);
    expect(table.selected).toBeNull();
    expect(table.own).toBeNull();

    await table.settle();
    table.click(1);
    table.click(emptied - 2);
    expect(table.selected).toEqual([emptied - 2, emptied - 2]);
  });

  it('takes a click while the filter that emptied it is being taken off', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(1);
    await table.settle();
    const release = table.hold();
    table.setOwn(null);
    table.click(4);
    expect(table.own).not.toBeNull();
    await release();
    expect(table.selected).toEqual([4, 4]);
  });
});

describe('a result that lands during a drag over new bars', () => {
  it('leaves the drag as it is, and the selection it replaces to be replaced', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(0);
    await table.settle();
    table.drag(2, 4, { release: false });
    table.setOther(5);
    await table.settle();
    expect(table.chart.brushState).toMatchObject({ active: true, committed: false });
    table.move(table.x(5));
    table.release(table.x(5));
    expect(table.selected).toEqual([2, 5]);
    expect(table.changes).toHaveLength(2);
  });
});

describe('a drag that ends between two bars', () => {
  it('is a click on the nearest, and nothing when let go off the chart', async () => {
    table = await ChartInTable.draw('(i % 2)::INTEGER');
    table.click(0);
    await table.settle();
    const [first, second] = table.chart.barPositions as [
      { x: number; width: number },
      { x: number; width: number },
    ];
    const gap = second.x - first.x - first.width;
    expect(gap).toBeGreaterThan(8);
    const from = second.x - gap / 2 + 1;
    table.press(from);
    table.move(from + 3.5);
    table.release(from + 3.5, 300);
    expect(table.selected).toEqual([0, 0]);
    expect(table.changes).toHaveLength(1);

    table.press(from);
    table.move(from + 3.5);
    table.release(from + 3.5);
    expect(table.selected).toEqual([1, 1]);
    expect(table.changes).toHaveLength(2);
  });
});

describe('a press whose release never came, as after a context menu', () => {
  it.each([
    ['a slide', 1],
    ['a drag over new bars', 2],
  ])('%s: the next press starts from the selection in force', async (_, from) => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.click(1);
    await table.settle();
    table.drag(from, 7, { release: false });
    table.click(4);
    expect(table.selected).toEqual([4, 4]);
    expect(table.changes).toHaveLength(2);

    await table.settle();
    table.drag(from === 1 ? 4 : 2, 7, { release: false });
    table.press(table.x(4));
    table.release(table.x(4));
    expect(table.selected).toEqual([4, 4]);
    expect(table.changes).toHaveLength(2);
  });
});

/** Columns with a row at every value that a bound below names. */
const DENSE: Record<
  string,
  { value: string; mins: (number | string)[]; maxes: (number | string)[] }
> = {
  'whole numbers': { value: COLUMNS.number, mins: [17, 18, 20], maxes: [35, 36, 40, 99] },
  'a bar for each number': { value: '(1 + i % 5)::INTEGER', mins: [1, 2], maxes: [3, 5] },
  'numbers with a fraction': {
    value: '((i % 601) / 4.0)::DOUBLE',
    mins: [30, 32.5],
    maxes: [70, 72.25, 150],
  },
  dates: { value: COLUMNS.date, mins: ['2024-01-02'], maxes: ['2024-01-04', '2024-01-10'] },
  months: {
    value: `DATE '2024-01-01' + (i % 360)::INTEGER`,
    mins: ['2024-01-31', '2024-02-01', '2024-02-10'],
    maxes: ['2024-05-01', '2024-05-10'],
  },
  timestamps: {
    value: `TIMESTAMP '2024-01-01' + to_minutes(10 * i)`,
    mins: ['2024-01-02T00:00', '2024-01-02T23:40'],
    maxes: ['2024-01-04T00:00', '2024-01-04 01:00:00'],
  },
  times: {
    value: COLUMNS.time,
    mins: ['09:00', '09:30:00'],
    maxes: ['12:00', '12:30', '17:30'],
  },
};

describe('a range selects the bars with rows it keeps', () => {
  // A time typed on a TIMESTAMP column has no zone: the browser's would be
  // five hours off.
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it.each(Object.entries(DENSE))('%s', async (_, { value, mins, maxes }) => {
    table = await ChartInTable.draw(value);
    const wrong: string[] = [];
    let empty = 0;
    for (const min of [...mins, -Infinity, maxes.at(-1)!]) {
      for (const max of [...maxes, Infinity]) {
        for (const flags of [
          {},
          { maxInclusive: true },
          { minExclusive: true },
          { maxInclusive: true, minExclusive: true },
        ]) {
          table.setOwn(range(min, max, flags));
          await table.settle();
          const bars = table.counts.flatMap((count, i) => (count > 0 ? [i] : []));
          if (bars.length === 0) empty++;
          const kept = bars.length > 0 ? [bars[0], bars.at(-1)] : null;
          if (String(table.selected) !== String(kept)) {
            wrong.push(
              `${filterToSQL(table.own!)}: ${String(table.selected)}, not ${String(kept)}`,
            );
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(empty).toBeGreaterThan(0);
  });
});

describe('the bar of one date', () => {
  const day: Filter = { type: 'point', column: 'v', value: '2024-02-10' };

  it('keeps its filter under a click, and gives way to another bar and to none', async () => {
    table = await ChartInTable.draw(`DATE '2024-01-01' + (i % 360)::INTEGER`);
    table.setOwn(day);
    await table.settle();
    expect(table.selected).toEqual([1, 1]);
    table.click(1);
    expect(table.changes).toEqual([day]);

    table.click(3);
    expect(table.changes).toHaveLength(2);
    expect(table.told).toEqual(['no selection', 'brush']);
    expect(table.chart.selectedBin).toBeNull();

    table.setOwn(day);
    await table.settle();
    table.press(1);
    table.release(1);
    expect(table.own).toBeNull();
  });
});

describe('a set of numbers with a bar each', () => {
  const set = (...values: unknown[]): Filter => ({ type: 'set', column: 'v', values });
  const draw = async (filter: Filter): Promise<void> => {
    table = await ChartInTable.draw('(1 + i % 5)::INTEGER', { nulls: true });
    table.setOwn(filter);
    await table.settle();
  };

  it.each([
    [set(2, 3, 4), [1, 3]],
    [set(4, 2, 3, 3), [1, 3]],
    [set('5'), [4, 4]],
    // No row has a 9.
    [set(4, 5, 9), [3, 4]],
  ])('selects the run of bars it names: %j', async (filter, bars) => {
    await draw(filter);
    expect(table.selected).toEqual(bars);
    // The text counts the bars selected, which are the rows kept.
    const rows = await table.rowsOf(filter);
    expect(table.detail).toContain(`${rows} rows`);
  });

  it.each([set(1, 5), set(1, 2, 4), set(9), set(), { ...set(1, 2), includeNull: true } as Filter])(
    'selects none and counts none when they are no run of bars: %j',
    async (filter) => {
      await draw(filter);
      expect(table.selected).toBeNull();
      expect(table.detail).toBeNull();
      // The bars still show what it keeps.
      const kept = table.counts.reduce((sum, count) => sum + count, 0);
      expect(kept + table.chart.data!.nullCount).toBe(await table.rowsOf(filter));
    },
  );

  it('gives way to the bar clicked, one of its own too', async () => {
    await draw(set(1, 5));
    table.click(0);
    expect(table.own).toEqual({ type: 'point', column: 'v', value: 1 });
    table.setOwn(set(1, 5));
    await table.settle();
    table.click(2);
    expect(table.own).toEqual({ type: 'point', column: 'v', value: 3 });
    expect(table.changes).toHaveLength(4);
  });

  it('selects past a number that no row has', async () => {
    table = await ChartInTable.draw('(1 + i % 5)::INTEGER', { where: 'i % 5 <> 2' });
    table.setOwn(set(2, 4));
    await table.settle();
    const [first, last] = table.selected as [number, number];
    expect(table.counts.slice(first, last + 1).filter((count) => count > 0)).toHaveLength(2);
    expect(table.detail).toContain('600 rows');
  });

  it('selects none on bars of several numbers each', async () => {
    table = await ChartInTable.draw(COLUMNS.number);
    table.setOwn(set(18, 27));
    await table.settle();
    expect(table.counts.filter((count) => count > 0)).toEqual([15, 15]);
    expect(table.selected).toBeNull();
    expect(table.detail).toBeNull();
  });
});
