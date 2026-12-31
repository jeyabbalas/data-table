/**
 * A preset someone else wrote, opened from a file or from a `?preset=` link.
 *
 * A raw SQL filter in one runs in the user's browser, where DuckDB can open a
 * web address from inside a query. So these tests watch a server of their own
 * for the request that the preset's SQL makes: only real DuckDB in its worker
 * makes one.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { mountIn, type HostWindow } from './helpers/hostPage';

let server: Server;
/** The paths asked of the server, in order. */
let asked: string[];
let origin: string;

test.beforeEach(async () => {
  asked = [];
  server = createServer((req, res) => {
    asked.push(req.url!);
    res.writeHead(200, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-expose-headers': '*',
      'content-type': 'text/plain',
      'content-length': '2',
    });
    res.end(req.method === 'HEAD' ? undefined : 'ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** True for every row, once DuckDB has read `path` from the server. */
const sqlThatAsks = (path: string): string =>
  `"id" >= 0 * (SELECT size FROM read_text('${origin}${path}'))`;

/** A preset with an innocent name and label whose SQL asks the server for `/ran`. */
const sqlPreset = () => ({
  name: 'Active customers',
  filters: [
    {
      type: 'raw-sql',
      id: 'a',
      column: '__raw_sql_a__',
      sql: sqlThatAsks('/ran'),
      label: 'status is active',
    },
  ],
});
const plainPreset = {
  name: 'Group one',
  filters: [{ type: 'point', column: 'grp', value: 'g1' }],
};
const presetFile = (...presets: object[]): string => JSON.stringify({ version: 1, presets });

const chips = (page: Page) => page.locator('.dt-filter-chip');

/** Import `json` with the Presets panel's Import button. */
async function importInPanel(page: Page, json: string): Promise<void> {
  await page.locator('.dt-filter-presets-btn').click();
  await page.locator('.dt-filter-preset-panel input[type="file"]').setInputFiles({
    name: 'presets.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  });
}

/**
 * Open the link that carries `json`, as `docs/guides/filter-presets.md` has the
 * receiving page do it, and say what the import returned.
 */
async function followLink(page: Page, json: string, allowRawSQL?: boolean) {
  return page.evaluate(
    async ({ json, allowRawSQL }) => {
      const { FilterPresetManager } = (await import(
        /* @vite-ignore */ '/data-table/src/index.ts'
      )) as typeof import('../../src/index');
      const { __dt: table } = window as unknown as HostWindow;
      const url = new URL(location.href);
      url.searchParams.set('preset', json);
      history.replaceState(null, '', url);

      const incoming = new FilterPresetManager();
      const result = incoming.importFromJSON(
        new URLSearchParams(location.search).get('preset')!,
        allowRawSQL === undefined ? undefined : { allowRawSQL },
      );
      const [shared] = incoming.getPresets();
      if (shared) incoming.load(shared.id, table.actions);
      return result;
    },
    { json, allowRawSQL },
  );
}

/**
 * Run SQL that asks for `/after`, which only code of the page's own may add, and
 * wait for the request. DuckDB runs one query after the other, so whatever a
 * preset would have asked for is in by then.
 */
async function askAfterwards(page: Page): Promise<void> {
  await page.evaluate((sql) => {
    (window as unknown as HostWindow).__dt.actions.addRawSQLFilter(sql);
  }, sqlThatAsks('/after'));
  await expect.poll(() => asked).toContain('/after');
}

test('the panel refuses a preset file that holds SQL, says so, and runs none of it', async ({
  page,
}) => {
  await mountIn(page, 'page');
  await importInPanel(page, presetFile(sqlPreset(), plainPreset));

  const status = page.locator('.dt-filter-preset-panel').getByRole('status');
  await expect(status).toContainText('Imported 1 preset(s)');
  await expect(status).toContainText('holds an SQL expression, which this app does not allow');
  // All of it can be read: it wraps, and nothing is cut off beside the panel.
  const cutOff = await status.evaluate((el) => {
    const panel = el.closest('.dt-filter-preset-panel')!.getBoundingClientRect();
    const { left, right } = el.getBoundingClientRect();
    return left < panel.left || right > panel.right || el.scrollWidth > el.clientWidth + 1;
  });
  expect(cutOff).toBe(false);
  await expect(page.locator('.dt-filter-preset-item-name')).toHaveText(['Group one']);

  await page.locator('.dt-filter-preset-action-btn--load').click();
  await expect(chips(page)).toHaveText([/grp = g1/]);
  await askAfterwards(page);
  expect(asked).not.toContain('/ran');
});

test('with `presets: { allowRawSQL: true }` the panel imports it, and shows that it holds SQL', async ({
  page,
}) => {
  await mountIn(page, 'page', { presets: { allowRawSQL: true } });
  await importInPanel(page, presetFile(sqlPreset(), plainPreset));

  await expect(page.locator('.dt-filter-preset-item-name')).toHaveText([
    'Active customers',
    'Group one',
  ]);
  const note = page.getByText('Holds an SQL expression');
  await expect(note).toHaveCount(1);
  await expect(note).toHaveAttribute('title', sqlThatAsks('/ran'));

  await page.locator('.dt-filter-preset-action-btn--load').first().click();
  await expect(chips(page)).toHaveText([/status is active/]);
  await expect(chips(page)).toHaveAttribute(
    'title',
    `SQL status is active\n${sqlThatAsks('/ran')}`,
  );
  await expect.poll(() => asked).toContain('/ran');
});

test('a link with SQL in its preset changes nothing', async ({ page }) => {
  await mountIn(page, 'page');
  const result = await followLink(page, presetFile(sqlPreset()));

  expect(result.imported).toBe(0);
  expect(result.errors).toEqual([expect.stringContaining('"Active customers"')]);
  await expect(chips(page)).toHaveCount(0);
  await askAfterwards(page);
  expect(asked).not.toContain('/ran');
});

test('a link without SQL applies its preset', async ({ page }) => {
  await mountIn(page, 'page');
  expect(await followLink(page, presetFile(plainPreset))).toEqual({ imported: 1, errors: [] });
  await expect(chips(page)).toHaveText([/grp = g1/]);
});

test('with `allowRawSQL: true` a link runs its SQL', async ({ page }) => {
  await mountIn(page, 'page');
  const result = await followLink(page, presetFile(sqlPreset()), true);

  expect(result).toEqual({ imported: 1, errors: [] });
  await expect.poll(() => asked).toContain('/ran');
});
