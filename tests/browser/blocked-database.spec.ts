/**
 * A session database that another tab holds, in real browsers.
 *
 * A delete waits for a connection that does not close when it is asked to,
 * as tabs still open on old releases of this library do not, and every open
 * waits behind the delete, without a `blocked` event. `createDataTable()`
 * waited with it, until that tab was closed.
 */
import { expect, test, type Page } from '@playwright/test';

/** A page of the dev server that leaves saved sessions alone. */
const PAGE = './shortcuts/';

type SpecWindow = { __held: IDBDatabase };

test('a table mounts without persistence while another tab blocks the database', async ({
  page,
  context,
}) => {
  const other: Page = await context.newPage();
  await other.goto(PAGE);
  await other.evaluate(async () => {
    const open = indexedDB.open('dt-sessions');
    (window as unknown as SpecWindow).__held = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error as DOMException);
    });
    indexedDB.deleteDatabase('dt-sessions');
  });

  await page.goto(PAGE);
  const mounted = await page.evaluate(async () => {
    const mod = (await import(
      /* @vite-ignore */ '/data-table/src/index.ts'
    )) as typeof import('../../src/index');
    await import(/* @vite-ignore */ '/data-table/src/styles/index.css?import');
    const host = document.createElement('div');
    host.id = 'dt-test-host';
    host.style.cssText = 'position: fixed; inset: 60px auto auto 0; width: 600px; height: 400px;';
    document.body.appendChild(host);
    const bridge = new mod.WorkerBridge();
    await bridge.initialize();
    const start = performance.now();
    const table = await mod.createDataTable({
      container: host,
      bridge,
      source: 'id\n1\n2',
      sourceFormat: 'csv',
      tableName: 'blocked_database',
      visualizations: false,
    });
    const took = performance.now() - start;
    const codes: string[] = [];
    table.on('warning', ({ code }) => codes.push(code));
    await Promise.resolve();
    return { took, codes, active: table.isPersistenceActive() };
  });
  expect(mounted.codes).toEqual(['PERSISTENCE_UNAVAILABLE']);
  expect(mounted.active).toBe(false);
  expect(mounted.took).toBeGreaterThan(4_000);
  expect(mounted.took).toBeLessThan(12_000);
  await expect(page.locator('#dt-test-host .dt-row').first()).toBeVisible();

  // The other tab goes, the delete ends, and the open that was given up goes
  // through. It is closed at once: another delete need not wait for it.
  await other.close();
  const deleted = page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const request = indexedDB.deleteDatabase('dt-sessions');
        request.onsuccess = () => resolve('deleted');
        request.onerror = () => resolve('failed');
      }),
  );
  await expect(deleted).resolves.toBe('deleted');
});
