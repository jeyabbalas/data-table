/**
 * Changing a selection on a header chart, with a real pointer: click, drag,
 * slide and tap on each of the four charts that draw a brush.
 *
 * jsdom sends the events a test makes up. The order of a browser's own, the
 * click it leaves out when the button is let go elsewhere, and the mouse
 * events it makes of a tap are what these specs add. So does time: a query
 * over 200,000 rows takes longer than a quick click, and a chart that looks
 * at bars still counted under the old filter takes each of them for empty.
 *
 * Nothing here reads a chart's insides. Where its bars are is found out as a
 * user does, from the text the header shows with the pointer over them.
 */

import { expect, test, type Page } from '@playwright/test';
import type { DataTable } from '../../src/index';
import type { Filter } from '../../src/core/types';

type TestWindow = typeof globalThis & {
  __selections: {
    table: DataTable;
    /** What the watched column's filter became at each change of the filters, as JSON. */
    changes: string[];
    unwatch?: () => void;
  };
};

const HOST_ID = 'chart-selections-host';

/** Two presses near each other are a double click until this long apart. */
const DOUBLE_CLICK_MS = 350;

/** A column for each chart. `other` is for a filter on another column. */
const COLUMNS = {
  number: '(i % 90)::INTEGER',
  date: `DATE '2024-01-01' + (i % 10)::INTEGER`,
  time: `TIME '08:00:00' + to_minutes(i % 600)`,
  duration: 'to_hours(i % 100)',
} as const;
type Column = keyof typeof COLUMNS;
const CHARTS = Object.keys(COLUMNS) as Column[];

async function mount(page: Page, rows: number): Promise<void> {
  await page.goto('./');
  await page.evaluate(
    async ({ hostId, columns, rows }) => {
      const host = document.createElement('div');
      host.id = hostId;
      host.style.cssText =
        'position:fixed;left:0;top:0;width:1100px;height:500px;z-index:9999;background:white';
      document.body.appendChild(host);
      const specifier = '/data-table/src/index.ts';
      const mod = (await import(/* @vite-ignore */ specifier)) as typeof import('../../src/index');
      const table = await mod.createDataTable({ container: host, persistence: false });
      const select = Object.entries(columns).map(([name, sql]) => `${sql} AS "${name}"`);
      const bytes = await table.bridge.exportToBuffer(
        `SELECT ${select.join(', ')}, (i % 7)::INTEGER AS other FROM range(${rows}) r(i)`,
        'parquet',
      );
      await table.loadData(bytes.buffer as ArrayBuffer, {
        tableName: 'selections',
        sourceFormat: 'parquet',
      });
      (globalThis as unknown as TestWindow).__selections = { table, changes: [] };
    },
    { hostId: HOST_ID, columns: COLUMNS, rows },
  );
  for (const column of CHARTS) await expect(stats(page, column)).toContainText('rows');
}

const header = (page: Page, column: string) =>
  page.locator(`#${HOST_ID} .dt-col-header[data-column="${column}"]`);
const stats = (page: Page, column: string) => header(page, column).locator('.dt-col-stats');
const canvas = (page: Page, column: string) => header(page, column).locator('.dt-col-viz canvas');

interface Bar {
  /** The middle of the bar, in the page. */
  x: number;
  y: number;
  /** What the header calls it, `18 – 23`. */
  name: string;
  /** Its rows, without any filter. */
  rows: number;
}

/**
 * Every bar of a chart, left to right, from the text under the pointer, once
 * the filters leave rows in each: a bar drawn without any takes no click.
 */
async function barsOf(page: Page, column: Column): Promise<Bar[]> {
  await expect(canvas(page, column)).toBeVisible();
  const read = (): Promise<Bar[]> =>
    header(page, column).evaluate((head) => {
      const canvas = head.querySelector<HTMLElement>('.dt-col-viz canvas')!;
      const text = head.querySelector<HTMLElement>('.dt-col-stats')!;
      const box = canvas.getBoundingClientRect();
      const y = box.top + box.height * 0.5;
      const seen: { name: string; rows: number; xs: number[] }[] = [];
      let empty = false;
      for (let x = box.left + 1; x < box.right; x++) {
        canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }));
        const [, name, rows] = /Bin: ?(.+?)\n?([\d,]+) rows?/s.exec(text.innerText) ?? [];
        if (!name || !rows) continue;
        empty ||= /\b0 match/.test(text.innerText);
        if (seen.at(-1)?.name !== name.trim()) {
          seen.push({ name: name.trim(), rows: Number(rows.replaceAll(',', '')), xs: [] });
        }
        seen.at(-1)!.xs.push(x);
      }
      canvas.dispatchEvent(new MouseEvent('mouseleave'));
      if (empty) return [];
      return seen.map(({ name, rows, xs }) => ({ name, rows, x: xs[xs.length >> 1]!, y }));
    });
  await expect.poll(async () => (await read()).length).toBeGreaterThan(6);
  return read();
}

/** Put a filter on another column, or take it off. */
async function filterOther(page: Page, below: number | null): Promise<void> {
  await page.evaluate((max) => {
    const { actions } = (globalThis as unknown as TestWindow).__selections.table;
    if (max === null) actions.removeFilter('other');
    else actions.addFilter({ type: 'range', column: 'other', min: 0, max });
  }, below);
}

async function setFilter(page: Page, filter: Filter): Promise<void> {
  await page.evaluate((given) => {
    (globalThis as unknown as TestWindow).__selections.table.actions.addFilter(given);
  }, filter);
}

async function removeFilter(page: Page, column: Column): Promise<void> {
  await page.evaluate((name) => {
    (globalThis as unknown as TestWindow).__selections.table.actions.removeFilter(name);
  }, column);
}

/** The filter on `column`, or null. */
async function ownFilter(page: Page, column: Column): Promise<Filter | null> {
  return page.evaluate((name) => {
    const { table } = (globalThis as unknown as TestWindow).__selections;
    return (table.state.filters.get().find((f) => f.column === name) as never) ?? null;
  }, column);
}

/** Count the changes of the filter on `column` from here on. */
async function watchChanges(page: Page, column: Column): Promise<() => Promise<string[]>> {
  await page.evaluate((name) => {
    const w = globalThis as unknown as TestWindow;
    w.__selections.unwatch?.();
    w.__selections.changes = [];
    w.__selections.unwatch = w.__selections.table.state.filters.subscribe((filters) => {
      w.__selections.changes.push(JSON.stringify(filters.find((f) => f.column === name) ?? null));
    });
  }, column);
  return () => page.evaluate(() => (globalThis as unknown as TestWindow).__selections.changes);
}

const undo = (page: Page): Promise<void> =>
  page.evaluate(() => (globalThis as unknown as TestWindow).__selections.table.actions.undo());

/** The header says the bars from `first` to `last` are selected, and counts their rows. */
async function expectSelected(page: Page, column: Column, bars: Bar[]): Promise<void> {
  const rows = bars.reduce((sum, bar) => sum + bar.rows, 0).toLocaleString('en-US');
  await page.mouse.move(600, 480); // Off the chart, whose bars have texts of their own
  await expect(stats(page, column)).toContainText(`${rows} rows (`);
  const start = bars[0]!.name.split(/ [–-] /)[0]!;
  await expect(stats(page, column)).toContainText(`Bin: ${start}`);
}

async function drag(page: Page, from: Bar, to: Bar, meanwhile?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 4 });
  await meanwhile?.();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

for (const rows of [1_500, 200_000]) {
  for (const column of CHARTS) {
    test(`${column}, ${rows} rows: click, drag and slide give the bars picked`, async ({
      page,
    }) => {
      await mount(page, rows);
      const bars = await barsOf(page, column);

      // With another column's filter on, the bars have to be read again each
      // time, and a click is over before they are.
      await filterOther(page, 4);
      await page.mouse.click(bars[1]!.x, bars[1]!.y);
      await expectSelected(page, column, [bars[1]!]);
      const first = await ownFilter(page, column);
      expect(first).not.toBeNull();

      const changes = await watchChanges(page, column);
      await page.mouse.click(bars[4]!.x, bars[4]!.y);
      await expectSelected(page, column, [bars[4]!]);
      const second = await ownFilter(page, column);
      expect(second).not.toEqual(first);
      expect(await changes()).toEqual([JSON.stringify(second)]);

      // One undo brings the first selection back.
      await undo(page);
      await expectSelected(page, column, [bars[1]!]);
      expect(await ownFilter(page, column)).toEqual(first);

      // A drag over other bars, in one change.
      const seen = (await changes()).length;
      await drag(page, bars[3]!, bars[5]!);
      await expectSelected(page, column, bars.slice(3, 6));
      expect(await changes()).toHaveLength(seen + 1);

      // A slide by one bar, while the other column's filter changes.
      await drag(page, bars[4]!, bars[5]!, () => filterOther(page, 5));
      await expectSelected(page, column, bars.slice(4, 7));

      // A click inside, and a slide that comes back, change nothing.
      const slid = await ownFilter(page, column);
      await page.waitForTimeout(DOUBLE_CLICK_MS);
      const before = (await changes()).length;
      await page.mouse.click(bars[5]!.x, bars[5]!.y);
      await page.waitForTimeout(DOUBLE_CLICK_MS);
      await page.mouse.down();
      await page.mouse.move(bars[2]!.x, bars[2]!.y, { steps: 4 });
      await page.mouse.move(bars[5]!.x, bars[5]!.y, { steps: 4 });
      await page.mouse.up();
      await expectSelected(page, column, bars.slice(4, 7));
      expect(await changes()).toHaveLength(before);
      expect(await ownFilter(page, column)).toEqual(slid);

      // Off the chart no click follows, and the next one is not lost.
      await page.mouse.move(bars[0]!.x, bars[0]!.y);
      await page.mouse.down();
      await page.mouse.move(bars[0]!.x, 480);
      await page.mouse.up();
      await expectSelected(page, column, bars.slice(4, 7));
      await page.mouse.dblclick(bars[5]!.x, bars[5]!.y);
      await expect.poll(() => ownFilter(page, column)).toBeNull();
      await page.mouse.click(bars[0]!.x, bars[0]!.y);
      await expectSelected(page, column, [bars[0]!]);
    });
  }
}

const TYPED: Record<Column, Filter> = {
  number: { type: 'range', column: 'number', min: 20, max: 40, maxInclusive: true },
  date: {
    type: 'range',
    column: 'date',
    min: '2024-01-02',
    max: '2024-01-04',
    maxInclusive: true,
  },
  time: { type: 'range', column: 'time', min: '09:30', max: '13:10', maxInclusive: true },
  duration: {
    type: 'range',
    column: 'duration',
    min: '20:30:00',
    max: '47:10:00',
    valueType: 'interval',
    maxInclusive: true,
  },
};

test('a range typed by hand stays as typed under a click', async ({ page }) => {
  await mount(page, 1_500);
  for (const column of CHARTS) {
    const bars = await barsOf(page, column);
    await setFilter(page, TYPED[column]);
    await expect(stats(page, column)).toContainText('Bin: ');
    const text = await stats(page, column).innerText();
    const changes = await watchChanges(page, column);
    const lit = column === 'date' ? 2 : Math.floor(bars.length / 3);
    await page.mouse.click(bars[lit]!.x, bars[lit]!.y);
    await page.mouse.move(600, 480);
    await expect.poll(() => stats(page, column).innerText()).toBe(text);
    expect(await ownFilter(page, column), column).toEqual(TYPED[column]);
    expect(await changes(), column).toEqual([]);
    if (column === 'date') expect(text).toContain('Bin: Jan 2 – Jan 4');
    await removeFilter(page, column);
  }
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('a tap selects a bar, and a tap on another moves the selection', async ({ page }) => {
    await mount(page, 200_000);
    await filterOther(page, 4);
    for (const column of CHARTS) {
      const bars = await barsOf(page, column);
      await page.touchscreen.tap(bars[1]!.x, bars[1]!.y);
      await expect.poll(() => ownFilter(page, column), column).not.toBeNull();
      const first = await ownFilter(page, column);

      const changes = await watchChanges(page, column);
      await page.touchscreen.tap(bars[4]!.x, bars[4]!.y);
      await expect.poll(async () => (await changes()).length, column).toBe(1);
      const second = await ownFilter(page, column);
      expect(second, column).not.toBeNull();
      expect(second, column).not.toEqual(first);
      await expectSelected(page, column, [bars[4]!]);

      // On the selection itself: nothing.
      await page.touchscreen.tap(bars[4]!.x, bars[4]!.y);
      await expectSelected(page, column, [bars[4]!]);
      expect(await changes(), column).toHaveLength(1);

      // It would leave bars of the next chart without rows, and those take no tap.
      await removeFilter(page, column);
    }
  });
});
