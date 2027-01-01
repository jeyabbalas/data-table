/**
 * A download that stops in the middle of the file, from a real server: the
 * browser must close its connection as a newer load is asked for, and the
 * newer load must not wait for it.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, test } from '@playwright/test';

let server: Server;
let url: string;
/** How many requests came in, and how many of them the browser gave up. */
let opened: number;
let closed: number;

test.beforeEach(async () => {
  opened = closed = 0;
  server = createServer((_request, response) => {
    opened++;
    response.on('close', () => closed++);
    response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/csv' });
    response.write('id\n1\n2\n'); // and no end
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stalled.csv`;
});

test.afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

test('a stalled download stops for a newer load, and for the signal of the app', async ({
  page,
}) => {
  await page.goto('./');
  await page.evaluate(async (url) => {
    const mod = (await import(
      /* @vite-ignore */ '/data-table/src/index.ts'
    )) as typeof import('../../src/index');
    const host = document.createElement('div');
    host.style.height = '400px';
    document.body.replaceChildren(host);
    const table = await mod.createDataTable({ container: host, persistence: false });
    const events: string[] = [];
    table.on('loadComplete', ({ tableName }) => events.push(`loadComplete ${tableName}`));
    table.on('loadError', ({ error }) => events.push(`loadError ${error.code}`));
    const abort = new AbortController();
    const load = (source: string, tableName: string, signal?: AbortSignal) =>
      table.loadData(source, { tableName, ...(signal && { signal }) }).then(
        () => `${tableName} resolved`,
        (error: { code: string }) => `${tableName} ${error.code}`,
      );
    Object.assign(window, { __events: events, __abort: abort, __load: load, __url: url });
    Object.assign(window, { __stalled: load(url, 'stalled') });
  }, url);
  type Window = {
    __events: string[];
    __abort: AbortController;
    __load: (source: string, tableName: string, signal?: AbortSignal) => Promise<string>;
    __stalled: Promise<string>;
    __url: string;
  };
  await expect.poll(() => opened).toBe(1);

  const ends = await page.evaluate(async () => {
    const w = window as unknown as Window;
    return Promise.all([w.__load('id\n1\n2\n3', 'newer'), w.__stalled]);
  });

  expect(ends).toEqual(['newer resolved', 'stalled resolved']);
  await expect(page.locator('.dt-body .dt-row:not([data-placeholder])')).toHaveCount(3);
  await expect.poll(() => closed).toBe(1);

  await page.evaluate(() => {
    const w = window as unknown as Window;
    w.__stalled = w.__load(w.__url, 'aborted', w.__abort.signal);
  });
  await expect.poll(() => opened).toBe(2);
  const aborted = await page.evaluate(() => {
    const w = window as unknown as Window;
    w.__abort.abort();
    return w.__stalled;
  });

  expect(aborted).toBe('aborted LOAD_ABORTED');
  await expect.poll(() => closed).toBe(2);
  expect(await page.evaluate(() => (window as unknown as Window).__events)).toEqual([
    'loadComplete newer',
    'loadError LOAD_ABORTED',
  ]);
});
