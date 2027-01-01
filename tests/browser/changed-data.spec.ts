/**
 * A session over data that changed since it was saved, with the real DuckDB
 * worker, IndexedDB and page reloads: a vector column and the annotations of
 * rows do not come back on other rows, the app is told once, and they come
 * back with the rows they belong to. `tests/DataTable.changedData.duckdb.test.ts`
 * holds the rest.
 */
import { expect, test, type Page } from '@playwright/test';

/** A page of the dev server that leaves saved sessions alone. */
const PAGE = './shortcuts/';
const TABLE = 'changed_data';
const HOST_ID = 'changed-data-host';

type SpecWindow = {
  __t: import('../../src/index').DataTable;
  __store: import('../../src/index').SessionStore;
  __warnings: unknown[];
};

const MONDAY = 'id,amount\n1,10\n2,20\n3,30\n';
const TUESDAY = 'id,amount\n9,90\n1,10\n2,20\n';

/** Open the page, as a visit does, with `csv` as the data of the day. */
async function visit(page: Page, csv: string): Promise<void> {
  await page.goto(PAGE);
  await page.evaluate(
    async ({ hostId, table, csv }) => {
      const w = window as unknown as SpecWindow;
      const mod = (await import(
        /* @vite-ignore */ '/data-table/src/index.ts'
      )) as typeof import('../../src/index');
      await import(/* @vite-ignore */ '/data-table/src/styles/index.css?import');
      const host = document.createElement('div');
      host.id = hostId;
      host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 900px; height: 500px;';
      document.body.appendChild(host);
      w.__store = new mod.SessionStore();
      w.__t = await mod.createDataTable({
        container: host,
        source: new Blob([csv]),
        sourceFormat: 'csv',
        tableName: table,
      });
      w.__warnings = [];
      w.__t.on('warning', ({ code, details }) => w.__warnings.push({ code, details }));
    },
    { hostId: HOST_ID, table: TABLE, csv },
  );
}

const leave = (page: Page) => page.evaluate(() => (window as unknown as SpecWindow).__t.destroy());

/** What the page shows, and what the app was told. */
async function seen(page: Page) {
  const cells = await page
    .locator(`#${HOST_ID} .dt-body .dt-row:not([data-placeholder]) [data-column="score"]`)
    .allTextContents();
  const rest = await page.evaluate(async () => {
    const { __t: table, __warnings: warnings, __store: store } = window as unknown as SpecWindow;
    return {
      notes: table.annotations.getAll().map(({ message }) => message),
      sort: table.state.sortColumns.get().map(({ column }) => column),
      sessions: await store.list(),
      warnings,
    };
  });
  return { cells, ...rest };
}

test('what belongs to the rows waits for them, over reloads', async ({ page }) => {
  await visit(page, MONDAY);
  await page.evaluate(async () => {
    const { __t: table } = window as unknown as SpecWindow;
    await table.actions.addDerivedColumn({
      kind: 'vector',
      name: 'score',
      vectorType: 'integer',
      values: [100, 200, 300],
    });
    table.annotations.add({ scope: 'row', rowId: 0, severity: 'error', message: 'about id 1' });
    table.actions.setSort([{ column: 'id', direction: 'asc' }]);
  });
  await leave(page);

  const told = {
    code: 'PERSISTENCE_DATA_CHANGED',
    details: { tableName: TABLE, columns: ['score'], annotations: 1 },
  };
  const held = { cells: [], notes: [], sort: ['id'], sessions: [TABLE] };
  await visit(page, TUESDAY);
  await expect.poll(() => seen(page)).toEqual({ ...held, warnings: [told] });
  await leave(page);
  await visit(page, TUESDAY);
  await expect.poll(() => seen(page)).toEqual({ ...held, warnings: [] });
  await leave(page);

  await visit(page, MONDAY);
  await expect
    .poll(() => seen(page))
    .toEqual({
      cells: ['100', '200', '300'],
      notes: ['about id 1'],
      sort: ['id'],
      sessions: [TABLE],
      warnings: [],
    });
  await leave(page);
});

test('a page reloaded right after an annotation knows its data', async ({ page }) => {
  await visit(page, MONDAY);
  await page.evaluate(() =>
    (window as unknown as SpecWindow).__t.annotations.add({
      scope: 'row',
      rowId: 0,
      severity: 'error',
      message: 'about id 1',
    }),
  );
  // No destroy(): the page goes, and saves as it does. The fingerprint is
  // asked for as the annotation is added.
  await page.waitForTimeout(200);
  await visit(page, TUESDAY);
  await expect.poll(async () => (await seen(page)).warnings).toHaveLength(1);
  expect((await seen(page)).notes).toEqual([]);
  await leave(page);
});
