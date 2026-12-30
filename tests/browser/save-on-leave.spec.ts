/**
 * The last change before a page is left, in real Chromium with real
 * IndexedDB, a real reload and a real click on a link.
 *
 * A change made less than half a second before the page goes is written as
 * the page is hidden. Chromium aborts the transactions a page leaves
 * uncommitted, and one commits by itself only once its answers have come
 * back: with a large session record, or a next page that shows fast, they
 * never do. jsdom and fake-indexeddb tear nothing down.
 */
import { expect, test, type Page } from '@playwright/test';

/** A page of the dev server that leaves saved sessions alone. */
const PAGE = './shortcuts/';
const TABLE = 'save_on_leave';
const ROWS = 200_000;

type SpecWindow = { __t: import('../../src/index').DataTable };

/** Load `ROWS` rows into a table that saves its session, and restores the saved one. */
async function mount(page: Page): Promise<void> {
  await page.evaluate(
    async ({ table, rows }) => {
      const mod = (await import(
        /* @vite-ignore */ '/data-table/src/index.ts'
      )) as typeof import('../../src/index');
      await import(/* @vite-ignore */ '/data-table/src/styles/index.css?import');
      const host = document.createElement('div');
      host.style.cssText = 'position: fixed; inset: 60px auto auto 0; width: 600px; height: 400px;';
      document.body.appendChild(host);
      const lines = ['id'];
      for (let i = 0; i < rows; i++) lines.push(String(i));
      (window as unknown as SpecWindow).__t = await mod.createDataTable({
        container: host,
        source: lines.join('\n'),
        sourceFormat: 'csv',
        tableName: table,
        visualizations: false,
      });
    },
    { table: TABLE, rows: ROWS },
  );
}

/** Add a vector column and an annotation, sort, and wait until all are saved. */
async function saveSession(page: Page): Promise<void> {
  await page.evaluate(async (rows) => {
    const { __t: table } = window as unknown as SpecWindow;
    const values = Array.from({ length: rows }, (_, i) => Math.sin(i));
    await table.actions.addDerivedColumn({
      kind: 'vector',
      name: 'v',
      vectorType: 'float',
      values,
    });
    table.annotations.add({ scope: 'row', rowId: 1, severity: 'error', message: 'first' });
    table.actions.setSort([{ column: 'id', direction: 'asc' }]);
  }, ROWS);
  await expect.poll(() => storedSort(page)).toEqual([{ column: 'id', direction: 'asc' }]);
}

/** The sort the stored session record has. */
function storedSort(page: Page): Promise<unknown> {
  return page.evaluate(
    (table) =>
      new Promise((resolve) => {
        const open = indexedDB.open('dt-sessions');
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('sessions').objectStore('sessions').get(table);
          get.onsuccess = () => {
            db.close();
            resolve((get.result as { sortColumns?: unknown } | undefined)?.sortColumns);
          };
        };
      }),
    TABLE,
  );
}

/** Sort the other way, and annotate a row if asked to, in the page's last moments. */
function lastChange(page: Page, annotate: boolean): Promise<void> {
  return page.evaluate((annotate) => {
    const { __t: table } = window as unknown as SpecWindow;
    if (annotate) {
      table.annotations.add({ scope: 'row', rowId: 2, severity: 'info', message: 'last' });
    }
    table.actions.setSort([{ column: 'id', direction: 'desc' }]);
  }, annotate);
}

function restored(page: Page) {
  return page.evaluate(() => {
    const { __t: table } = window as unknown as SpecWindow;
    return {
      sort: table.state.sortColumns.get(),
      annotations: table.annotations.getAll().map((annotation) => annotation.message),
    };
  });
}

for (const annotate of [false, true]) {
  const change = annotate ? 'a sort and an annotation' : 'a sort';

  test(`a reload right after ${change} keeps the change`, async ({ page }) => {
    await page.goto(PAGE);
    await mount(page);
    await saveSession(page);

    await lastChange(page, annotate);
    await page.reload();
    await mount(page);
    expect(await restored(page)).toEqual({
      sort: [{ column: 'id', direction: 'desc' }],
      annotations: annotate ? ['first', 'last'] : ['first'],
    });
  });
}

test('a click on a link right after a sort keeps the sort', async ({ page }) => {
  await page.goto(PAGE);
  await mount(page);
  await saveSession(page);
  // A page that comes back at once, as one the browser has cached does.
  await page.route('**/leave.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Left</title>' }),
  );
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.id = 'leave';
    link.textContent = 'Leave';
    link.href = './leave.html';
    link.style.cssText = 'position: fixed; inset: 0 auto auto 0; background: white;';
    document.body.appendChild(link);
  });

  await lastChange(page, false);
  await page.locator('#leave').click();
  await expect(page).toHaveTitle('Left');
  await page.goto(PAGE);
  expect(await storedSort(page)).toEqual([{ column: 'id', direction: 'desc' }]);
});
