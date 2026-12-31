/**
 * A session past the size Chromium stores in one value, with its real
 * IndexedDB, whose way to refuse one fake-indexeddb does not have: the `put`
 * ends the transaction at once, so that nothing more can be asked of it, and
 * only its `abort` event says why.
 */
import { expect, test, type Page } from '@playwright/test';

/** A page of the dev server that leaves saved sessions alone. */
const PAGE = './shortcuts/';
const TABLE = 'session_too_large';

type SpecWindow = { __t: import('../../src/index').DataTable; __errors: string[] };

async function mount(page: Page): Promise<void> {
  await page.evaluate(async (table) => {
    const w = window as unknown as SpecWindow;
    const mod = (await import(
      /* @vite-ignore */ '/data-table/src/index.ts'
    )) as typeof import('../../src/index');
    await import(/* @vite-ignore */ '/data-table/src/styles/index.css?import');
    const host = document.createElement('div');
    host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 600px; height: 400px;';
    document.body.appendChild(host);
    w.__t = await mod.createDataTable({
      container: host,
      source: 'id,x\n1,10\n2,20\n',
      sourceFormat: 'csv',
      tableName: table,
      visualizations: false,
    });
    w.__errors = [];
    w.__t.on('error', ({ error, source }) =>
      w.__errors.push(`${source} ${error.code} ${error.message}`),
    );
  }, TABLE);
}

/** Sort, and wait until the save this asks for has been tried. */
async function sort(page: Page, direction: 'asc' | 'desc'): Promise<void> {
  await page.evaluate(async (direction) => {
    const { __t: table } = window as unknown as SpecWindow;
    table.actions.setSort([{ column: 'id', direction }]);
    await new Promise((resolve) => setTimeout(resolve, 1500)); // The debounce is 500 ms.
  }, direction);
}

const errors = (page: Page) => page.evaluate(() => (window as unknown as SpecWindow).__errors);

test('a session too large to store is reported once, and saved again once it can be', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Firefox and WebKit store a value of this size');
  await page.goto(PAGE);
  await mount(page);
  // One long text, which costs less here than ten million vector values.
  await page.evaluate(() => {
    const { __t: table } = window as unknown as SpecWindow;
    table.actions.setColumnHeaderTooltip('x', 'x'.repeat(140_000_000));
  });
  await sort(page, 'asc');
  const reported = await errors(page);
  expect(reported).toEqual([
    expect.stringMatching(/^persistence SAVE_FAILED .*serialized.* too large/),
  ]);
  await sort(page, 'desc');
  await sort(page, 'asc');
  expect(await errors(page)).toEqual(reported);

  await page.evaluate(async () => {
    const { __t: table } = window as unknown as SpecWindow;
    table.actions.setColumnHeaderTooltip('x', null);
    await table.actions.addDerivedColumn({ kind: 'expression', name: 'y', expression: 'x + 1' });
  });
  await sort(page, 'desc');
  expect(await errors(page)).toEqual(reported);
  await page.reload();
  await mount(page);
  expect(
    await page.evaluate(() => (window as unknown as SpecWindow).__t.state.sortColumns.get()),
  ).toEqual([{ column: 'id', direction: 'desc' }]);
});
