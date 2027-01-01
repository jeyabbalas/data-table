/**
 * @vitest-environment jsdom
 *
 * A query for the rows, or for their count, that fails, through
 * `createDataTable` against real DuckDB.
 *
 * The grid used to stay on "Loading row 1…", which says that the rows are on
 * their way, and nobody was told: the failure went to the console only. The
 * count kept the previous filters' value, and `filterChange` and the live
 * region announced it for the new ones. Now the table emits one `error` with
 * `source: 'query'`, the grid says why over its body, with a Retry button,
 * and a count that failed is no rows and no `filterChange`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDataTable, quoteIdentifier, WorkerInitError, type DataTable } from '@/index';
import type { TableEvents } from '@/core/TableEvents';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

/** 500 rows: id 0…499; code, text, a number but for the last row's. */
const CSV = [
  'id,code',
  ...Array.from({ length: 500 }, (_, i) => `${i},${i === 499 ? 'Cancelled' : i}`),
].join('\n');

/** Runs on the first rows, and fails on the last: DuckDB quotes its value. */
const CAST = 'CAST(code AS INTEGER) >= 0';

let harness: NodeDuckDBHarness;
let loads = 0;
let queries: string[] = [];
let failWhen: (sql: string) => Error | null = () => null;
const tables: DataTable[] = [];

beforeAll(async () => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 500,
  });
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  }
  await harness.cleanup();
});

beforeEach(() => {
  queries = [];
  failWhen = () => null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

interface Mounted {
  table: DataTable;
  root: HTMLElement;
  errors: TableEvents['error'][];
  filterChanges: TableEvents['filterChange'][];
}

async function mount(): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const base = makeNodeBridge(harness.conn, harness.db);
  const bridge = {
    ...base,
    query: async (sql: string, ...rest: unknown[]) => {
      queries.push(sql);
      const failure = failWhen(sql);
      if (failure) throw failure;
      return (base.query as (...args: unknown[]) => Promise<unknown>)(sql, ...rest);
    },
    initialize: async () => {},
    isInitialized: () => true,
    terminate: () => {},
    dropTable: async (name: string) => {
      await harness.conn.query(`DROP TABLE IF EXISTS ${quoteIdentifier(name)}`);
    },
  } as unknown as WorkerBridge;
  const table = await createDataTable({
    container,
    bridge,
    visualizations: false,
    persistence: false,
    presets: false,
  });
  tables.push(table);
  await table.loadData(new Blob([CSV]), {
    sourceFormat: 'csv',
    tableName: `query_failures_${++loads}`,
  });
  const errors: TableEvents['error'][] = [];
  const filterChanges: TableEvents['filterChange'][] = [];
  table.on('error', (payload) => errors.push(payload));
  table.on('filterChange', (payload) => filterChanges.push(payload));
  return { table, root: table.container.getElement(), errors, filterChanges };
}

const notice = (root: HTMLElement) => root.querySelector('.dt-rows-failure__text')?.textContent;
const retry = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('.dt-rows-failure__retry')!;
const loading = (root: HTMLElement) => root.querySelectorAll('[data-placeholder]').length;
const rows = (root: HTMLElement) => root.querySelectorAll('.dt-row:not([data-placeholder])').length;
const announced = (root: HTMLElement) => root.querySelector('.dt-announce')!.textContent;
/** A moment for what should not happen. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 600));

describe('filters that cannot run', () => {
  it('say so once in an event, in the grid and to a screen reader', async () => {
    const { table, root, errors, filterChanges } = await mount();
    table.actions.addRawSQLFilter('"gone" > 1');

    const reason = /^Could not load the rows: Binder Error: Referenced column "gone" not found/;
    await vi.waitFor(() => expect(notice(root)).toMatch(reason));
    await aWhile();
    expect(loading(root)).toBe(0);
    expect(rows(root)).toBe(0);
    expect(announced(root)).toMatch(reason);

    // The query for the rows and the one for their count both failed.
    expect(errors).toHaveLength(1);
    expect(errors[0]!.source).toBe('query');
    expect(errors[0]!.error.code).toBe('QUERY_RUNTIME');

    // The rows are not counted, so no count is given for the filter.
    expect(table.state.filteredRows.get()).toBe(0);
    expect(filterChanges).toEqual([]);
    await vi.waitFor(() =>
      expect(root.querySelector('[role="status"]')!.textContent).toMatch(/showing 0 of 500/),
    );
  });

  it('give way to the next filters, which show their rows', async () => {
    const { table, root, errors, filterChanges } = await mount();
    const id = table.actions.addRawSQLFilter('"gone" > 1');
    await vi.waitFor(() => expect(notice(root)).toBeDefined());

    table.actions.updateRawSQLFilter(id, '"id" < 3', '');
    await vi.waitFor(() => expect(rows(root)).toBe(3));
    expect(notice(root)).toBeUndefined();
    await vi.waitFor(() =>
      expect(filterChanges.at(-1)).toMatchObject({ filteredRowCount: 3, totalRowCount: 500 }),
    );
    expect(errors).toHaveLength(1);

    // Undone, they fail again, which is another failure.
    table.actions.undo();
    await vi.waitFor(() => expect(notice(root)).toBeDefined());
    await vi.waitFor(() => expect(errors).toHaveLength(2));

    table.actions.clearFilters();
    await vi.waitFor(() => expect(rows(root)).toBeGreaterThan(0));
    expect(notice(root)).toBeUndefined();
  });
});

describe('a count that fails where the rows in view do not', () => {
  it('leaves no rows, and is asked again first by Retry', async () => {
    const { table, root, errors } = await mount();
    table.actions.addRawSQLFilter(CAST);
    await vi.waitFor(() =>
      expect(notice(root)).toMatch(/Conversion Error: Could not convert string 'Cancelled'/),
    );
    // The query for the rows may fail first, and Retry would ask for those.
    await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(0));
    expect(rows(root)).toBe(0);
    expect(errors).toHaveLength(1);

    await harness.conn.query(
      `UPDATE ${quoteIdentifier(table.state.tableName.get()!)} SET code = '1' WHERE id = 499`,
    );
    queries = [];
    retry(root).focus();
    retry(root).click();
    await vi.waitFor(() => expect(rows(root)).toBeGreaterThan(0));
    expect(queries[0]).toMatch(/^SELECT COUNT\(\*\)/);
    expect(table.state.filteredRows.get()).toBe(500);
    expect(notice(root)).toBeUndefined();
    expect(errors).toHaveLength(1);
    // The button went away with the focus on it.
    expect(document.activeElement).toBe(table.container.getGridElement());
  });

  it('is reported again when Retry fails', async () => {
    const { table, root, errors } = await mount();
    table.actions.addRawSQLFilter(CAST);
    await vi.waitFor(() => expect(notice(root)).toBeDefined());
    retry(root).click();
    await vi.waitFor(() => expect(errors).toHaveLength(2));
    await vi.waitFor(() => expect(notice(root)).toBeDefined());
  });
});

describe('rows that fail where their count does not', () => {
  const isRowQuery = (sql: string) => sql.startsWith('SELECT "__rowid__"');

  it('are reported once through the tries that follow, and load when one lands', async () => {
    const { table, root, errors } = await mount();
    failWhen = (sql) => (isRowQuery(sql) ? new Error('IO Error: disk full') : null);
    table.actions.toggleSort('id');
    await vi.waitFor(() =>
      expect(notice(root)).toBe('Could not load the rows: IO Error: disk full'),
    );
    await aWhile();
    expect(
      queries.filter((sql) => isRowQuery(sql) && sql.includes('ORDER BY')).length,
    ).toBeGreaterThan(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ source: 'query', error: { code: 'QUERY_RUNTIME' } });
    expect(loading(root)).toBe(0);

    failWhen = () => null;
    await vi.waitFor(() => expect(rows(root)).toBeGreaterThan(0), { timeout: 3000 });
    expect(notice(root)).toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  it('load at once with Retry, shown as loading meanwhile', async () => {
    const { table, root } = await mount();
    failWhen = (sql) => (isRowQuery(sql) ? new Error('IO Error: disk full') : null);
    table.actions.toggleSort('id');
    await vi.waitFor(() => expect(notice(root)).toBeDefined());
    failWhen = () => null;
    queries = [];
    retry(root).click();
    expect(loading(root)).toBeGreaterThan(0);
    // Sent before the wait of 250 ms and more that a try of its own takes.
    await vi.waitFor(() => expect(queries.some(isRowQuery)).toBe(true), { timeout: 100 });
    await vi.waitFor(() => expect(rows(root)).toBeGreaterThan(0));
    expect(notice(root)).toBeUndefined();
  });
});

describe('a worker that failed', () => {
  it('is named over the body, without Retry, and not reported again', async () => {
    const { table, root, errors } = await mount();
    failWhen = () =>
      new WorkerInitError('The worker ran out of memory', { code: 'WORKER_CRASHED' });
    table.actions.toggleSort('id');
    await vi.waitFor(() =>
      expect(notice(root)).toBe('Could not load the rows: The worker ran out of memory'),
    );
    expect(retry(root).hidden).toBe(true);
    await aWhile();
    // The bridge tells of it once for each table; this one's has no such hook.
    expect(errors).toEqual([]);
  });
});

describe('an export that fails in the dialog', () => {
  it('is one `error` event with `source: "export"`, and one that is cancelled none', async () => {
    const { table, errors } = await mount();
    table.actions.addRawSQLFilter(CAST);
    await aWhile();
    errors.length = 0;

    table.openExportDialog();
    const dialog = document.querySelector<HTMLElement>('.dt-export-dialog')!;
    const download = dialog.querySelector<HTMLButtonElement>('.dt-export-btn')!;
    dialog.querySelector<HTMLInputElement>('input[value="filtered"]')!.checked = true;
    download.click();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]!.source).toBe('export');
    expect(errors[0]!.error.message).toMatch(/Conversion Error: Could not convert string/);
    expect(dialog.querySelector('.dt-export-error')!.textContent).toBe(errors[0]!.error.message);

    // Escape ends the next one, which nobody has to be told of.
    await aWhile();
    download.click();
    download.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await aWhile();
    expect(errors).toHaveLength(1);
  });
});
