/**
 * The export dialog with real clicks, the real worker and real files: which
 * columns a file holds.
 */
import { readFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';

import { type TestWindow, mountTable } from './helpers/table';

/** Open the dialog, set its controls by their labels, and return the file Download gives. */
async function download(page: Page, ...labels: string[]): Promise<Buffer> {
  await page.evaluate(() => (window as unknown as TestWindow).__dt.openExportDialog());
  const dialog = page.locator('.dt-export-dialog');
  for (const label of labels) await dialog.getByLabel(label).check();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download' }).click(),
  ]);
  await expect(dialog).toBeHidden();
  return readFile(await file.path());
}

test('a file holds the columns the grid shows, and the hidden ones when asked', async ({
  page,
}) => {
  await mountTable(page, { columns: 4, rows: 40 });
  // c1 is `k0` to `k6`: the sort and the filter are on the column that is hidden.
  await page.evaluate(() => {
    const { actions } = (window as unknown as TestWindow).__dt;
    actions.addFilter({ type: 'set', column: 'c1', values: ['k2', 'k5'] });
    actions.toggleSort('c1');
    actions.hideColumn('c1');
  });
  const cell = (r: number, c: number) =>
    c % 3 === 1 ? `k${(r + c) % 7}` : ((r * 31 + c * 17) % 1000) / 10;
  const rows = [1, 4].flatMap((k) =>
    Array.from({ length: 40 }, (_, r) => r).filter((r) => r % 7 === k),
  );
  const table = (columns: number[]) => rows.map((r) => columns.map((c) => cell(r, c)));

  const csv = (await download(page, 'Filtered rows')).toString().split('\n');
  expect(csv[0]).toBe('c0,c2,c3');
  expect(csv.slice(1)).toEqual(table([0, 2, 3]).map((row) => row.join(',')));

  const json = JSON.parse((await download(page, 'Filtered rows', 'JSON')).toString()) as object[];
  expect(Object.keys(json[0]!)).toEqual(['c0', 'c2', 'c3']);
  expect(json.map((row) => Object.values(row) as unknown[])).toEqual(table([0, 2, 3]));

  const all = (await download(page, 'CSV', 'Filtered rows', 'Include hidden columns')).toString();
  expect(all.split('\n')).toEqual([
    'c0,c1,c2,c3',
    ...table([0, 1, 2, 3]).map((row) => row.join(',')),
  ]);

  // Read back last, as the table then shows the file.
  const parquet = await download(page, 'Filtered rows', 'Parquet');
  const back = await page.evaluate(async (base64) => {
    const { __dt: t } = window as unknown as TestWindow;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    await t.loadData(new Blob([bytes]), { sourceFormat: 'parquet', tableName: 'back' });
    return t.bridge.query<Record<string, unknown>>(
      'SELECT * EXCLUDE ("__rowid__") FROM "back" ORDER BY "__rowid__"',
    );
  }, parquet.toString('base64'));
  expect(Object.keys(back[0]!)).toEqual(['c0', 'c2', 'c3']);
  expect(back.map((row) => Object.values(row))).toEqual(table([0, 2, 3]));
});
