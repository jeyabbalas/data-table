/**
 * The rows in view stay there when the table changes around them, and a load
 * opens where it should.
 *
 * Above 468,750 rows the scrollbar's position alone does not say which rows
 * are in view, and a body built anew, for a derived column or by a load, read
 * it as if it did. Chrome also lays out a shorter element the more pixels a
 * screen has, so that on a Retina screen zoomed to 125% the end of a table a
 * little smaller than that could not be reached. And what a load leaves of
 * the old position depends on what the browser does with a scroller that is
 * emptied, or hidden. jsdom has none of it.
 */

import { chromium, expect, test, type Page } from '@playwright/test';
import {
  BIG_TABLE_HOST_ID,
  mountBigTable,
  readVisibleRows,
  waitForRowsResolved,
} from './helpers/bigTable';

type TableWindow = { __t: import('../../src/index').DataTable };

async function firstRow(page: Page): Promise<number | undefined> {
  await waitForRowsResolved(page);
  return (await readVisibleRows(page))[0]?.index;
}

async function scrollToRow(page: Page, row: number): Promise<void> {
  await page.evaluate((r) => {
    (window as unknown as TableWindow).__t.container.getTableBody()!.scrollToRow(r);
  }, row);
  expect(await firstRow(page)).toBe(row);
}

test('a very large table keeps its rows in view when a derived column changes', async ({
  page,
}) => {
  await mountBigTable(page, { rows: 1_000_000 });
  await scrollToRow(page, 500_000);

  await page.evaluate(async () => {
    const t = (window as unknown as TableWindow).__t;
    const added = await t.actions.addDerivedColumn({
      kind: 'expression',
      name: 'twice',
      expression: 'val * 2',
    });
    if (!added.success) throw new Error(String(added.error));
  });
  expect(await firstRow(page)).toBe(500_000);

  await page.evaluate(() => (window as unknown as TableWindow).__t.actions.undo());
  expect(await firstRow(page)).toBe(500_000);
});

/** Load `rows` rows of 40 columns as `tableName`; `bad` breaks the file or its options. */
function load(
  page: Page,
  tableName: string,
  rows: number,
  bad?: 'file' | 'options',
): Promise<string | null> {
  return page.evaluate(
    async ({ tableName, rows, bad }) => {
      const t = (window as unknown as TableWindow).__t;
      const names = ['id', 'grp', ...Array.from({ length: 38 }, (_, c) => `c${c}`)];
      const lines = Array.from({ length: rows }, (_, i) =>
        [i, `g${i % 97}`, ...names.slice(2).map((_, c) => i + c)].join(','),
      );
      try {
        await t.loadData(bad === 'file' ? '[{"id": 1}, {"id": ' : [names, ...lines].join('\n'), {
          tableName,
          sourceFormat: bad === 'file' ? 'json' : 'csv',
          ...(bad === 'options' ? { sourceOptions: { timezone: 'Mars/Olympus' } } : {}),
        });
        return null;
      } catch (error) {
        return (error as { code: string }).code;
      }
    },
    { tableName, rows, bad },
  );
}

function scroller(page: Page) {
  return page.evaluate((hostId) => {
    const el = document.querySelector(`#${hostId} .dt-body-scroll`)!;
    return {
      left: el.scrollLeft,
      top: el.scrollTop,
      scrolls: el.scrollHeight > el.clientHeight,
    };
  }, BIG_TABLE_HOST_ID);
}

async function scrollSideways(page: Page, left: number): Promise<void> {
  await page.evaluate(
    ({ hostId, left }) => {
      document.querySelector(`#${hostId} .dt-body-scroll`)!.scrollLeft = left;
    },
    { hostId: BIG_TABLE_HOST_ID, left },
  );
}

test('a load opens at the first row, unless it brings new data for the same table', async ({
  page,
}) => {
  await mountBigTable(page, { rows: 10 });
  await load(page, 'trips', 6_000);
  await scrollToRow(page, 3_000);
  await scrollSideways(page, 1_200);

  // Turned away for its options: the table is put back as it was.
  expect(await load(page, 'other', 6_000, 'options')).toBe('LOAD_INVALID_TIMEZONE');
  expect(await firstRow(page)).toBe(3_000);
  expect((await scroller(page)).left).toBe(1_200);

  // The same table loaded anew, as an app that polls does, then shorter.
  await load(page, 'trips', 7_000);
  expect(await firstRow(page)).toBe(3_000);
  await load(page, 'trips', 500);
  await waitForRowsResolved(page);
  // The row of hidden columns opens below the grid after a load, and takes 36px
  // off the view, a row and a little. How much of that the end of the table is
  // short by depends on how far the row had opened when the load scrolled.
  expect((await readVisibleRows(page)).at(-1)?.index).toBeGreaterThanOrEqual(497);

  // Another table.
  await load(page, 'other', 6_000);
  expect(await firstRow(page)).toBe(0);

  // A load that fails leaves nothing to scroll, and its message in view.
  await scrollToRow(page, 3_000);
  expect(await load(page, 'other', 0, 'file')).toBe('LOAD_PARSE_FAILED');
  await expect(page.locator(`#${BIG_TABLE_HOST_ID} .dt-placeholder`)).toBeInViewport();
  expect(await scroller(page)).toEqual({ left: 0, top: 0, scrolls: false });
});

test('a load that lands while the table is hidden opens at the same place', async ({ page }) => {
  await mountBigTable(page, { rows: 10 });
  await load(page, 'trips', 6_000);
  await scrollToRow(page, 3_000);

  const show = (visible: boolean) =>
    page.evaluate(
      async ({ hostId, visible }) => {
        document.querySelector<HTMLElement>(`#${hostId}`)!.style.display = visible ? '' : 'none';
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      },
      { hostId: BIG_TABLE_HOST_ID, visible },
    );

  await show(false);
  await load(page, 'trips', 7_000);
  await show(true);
  expect(await firstRow(page)).toBe(3_000);

  await show(false);
  await load(page, 'other', 7_000);
  await show(true);
  expect(await firstRow(page)).toBe(0);
});

test('the last row is within reach on a screen of three pixels to the CSS pixel', async ({
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'it starts a Chromium of its own, for a flag of Chromium');
  // Playwright's `deviceScaleFactor` does not reach layout; the real one does.
  const browser = await chromium.launch({ args: ['--force-device-scale-factor=3'] });
  try {
    const context = await browser.newContext({
      viewport: null,
      deviceScaleFactor: undefined,
      ...(baseURL === undefined ? {} : { baseURL }),
    });
    const page = await context.newPage();
    // 14,720,000 px, where Chrome stops at 11,184,810 for this screen.
    await mountBigTable(page, { rows: 460_000 });
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);

    // More than once: the row of hidden columns may still be opening below
    // the grid, which takes its height off the view.
    await expect(async () => {
      await page.evaluate((hostId) => {
        const el = document.querySelector(`#${hostId} .dt-body-scroll`)!;
        el.scrollTop = el.scrollHeight;
      }, BIG_TABLE_HOST_ID);
      await waitForRowsResolved(page);
      expect((await readVisibleRows(page)).at(-1)?.index).toBe(459_999);
    }).toPass({ timeout: 20_000 });
  } finally {
    await browser.close();
  }
});
