/**
 * A table on a page served over plain `http://` from a host that is not
 * localhost, as on an intranet.
 *
 * Such a page is no secure context: `crypto.randomUUID` and
 * `navigator.clipboard` do not exist there. Every table names its elements
 * with a random id, so none could be created. The dev server's own origin,
 * `http://localhost`, counts as secure, and jsdom has no such notion. So the
 * page here is `http://insecure.test`, whose requests, the workers' too, go
 * to the dev server.
 */

import { expect, test } from '@playwright/test';
import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

test.use({ baseURL: 'http://insecure.test/data-table/' });

test.skip(
  ({ browserName }) => browserName === 'firefox',
  "Firefox refuses a module script that Playwright's route answers on an http page",
);

test.beforeEach(async ({ context }) => {
  const server = test.info().project.use.baseURL!;
  await context.route('http://insecure.test/**', async (route) => {
    const { pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(pathname + search, server).href });
    await route.fulfill({ response });
  });
});

test('a table opens, filters by raw SQL and saves a preset', async ({ page }) => {
  await mountTable(page, { columns: 6, rows: 20 });
  expect(await page.evaluate(() => [isSecureContext, 'randomUUID' in crypto])).toEqual([
    false,
    false,
  ]);
  await expect(page.locator(`#${HOST_ID} .dt-row:not([data-placeholder])`).first()).toBeVisible();

  const { ids, rows } = await page.evaluate(async () => {
    const { __dt: table } = window as unknown as TestWindow;
    const { FilterPresetManager } = (await import(
      /* @vite-ignore */ '/data-table/src/index.ts'
    )) as typeof import('../../src/index');
    const filtered = new Promise<number>((resolve) =>
      table.on('filterChange', ({ filteredRowCount }) => resolve(filteredRowCount)),
    );
    const filter = table.actions.addRawSQLFilter("c1 = 'k1'");
    const rows = await filtered;
    const preset = new FilterPresetManager().save('k1 only', table.state.filters.get());
    return { ids: [filter, preset.id], rows };
  });
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  // Every seventh row, from the first: 0, 7 and 14.
  expect(rows).toBe(3);
});

test('a copy says that it failed, as the page has no clipboard', async ({ page }) => {
  await mountTable(page, { columns: 6, rows: 20 });
  expect(await page.evaluate(() => 'clipboard' in navigator)).toBe(false);

  await page.locator(`#${HOST_ID} .dt-row[data-row-index="2"] .dt-cell`).first().click();
  await page.keyboard.press('ControlOrMeta+c');
  await expect(page.locator(`#${HOST_ID} .dt-announce`)).toHaveText('Copy failed');

  await page.evaluate(() => (window as unknown as TestWindow).__dt.openExportDialog());
  const dialog = page.locator('.dt-export-backdrop--open');
  await dialog.locator('.dt-export-copy-btn').click();
  await expect(dialog.getByRole('alert')).toHaveText('Copy failed');
});
