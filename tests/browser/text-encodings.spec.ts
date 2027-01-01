/**
 * CSV files that are not UTF-8, decoded by the browser's own `TextDecoder` in
 * the worker. WebKit drops the charset of a response from its Blob's type, so
 * the page sends it to the worker beside the Blob.
 */

import { expect, test } from '@playwright/test';

type Window = { __t: import('../../src/index').DataTable; __warnings: unknown[] };

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(async () => {
    const w = window as unknown as Window;
    const mod = (await import(
      /* @vite-ignore */ '/data-table/src/index.ts'
    )) as typeof import('../../src/index');
    const host = document.createElement('div');
    host.style.height = '400px';
    document.body.replaceChildren(host);
    w.__t = await mod.createDataTable({ container: host, persistence: false });
    w.__warnings = [];
    w.__t.on('warning', ({ code, details }) => w.__warnings.push([code, details?.['encoding']]));
  });
});

const warnings = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as Window).__warnings.splice(0));

test('a Windows-1252 file shows its accents, and warns of the guess', async ({ page }) => {
  const cells = page.locator('.dt-body .dt-row:not([data-placeholder]) .dt-cell');
  // "name" and "André €", as Excel for Windows saves them.
  const bytes = [...Buffer.from('name\nAndr'), 0xe9, 0x20, 0x80, 0x0a];
  const load = (encoding?: string) =>
    page.evaluate(
      async ({ bytes, encoding }) => {
        const file = new File([new Uint8Array(bytes)], 'people.csv');
        const options = { tableName: 'people', sourceOptions: { csv: { encoding } } };
        await (window as unknown as Window).__t.loadData(file, options);
      },
      { bytes, encoding },
    );

  await load();
  await expect(cells).toHaveText(['André €']);
  expect(await warnings(page)).toEqual([['LOAD_ENCODING_GUESSED', 'windows-1252']]);

  await load('windows-1252');
  await expect(cells).toHaveText(['André €']);
  expect(await warnings(page)).toEqual([]);
});

test("a URL's file is read in the charset its server names", async ({ page }) => {
  // "city" and "東京" in Shift_JIS.
  const body = Buffer.from([...Buffer.from('city\n'), 0x93, 0x8c, 0x8b, 0x9e, 0x0a]);
  await page.route('**/cities.csv', (route) =>
    route.fulfill({ headers: { 'content-type': 'text/csv; charset=Shift_JIS' }, body }),
  );

  await page.evaluate(() => (window as unknown as Window).__t.loadData('/cities.csv'));

  await expect(page.locator('.dt-body .dt-row:not([data-placeholder]) .dt-cell')).toHaveText([
    '東京',
  ]);
  expect(await warnings(page)).toEqual([]);
});

test('a UTF-16 file loads, and a zip file says what it is', async ({ page }) => {
  await page.evaluate(async () => {
    const text = '\ufeffcity\tn\n東京\t1\n';
    const units = Uint16Array.from(text, (c) => c.charCodeAt(0)); // little-endian, as the file
    await (window as unknown as Window).__t.loadData(new File([units], 'excel.txt'));
  });
  await expect(page.locator('.dt-body .dt-row:not([data-placeholder]) .dt-cell')).toHaveText([
    '東京',
    '1',
  ]);

  const error = await page.evaluate(() =>
    (window as unknown as Window).__t
      .loadData(new File([new Uint8Array([0x50, 0x4b, 3, 4, 20, 0])], 'book.xlsx'))
      .then(
        () => null,
        (e: { name: string; code: string; message: string }) => [e.name, e.code, e.message],
      ),
  );
  expect(error).toEqual(['LoadError', 'LOAD_FORMAT_UNSUPPORTED', expect.stringContaining('Excel')]);
});
