/**
 * CSV and JSON files longer than the browser's longest string.
 *
 * The page read such a file with `file.text()`, and the worker decoded JSON
 * into one string. Past about 512 MiB, Chromium gives `''` for either and
 * throws nothing, and an empty file is a valid load: the table showed no
 * rows, and `loadComplete` fired. WebKit does not read more than about
 * 256 MiB of a file at once. DuckDB gets the file's bytes now, which the
 * worker reads a piece at a time.
 */

import { expect, test } from '@playwright/test';

type Window = { __t: import('../../src/index').DataTable; __events: string[] };

const MIB = 1024 * 1024;
/** Past Chromium's limit, 2^29 - 24 characters. */
const SIZE = 520 * MIB;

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
    w.__t = await mod.createDataTable({
      container: host,
      persistence: false,
      visualizations: false,
    });
    w.__events = [];
    w.__t.on('loadComplete', ({ rowCount }) => w.__events.push(`loadComplete ${rowCount}`));
    w.__t.on('warning', ({ code }) => w.__events.push(`warning ${code}`));
  });
});

/**
 * Long lines, so that the rows are few. `line` has to repeat within `head`
 * and `tail`; a JSON array's comma is part of it.
 */
const FILES = [
  { name: 'rows.csv', head: 'n,note\n', line: ['7,', 'x', '\n'], tail: '7,last' },
  { name: 'rows.ndjson.json', head: '', line: ['{"n":7,"note":"', 'x', '"}\n'], tail: '{"n":7}' },
  { name: 'rows.json', head: '[', line: ['{"n":7,"note":"', 'x', '"},\n'], tail: '{"n":7}]' },
] as const;

for (const file of FILES) {
  test(`${file.name}: every row of a file of 520 MiB loads`, async ({ page }) => {
    test.setTimeout(180_000);
    const result = await page.evaluate(
      async ({ name, head, line, tail, size, mib }) => {
        const w = window as unknown as Window;
        const [before, fill, after] = line;
        // 1 KiB a line, in blocks of 1 MiB.
        const row = before + fill.repeat(1024 - before.length - after.length) + after;
        const block = row.repeat(1024);
        const blocks = Math.ceil(size / mib);
        const source = new File([head, ...Array<string>(blocks).fill(block), tail], name);
        await w.__t.loadData(source);
        return {
          size: source.size,
          expected: blocks * 1024 + 1,
          rows: w.__t.state.totalRows.get(),
          events: w.__events,
        };
      },
      { ...file, size: SIZE, mib: MIB },
    );

    expect(result.size).toBeGreaterThan(2 ** 29);
    expect(result.rows).toBe(result.expected);
    expect(result.events).toEqual([`loadComplete ${result.expected}`]);
    const sums = await page.evaluate(() => {
      const { bridge, state } = (window as unknown as Window).__t;
      return bridge.query(
        `SELECT sum(n)::DOUBLE AS n, count(*) FILTER (WHERE length(note) > 900)::INTEGER AS long
         FROM "${state.tableName.get()}"`,
      );
    });
    expect(sums).toEqual([{ n: 7 * result.expected, long: result.expected - 1 }]);
  });
}
