/**
 * What an undo and a reload do to derived columns, in real Chromium with
 * the real DuckDB worker, IndexedDB, keyboard and a real page reload:
 *
 * - a column edited to read one added after it comes back after a reload,
 *   with its filter and sort;
 * - one that cannot come back is reported with a `warning` event;
 * - a column that reads one edited to be a date is drawn as dates;
 * - a sort clicked and a filter added while `Ctrl+Z` rebuilds the columns
 *   stay, and the next `Ctrl+Z` takes back the filter alone.
 */
import { expect, test, type Page } from '@playwright/test';

const HOST_ID = 'derived-restore-host';
const TABLE = 'derived_restore';
/** A page of the dev server that leaves saved sessions alone. */
const PAGE = './shortcuts/';

type SpecWindow = {
  __t: import('../../src/index').DataTable;
  __events: { warnings: unknown[]; errors: string[] };
};

/** Mount a table and load `csv` into it, listening from before the load. */
async function mount(page: Page, csv: string): Promise<void> {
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
      w.__t = await mod.createDataTable({ container: host });
      w.__events = { warnings: [], errors: [] };
      w.__t.on('warning', ({ code, details }) => w.__events.warnings.push({ code, details }));
      w.__t.on('error', ({ error }) => w.__events.errors.push(error.message));
      await w.__t.loadData(csv, { tableName: table, sourceFormat: 'csv' });
    },
    { hostId: HOST_ID, table: TABLE, csv },
  );
}

const CSV = 'id,price\n1,100\n2,200\n3,300\n';

const expression = (name: string, sql: string) => ({ kind: 'expression', name, expression: sql });

/** Add expression columns, then edit one. */
async function derive(page: Page, adds: [string, string][], edit?: [string, string]) {
  const results = await page.evaluate(
    async ({ adds, edit }) => {
      const { actions } = (window as unknown as SpecWindow).__t;
      const done = [];
      for (const def of adds) done.push(await actions.addDerivedColumn(def as never));
      if (edit) done.push(await actions.updateDerivedColumn(edit.name, edit as never));
      return done;
    },
    { adds: adds.map((add) => expression(...add)), edit: edit && expression(...edit) },
  );
  expect(results).toEqual(results.map(() => ({ success: true })));
}

/** The text of a column's cells, in the order of the rows shown. */
function cells(page: Page, column: string): Promise<string[]> {
  return page
    .locator(`#${HOST_ID} .dt-body .dt-row:not([data-placeholder]) [data-column="${column}"]`)
    .allTextContents();
}

function view(page: Page) {
  return page.evaluate(() => {
    const { state } = (window as unknown as SpecWindow).__t;
    return {
      derived: state.derivedColumns.get().map((def) => def.name),
      visible: state.visibleColumns.get(),
      filters: state.filters.get().map((filter) => filter.column),
      sort: state.sortColumns.get().map((sort) => `${sort.column} ${sort.direction}`),
    };
  });
}

const events = (page: Page) => page.evaluate(() => (window as unknown as SpecWindow).__events);

test('a column edited to read one added after it comes back after a reload', async ({ page }) => {
  await page.goto(PAGE);
  await mount(page, CSV);
  await derive(
    page,
    [
      ['total', 'price * 1.0'],
      ['tax', 'price * 0.5'],
    ],
    ['total', 'price + tax'],
  );
  await page.evaluate(async () => {
    const t = (window as unknown as SpecWindow).__t;
    t.actions.addFilter({ type: 'range', column: 'total', min: 200, max: 1000 });
    t.actions.setSort([{ column: 'total', direction: 'desc' }]);
    // Saves the session.
    await t.destroy();
  });

  await page.reload();
  await mount(page, CSV);
  expect(await view(page)).toEqual({
    derived: ['total', 'tax'],
    visible: ['id', 'price', 'total', 'tax'],
    filters: ['total'],
    sort: ['total desc'],
  });
  await expect.poll(() => cells(page, 'total')).toEqual(['450', '300']);
  expect(await events(page)).toEqual({ warnings: [], errors: [] });

  // The next data has no `price`: neither column can come back, and each
  // says why.
  await page.evaluate(() => (window as unknown as SpecWindow).__t.destroy());
  await page.reload();
  await mount(page, 'id,cost\n1,100\n2,200\n');
  const missing = (column: string, name: string) => ({
    code: 'DERIVED_COLUMN_NOT_RESTORED',
    details: {
      column,
      reason: expect.stringMatching(new RegExp(`"${name}" not found`)),
      code: 'EXPRESSION_INVALID',
    },
  });
  expect(await events(page)).toEqual({
    warnings: [missing('tax', 'price'), missing('total', 'price')],
    errors: [],
  });
  // A column new to the session, `cost`, is restored hidden.
  expect(await view(page)).toEqual({ derived: [], visible: ['id'], filters: [], sort: [] });
  await expect.poll(() => cells(page, 'id')).toEqual(['1', '2']);
});

test('a column that reads one made a date is drawn as dates', async ({ page }) => {
  await page.goto(PAGE);
  await mount(page, CSV);
  await derive(page, [
    ['due', 'id * 2'],
    ['due_copy', 'due'],
  ]);
  await expect.poll(() => cells(page, 'due_copy')).toEqual(['2', '4', '6']);
  await page.evaluate(() =>
    (window as unknown as SpecWindow).__t.actions.addFilter({
      type: 'range',
      column: 'due_copy',
      min: 3,
      max: 9,
    }),
  );
  await derive(page, [], ['due', "DATE '2024-01-01' + id::INTEGER"]);
  // The filter compared numbers: it goes, as one on `due` would.
  await expect
    .poll(() => cells(page, 'due_copy'))
    .toEqual(['2024-01-02', '2024-01-03', '2024-01-04']);
  await expect(
    page.locator(`#${HOST_ID} .dt-col-header[data-column="due_copy"] .dt-col-type`),
  ).toHaveText('date');
  expect((await events(page)).errors).toEqual([]);
});

test('a sort and a filter made while Ctrl+Z runs stay', async ({ page }) => {
  await page.goto(PAGE);
  await mount(page, CSV);
  await derive(page, [
    ['a', 'price * 2'],
    ['b', 'price * 3'],
  ]);
  await expect.poll(() => cells(page, 'b')).toEqual(['300', '600', '900']);

  // Hold the undo at the first statement that touches the VIEW.
  await page.evaluate(() => {
    const w = window as unknown as SpecWindow & { __release: () => void; __held: boolean };
    const held = new Promise<void>((resolve) => (w.__release = resolve));
    const bridge = w.__t.bridge;
    const query = bridge.query.bind(bridge);
    bridge.query = (async (...args: Parameters<typeof query>) => {
      if (/^(DROP|CREATE OR REPLACE) VIEW/.test(args[0])) {
        w.__held = true;
        await held;
      }
      return query(...args);
    }) as typeof bridge.query;
  });
  const grid = page.locator(`#${HOST_ID} .dt-grid`);
  await grid.focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => (window as unknown as { __held?: boolean }).__held);
  const header = page.locator(`#${HOST_ID} .dt-col-header[data-column="price"]`);
  await header.hover();
  await header.locator('.dt-col-sort-btn').click();
  await page.evaluate(() =>
    (window as unknown as SpecWindow).__t.actions.addFilter({
      type: 'range',
      column: 'id',
      min: 2,
      max: 9,
    }),
  );
  expect((await view(page)).derived).toEqual(['a', 'b']);
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());

  const landed = {
    derived: ['a'],
    visible: ['id', 'price', 'a'],
    filters: ['id'],
    sort: ['price asc'],
  };
  await expect.poll(() => view(page)).toEqual(landed);
  await expect.poll(() => cells(page, 'a')).toEqual(['400', '600']);

  await grid.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => view(page)).toEqual({ ...landed, filters: [] });
  await page.keyboard.press('Control+z');
  await expect.poll(() => view(page)).toEqual({ ...landed, filters: [], sort: [] });
  await expect.poll(() => cells(page, 'a')).toEqual(['200', '400', '600']);
  expect((await events(page)).errors).toEqual([]);
});
